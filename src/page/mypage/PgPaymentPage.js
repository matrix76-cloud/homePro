/* eslint-disable */
/**
 * 사업자도구 · 결제링크 보내기 / 조회  /mypage/pg  (대표 리뷰 9/17 → 11/28 개편)
 *
 *  한 화면에서 ① 결제링크 만들기 · 보내기 ② 보낸 링크 목록 · 결제 여부 확인을 한다.
 *    폰: 위 탭 둘 [결제링크 보내기] [보낸 링크 조회] / PC: 위에 보내기, 아래에 조회를 이어서.
 *  결제 대상: 홈프로 고객(오더로 연결된 회원 — 오더를 고르면 이름 · 연락처 · 작업명이 들어온다) / 일반 고객(직접 입력).
 *  [결제링크 생성 및 전송] → 링크를 만들고(바로 발급) 서버가 문자로 보낸다(payLinkSend). 홈프로 고객이면 앱 푸시 + 그 오더 채팅방 안내도 같이.
 *  목록은 실시간 구독이라 고객이 결제하면 저절로 결제완료로 바뀐다. 링크 복사 · 재전송 · 취소(결제 뒤에는 취소 요청).
 *  수수료: PG 결제·정산 수수료 3.5%(VAT 포함) — config/pgFee.js. 상태 · 문서 꼴은 service/PgPaymentService.js.
 *  아이폰 앱만 구독(0차수) 계정에 연다(애플 심사, 형 2026-10-13). 웹 · 안드로이드는 사업자 누구나.
 */
import React, { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import styled from "styled-components";
import { IoCopyOutline, IoPaperPlaneOutline, IoReceiptOutline, IoShareSocialOutline, IoLinkOutline } from "react-icons/io5";
import SimpleBackLayout from "../../screen/Layout/Layout/SimpleBackLayout";
import { THEME } from "../../config/homeproConfig";
import { useAuth } from "../../context/AuthContext";
import { getAccessTier } from "../../utility/tierUtils";
import usePcWide from "../../hooks/usePcWide";
import { pcOnly, PC, PcTable, PcTHead, PcTRow, PcEmpty } from "../../pc/pcKit";
import { isIosApp } from "../../bridge/webviewBridge";
import { PG_FEE_LABEL, PG_FEE_NOTICE, pgSettle, pgMoneyOf, pgSettleLines } from "../../config/pgFee";
import { notifyOrderEvent } from "../../service/OrderNotifyService";
import TaxInvoiceForm from "../../components/TaxInvoiceForm";
import { PAYLINK_SEND_ENABLED } from "../../config/featureFlags";
import {
  PG_TARGETS, pgTargetLabel, PG_EXPIRE_DAYS, PG_EXPIRE_DEFAULT, PG_REFUND_NOTE_DEFAULT,
  PG_VIEW_LABEL, pgViewState, pgSettleText,
  createPgLink, sendPgLink, logPgShare, issuePgLink, cancelPgRequest, requestPgRefund,
  watchMyPgRequests, listMyOrdersForPg, getPgCounterpart, pgLinkUrl,
  PG_MAX_AMOUNT, PG_MAX_MSG,
} from "../../service/PgPaymentService";

const toDate = (v) => (v?.toDate ? v.toDate() : v ? new Date(v) : null);
const pad = (n) => String(n).padStart(2, "0");
const fmt = (d) => (d ? `${d.getMonth() + 1}.${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}` : "");
const fmtDay = (d) => (d ? `${d.getMonth() + 1}월 ${d.getDate()}일` : "");
const won = (n) => `${Number(n || 0).toLocaleString()}원`;
const digits = (v) => String(v || "").replace(/[^0-9]/g, "");
const phoneText = (v) => { const p = digits(v); return p.length === 11 ? `${p.slice(0, 3)}-${p.slice(3, 7)}-${p.slice(7)}` : p.length === 10 ? `${p.slice(0, 3)}-${p.slice(3, 6)}-${p.slice(6)}` : p; };
const STATE_COLOR = { waiting: "#b45309", paid: "#15803d", expired: THEME.muted, canceled: THEME.danger };
const FILTERS = [
  { key: "all", label: "전체" },
  { key: "waiting", label: "결제대기" },
  { key: "paid", label: "결제완료" },
  { key: "closed", label: "만료 · 취소" },
];
const EMPTY_FORM = { target: "guest", orderId: "", customerUid: "", customerName: "", customerPhone: "", itemName: "", amount: "", memo: "", expireDays: PG_EXPIRE_DEFAULT, refundNote: PG_REFUND_NOTE_DEFAULT };

/** 고객에게 그대로 붙여 넣을 안내 글 (링크 복사 · 공유) */
const shareText = (r) => [
  `[홈프로] ${r.sellerName || "사업자"}님이 결제를 요청했습니다.`,
  `결제 항목: ${r.itemName || r.memo || r.orderTitle || "작업대금"}`,
  `결제 금액: ${won(r.amount)}`,
  pgLinkUrl(r.id),
  toDate(r.expiresAt) ? `유효기간: ${fmtDay(toDate(r.expiresAt))}까지` : "",
].filter(Boolean).join("\n");

/** 보낸 기록 한 줄 — 문자 N번 · 마지막 시각 */
const sendLine = (r) => {
  const n = Number(r.smsCount) || 0;
  const last = toDate(r.lastSentAt);
  if (n > 0) return `문자 ${n}번 보냄${last ? ` · 마지막 ${fmt(last)}` : ""}`;
  const failed = (r.sends || []).some((s) => s.channel === "sms" && s.ok === false);
  const shared = (r.sends || []).some((s) => s.channel !== "sms");
  if (failed) return shared ? "문자 발송 실패 · 링크를 직접 전달함" : "문자 발송 실패 · 링크 복사로 직접 전달해 주세요";
  return shared ? "링크를 직접 전달함" : "아직 보내지 않음";
};

const PgPaymentPage = () => {
  const navigate = useNavigate();
  const { userData, currentUser, refreshUser } = useAuth();
  const uid = userData?.uid || currentUser?.uid;
  const allowed = !isIosApp() || getAccessTier(userData) === "tier0"; // 웹·안드로이드는 누구나, 아이폰 앱만 0차수
  const sellerName = userData?.bizName || userData?.companyName || userData?.nickname || userData?.name || "";
  const hasAccount = !!userData?.account?.number;
  // 세금계산서 받을 이메일 — 비어 있으면 처음 들어올 때 입력창을 띄운다 (대표 리뷰 11/30)
  const [taxInvoice, setTaxInvoice] = useState(null);
  const tax = taxInvoice || userData?.taxInvoice || null;
  const hasTaxEmail = !!tax?.email;
  const [taxSheet, setTaxSheet] = useState(false);
  const [taxAsked, setTaxAsked] = useState(false);
  useEffect(() => {
    if (!uid || !allowed || !userData || taxAsked) return;
    setTaxAsked(true);
    if (!userData?.taxInvoice?.email) setTaxSheet(true);
  }, [uid, allowed, userData, taxAsked]);

  const pcWide = usePcWide();
  const [tab, setTab] = useState("create");
  const [filter, setFilter] = useState("all");
  const [rows, setRows] = useState(null);
  const [orders, setOrders] = useState(null);
  const [toast, setToast] = useState("");
  const [busy, setBusy] = useState(false);
  const [busyId, setBusyId] = useState("");
  const [form, setForm] = useState(EMPTY_FORM);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  useEffect(() => {
    if (!uid || !allowed) return undefined;
    listMyOrdersForPg(uid).then(setOrders).catch(() => setOrders([]));
    return watchMyPgRequests(uid, setRows); // 결제가 승인되면 목록이 저절로 바뀐다
  }, [uid, allowed]);

  const flash = (t) => { setToast(t); setTimeout(() => setToast(""), 3200); };

  const amountNum = Number(digits(form.amount));
  const phoneOk = /^01[0-9]{8,9}$/.test(digits(form.customerPhone));
  const isMember = form.target === "member";
  const canSubmit = !!form.customerName.trim() && phoneOk && !!form.itemName.trim() && amountNum >= 1000 && amountNum <= PG_MAX_AMOUNT && (!isMember || !!form.orderId);
  const preview = amountNum >= 1000 ? pgSettle(amountNum) : null;

  const pickTarget = (t) => setForm((f) => ({ ...f, target: t, orderId: "", customerUid: "", ...(t !== f.target ? { customerName: "", customerPhone: "" } : {}) }));

  /** 홈프로 고객 — 오더를 고르면 상대 회원의 이름 · 연락처 · 작업명을 채운다 */
  const pickOrder = async (orderId) => {
    const o = (orders || []).find((x) => x.id === orderId);
    if (!o) { setForm((f) => ({ ...f, orderId: "", customerUid: "" })); return; }
    setForm((f) => ({ ...f, orderId, customerUid: o.otherUid, itemName: f.itemName.trim() ? f.itemName : `[홈프로] ${o.title || "오더"} 작업대금` }));
    const who = await getPgCounterpart(o.otherUid);
    setForm((f) => (f.orderId === orderId ? { ...f, customerName: who.name || f.customerName, customerPhone: who.phone || f.customerPhone } : f));
  };

  const submit = async () => {
    if (!canSubmit || busy) return;
    if (!hasTaxEmail) { setTaxSheet(true); return; }
    setBusy(true);
    try {
      const order = isMember ? (orders || []).find((x) => x.id === form.orderId) : null;
      const id = await createPgLink(uid, {
        ...form, amount: amountNum,
        orderId: order?.id || null, orderTitle: order?.title || null,
        sellerName, sellerPhone: userData?.phone || userData?.phoneNumber || "", account: userData?.account || null,
      });
      let sent = null; let sendErr = "";
      try { sent = await sendPgLink(id); } catch (e) { sendErr = e?.message || ""; }
      // 홈프로 고객 — 그 오더 채팅방에 안내 글(결제 화면 열기 버튼이 붙는다). 푸시는 서버가 보냈으니 여기서는 채팅만
      if (order && form.customerUid) {
        notifyOrderEvent(order, {
          toUids: [form.customerUid], actorUid: uid, chatType: "paylink",
          chatText: `결제 요청 · ${form.itemName.trim()} ${won(amountNum)}\n${pgLinkUrl(id)}`,
        }).catch(() => {});
      }
      setForm(EMPTY_FORM);
      setTab("list"); setFilter("all");
      flash(sent?.sms
        ? "결제링크를 만들어 문자로 보냈습니다."
        : `결제링크는 만들었지만 문자를 보내지 못했습니다. ${sendErr || ""} [링크 복사]로 직접 전달해 주세요.`.replace(/\s+/g, " "));
    } catch (e) {
      flash(e?.message || "결제링크를 만들지 못했습니다. 다시 시도해 주세요.");
    } finally { setBusy(false); }
  };

  const withBusy = async (r, fn) => { if (busyId) return; setBusyId(r.id); try { await fn(); } catch (e) { flash(e?.message || "처리하지 못했습니다. 다시 시도해 주세요."); } finally { setBusyId(""); } };

  const copy = (r) => withBusy(r, async () => {
    try { await navigator.clipboard.writeText(shareText(r)); flash("결제링크와 안내 글을 복사했습니다. 카카오톡 · 문자에 붙여 넣어 보내 주세요."); logPgShare(r.id, "copy"); }
    catch { flash(pgLinkUrl(r.id)); }
  });
  const share = (r) => withBusy(r, async () => {
    try { await navigator.share({ text: shareText(r) }); logPgShare(r.id, "share"); } catch (_) { /* 공유 창을 닫은 것 */ }
  });
  const resend = (r) => withBusy(r, async () => {
    const res = await sendPgLink(r.id);
    flash(res?.sms ? `${r.customerName}님에게 문자를 다시 보냈습니다.` : "문자를 보내지 못했습니다. [링크 복사]로 직접 전달해 주세요.");
  });
  const issue = (r) => withBusy(r, async () => { await issuePgLink(r.id); flash("결제링크를 발급했습니다."); });
  const cancel = (r) => withBusy(r, async () => {
    if (!window.confirm(`${r.customerName}님에게 보낸 결제링크(${won(r.amount)})를 취소할까요?\n\n취소하면 그 링크로는 결제할 수 없습니다.`)) return;
    await cancelPgRequest(r.id);
    flash("결제링크를 취소했습니다.");
  });
  const refund = (r) => withBusy(r, async () => {
    if (!window.confirm(`${r.customerName}님이 결제한 ${won(r.amount)}의 결제 취소를 요청할까요?\n\n홈프로가 확인한 뒤 카드 결제를 취소합니다. 취소된 금액은 정산되지 않습니다.`)) return;
    await requestPgRefund(r.id);
    flash("결제 취소를 요청했습니다. 처리되면 상태가 '환불 완료'로 바뀝니다.");
  });

  const counts = useMemo(() => {
    const c = { all: 0, waiting: 0, paid: 0, closed: 0 };
    (rows || []).forEach((r) => { const s = pgViewState(r); c.all += 1; if (s === "waiting") c.waiting += 1; else if (s === "paid") c.paid += 1; else c.closed += 1; });
    return c;
  }, [rows]);
  const shown = useMemo(() => (rows || []).filter((r) => {
    const s = pgViewState(r);
    return filter === "all" || (filter === "closed" ? (s === "expired" || s === "canceled") : s === filter);
  }), [rows, filter]);

  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";

  /** 줄마다 달리는 버튼 — 상태에 따라 */
  const actions = (r) => {
    const s = pgViewState(r);
    const b = busyId === r.id;
    if (s === "waiting" && r.status === "requested") {
      return (
        <BtnRow>
          <MainBtn type="button" disabled={b} onClick={() => issue(r)}>링크 발급</MainBtn>
          <LineBtn type="button" disabled={b} onClick={() => cancel(r)}>취소</LineBtn>
        </BtnRow>
      );
    }
    if (s === "waiting") {
      return (
        <BtnRow>
          <LineBtn type="button" disabled={b} onClick={() => copy(r)}><IoCopyOutline size={18} />링크 복사</LineBtn>
          <LineBtn type="button" disabled={b} onClick={() => resend(r)}><IoPaperPlaneOutline size={18} />{b ? "보내는 중" : "재전송"}</LineBtn>
          {canShare && <LineBtn type="button" disabled={b} onClick={() => share(r)}><IoShareSocialOutline size={18} />공유</LineBtn>}
          <LineBtn type="button" disabled={b} onClick={() => cancel(r)}>취소</LineBtn>
        </BtnRow>
      );
    }
    if (s === "paid") {
      const settled = r.settleStatus === "settled" || r.distribution?.status === "done";
      const canRefund = !settled && r.settleStatus !== "refunded" && r.refundNeeded !== true;
      if (!r.receiptUrl && !canRefund) return null;
      return (
        <BtnRow>
          {r.receiptUrl && <LineBtn type="button" onClick={() => window.open(r.receiptUrl, "_blank")}><IoReceiptOutline size={18} />영수증</LineBtn>}
          {canRefund && <LineBtn type="button" disabled={b} onClick={() => refund(r)}>결제 취소 요청</LineBtn>}
        </BtnRow>
      );
    }
    return null;
  };

  const stateText = (r) => {
    const s = pgViewState(r);
    const settle = pgSettleText(r);
    return <StateText $c={STATE_COLOR[s]}>{PG_VIEW_LABEL[s]}{settle ? ` · ${settle}` : ""}</StateText>;
  };

  const settleBox = (m) => (
    <SettleBox>
      {pgSettleLines(m).map((l) => (
        <SettleRow key={l.k} $strong={l.strong}>
          <span>{l.k}{l.note ? <SettleNote>{l.note}</SettleNote> : null}</span>
          <b>{l.v}</b>
        </SettleRow>
      ))}
    </SettleBox>
  );

  const formPart = (
    <>
      <FormGrid>
        <Field $wide>
          <Label>결제 대상</Label>
          <Choice>
            {PG_TARGETS.map((t) => (
              <ChoiceBtn key={t.value} type="button" $on={form.target === t.value} onClick={() => pickTarget(t.value)}>{t.label}</ChoiceBtn>
            ))}
          </Choice>
          <Help>{PG_TARGETS.find((t) => t.value === form.target)?.desc}</Help>
        </Field>

        {isMember && (
          <Field $wide>
            <Label>연결할 홈프로 오더</Label>
            <Select value={form.orderId} onChange={(e) => pickOrder(e.target.value)}>
              <option value="">{orders === null ? "오더를 불러오는 중입니다" : orders.length ? "오더를 고르세요" : "상대가 정해진 오더가 없습니다"}</option>
              {(orders || []).map((o) => <option key={o.id} value={o.id}>{o.title || "오더"} · {o.role === "pro" ? "내가 수행" : "내가 접수"}{o.orderStatus ? ` · ${o.orderStatus}` : ""}</option>)}
            </Select>
            {orders !== null && orders.length === 0 && <Help>배정이 끝난 오더가 있어야 고를 수 있습니다. 지금은 [일반 고객]으로 보내 주세요.</Help>}
          </Field>
        )}

        <Field>
          <Label>수신자 이름(상호)</Label>
          <Input value={form.customerName} onChange={(e) => set("customerName", e.target.value)} placeholder="결제하실 분의 성함 또는 업체명" maxLength={30} />
        </Field>
        <Field>
          <Label>수신자 휴대폰 번호</Label>
          <Input inputMode="numeric" value={form.customerPhone} onChange={(e) => set("customerPhone", digits(e.target.value).slice(0, 11))} placeholder="01012345678" />
          {form.customerPhone && !phoneOk && <Warn>휴대폰 번호를 확인해 주세요.</Warn>}
        </Field>
        <Field>
          <Label>결제 항목명</Label>
          <Input value={form.itemName} onChange={(e) => set("itemName", e.target.value)} placeholder="예: [홈프로] 수원 입주청소 34평 작업대금" maxLength={40} />
          <Help>결제창과 카드 영수증에 나오는 이름입니다.</Help>
        </Field>
        <Field>
          <Label>결제 금액 (원, VAT 포함)</Label>
          <Input inputMode="numeric" value={form.amount ? amountNum.toLocaleString() : ""} onChange={(e) => { const v = digits(e.target.value); if (Number(v) > PG_MAX_AMOUNT) { set("amount", String(PG_MAX_AMOUNT)); flash(PG_MAX_MSG); return; } set("amount", v); }} placeholder="1,000원 ~ 3,000,000원" />
          {form.amount && amountNum < 1000 && <Warn>1,000원부터 가능합니다.</Warn>}
        </Field>
        <Field>
          <Label>메모 (선택)</Label>
          <Input value={form.memo} onChange={(e) => set("memo", e.target.value)} placeholder="예: 에어컨 분해청소 2대" maxLength={60} />
        </Field>
        <Field>
          <Label>링크 유효기간</Label>
          <Choice>
            {PG_EXPIRE_DAYS.map((d) => (
              <ChoiceBtn key={d} type="button" $on={Number(form.expireDays) === d} onClick={() => set("expireDays", d)}>{d}일</ChoiceBtn>
            ))}
          </Choice>
          <Help>기간이 지나면 그 링크로는 결제할 수 없습니다.</Help>
        </Field>
        <Field $wide>
          <Label>취소 · 환불 안내</Label>
          <TextArea value={form.refundNote} onChange={(e) => set("refundNote", e.target.value)} maxLength={200} placeholder="결제하는 분에게 보여 줄 취소 · 환불 기준" />
          <Help>결제 화면에 그대로 보입니다. 현장 사정에 맞게 고쳐 쓰세요.</Help>
        </Field>
      </FormGrid>

      {preview && (
        <PreviewWrap>
          <Label>정산 예정 내역</Label>
          {settleBox(preview)}
        </PreviewWrap>
      )}
      <Notice>{PG_FEE_NOTICE}</Notice>
      {!hasAccount && (
        <Notice $warn>
          정산계좌가 등록되어 있지 않습니다. 결제된 대금을 받으려면 <InlineLink type="button" onClick={() => navigate("/biz-profile")}>비즈프로필에서 정산계좌를 등록</InlineLink>해 주세요.
        </Notice>
      )}

      <SubmitBtn type="button" disabled={!canSubmit || busy} onClick={submit}>
        <IoLinkOutline size={20} />{busy ? "만들어 보내는 중..." : "결제링크 생성 및 전송"}
      </SubmitBtn>
      <Note>받는 분 휴대폰으로 결제링크가 문자로 갑니다{isMember ? "(홈프로 앱 알림과 오더 채팅방 안내도 함께)" : ""}. 보낸 뒤에는 [보낸 링크 조회]에서 결제 여부를 확인할 수 있습니다.</Note>
    </>
  );

  const filterBar = (
    <FilterBar>
      {FILTERS.map((f) => (
        <FilterBtn key={f.key} type="button" $on={filter === f.key} onClick={() => setFilter(f.key)}>{f.label} {counts[f.key]}</FilterBtn>
      ))}
    </FilterBar>
  );

  const emptyText = filter === "all" ? "아직 보낸 결제링크가 없습니다." : "이 상태의 결제링크가 없습니다.";

  const listPart = pcWide ? (
    <>
      {filterBar}
      <PcTable $minH={360}>
        <PcTHead $cols={PG_COLS}><span>보낸 날</span><span>받는 분</span><span>결제 항목</span><span>금액</span><span>상태</span><span>발송 · 유효기간</span></PcTHead>
        {rows === null && <PcEmpty><b>불러오는 중...</b></PcEmpty>}
        {rows !== null && shown.length === 0 && <PcEmpty><b>{emptyText}</b><span>결제링크를 만들어 보내면 이곳에서 결제 여부를 확인할 수 있습니다.</span></PcEmpty>}
        {shown.map((r) => {
          const s = pgViewState(r);
          const act = actions(r);
          return (
            <React.Fragment key={r.id}>
              <PcTRow $cols={PG_COLS} $click={false}>
                <span>{fmt(toDate(r.createdAt))}</span>
                <span><b>{r.customerName}</b><br />{pgTargetLabel(r.target) ? `${pgTargetLabel(r.target)} · ` : ""}{phoneText(r.customerPhone)}</span>
                <span>{r.itemName || r.orderTitle || r.memo || "작업대금"}{r.itemName && r.memo ? <><br />{r.memo}</> : null}</span>
                <b>{won(r.amount)}</b>
                <span>{stateText(r)}{s === "paid" && toDate(r.paidAt) ? <><br />{fmt(toDate(r.paidAt))} 결제</> : null}</span>
                <span>{sendLine(r)}{toDate(r.expiresAt) && s !== "paid" ? <><br />{fmtDay(toDate(r.expiresAt))}까지</> : null}</span>
              </PcTRow>
              {(act || s === "paid") && (
                <PcActionStrip>
                  {s === "paid" && <PcSettle>{settleBox(pgMoneyOf(r, { legacyNoFee: true }))}</PcSettle>}
                  {s === "waiting" && r.status !== "requested" && <LinkBox>{pgLinkUrl(r.id)}</LinkBox>}
                  {act}
                </PcActionStrip>
              )}
            </React.Fragment>
          );
        })}
      </PcTable>
    </>
  ) : (
    <>
      {filterBar}
      {rows === null ? <Empty>불러오는 중...</Empty> : shown.length === 0 ? <Empty>{emptyText}</Empty> : shown.map((r) => {
        const s = pgViewState(r);
        return (
          <Card key={r.id}>
            <Top>
              <Title>{r.customerName} · {won(r.amount)}</Title>
              {stateText(r)}
            </Top>
            <Meta>{r.itemName || r.orderTitle || r.memo || "작업대금"}</Meta>
            {r.itemName && r.memo ? <Meta>{r.memo}</Meta> : null}
            <Meta>{pgTargetLabel(r.target) ? `${pgTargetLabel(r.target)} · ` : ""}{phoneText(r.customerPhone)}</Meta>
            <Meta>{fmt(toDate(r.createdAt))} 만듦{s === "paid" && toDate(r.paidAt) ? ` · ${fmt(toDate(r.paidAt))} 결제` : toDate(r.expiresAt) ? ` · ${fmtDay(toDate(r.expiresAt))}까지` : ""}</Meta>
            {s !== "paid" && <Meta>{sendLine(r)}</Meta>}
            {s === "paid" && settleBox(pgMoneyOf(r, { legacyNoFee: true }))}
            {s === "waiting" && r.status !== "requested" && <LinkBox>{pgLinkUrl(r.id)}</LinkBox>}
            {actions(r)}
          </Card>
        );
      })}
    </>
  );

  return (
    <SimpleBackLayout NAME="결제링크 보내기 / 조회" hideFooter>
      <Wrap>
        <Intro>
          <IntroTitle>홈프로 명의 PG 결제링크 이용 안내</IntroTitle>
          <IntroList>
            <li>별도의 카드 단말기나 개인 PG 계약 없이도 홈프로 명의 결제 링크를 생성해 홈프로 고객 및 일반 고객에게 바로 전송할 수 있습니다.</li>
            <li>발송한 링크의 결제 완료 여부는 시스템에서 자동으로 확인되며, 보낸 링크 목록에서 결제대기 · 결제완료 상태와 발송 내역을 한눈에 조회할 수 있습니다.</li>
            <li>결제 완료 건은 홈프로 정산 기준에 따라 등록된 사업자 계좌로 정산되며, 작업 항목명과 금액, 환불 기준을 정확히 확인한 뒤 발송해 주세요.</li>
          </IntroList>
          <IntroFee>{PG_FEE_LABEL}</IntroFee>
        </Intro>

        {allowed && (
          <TaxLine>
            {hasTaxEmail
              ? <>세금계산서 수신 이메일 <b>{tax.email}</b></>
              : <>세금계산서 수신 이메일이 등록되어 있지 않습니다</>}
            <InlineLink type="button" onClick={() => setTaxSheet(true)}>{hasTaxEmail ? "변경" : "등록"}</InlineLink>
          </TaxLine>
        )}

        {!allowed ? (
          <Gate>
            <GateTitle>이 계정에서는 이용할 수 없습니다</GateTitle>
            <GateText>고객에게 결제링크를 보내 대금을 받는 기능은 일부 사업자 회원에게 열려 있습니다.</GateText>
          </Gate>
        ) : pcWide ? (
          <>
            <PcSectionTitle>결제링크 보내기</PcSectionTitle>
            <PcFormCard>{formPart}</PcFormCard>
            <PcSectionTitle>보낸 링크 조회</PcSectionTitle>
            {listPart}
          </>
        ) : (
          <>
            <Tabs>
              <TabBtn type="button" $on={tab === "create"} onClick={() => setTab("create")}>결제링크 보내기</TabBtn>
              <TabBtn type="button" $on={tab === "list"} onClick={() => setTab("list")}>보낸 링크 조회{counts.all ? ` ${counts.all}` : ""}</TabBtn>
            </Tabs>
            <Panel>{tab === "create" ? formPart : listPart}</Panel>
          </>
        )}
      </Wrap>
      {toast && <Toast>{toast}</Toast>}
      {taxSheet && (
        <SheetDim onClick={() => setTaxSheet(false)}>
          <Sheet onClick={(e) => e.stopPropagation()}>
            <SheetHead>
              <SheetTitle>전자세금계산서 발행 정보</SheetTitle>
              <SheetClose type="button" onClick={() => setTaxSheet(false)}>{hasTaxEmail ? "닫기" : "나중에"}</SheetClose>
            </SheetHead>
            <SheetBody>
              <TaxInvoiceForm
                uid={uid}
                profile={{ ...(userData || {}), taxInvoice: tax || userData?.taxInvoice }}
                saveLabel={hasTaxEmail ? "변경 저장" : "등록하고 계속하기"}
                onSaved={(t) => { setTaxInvoice(t); setTaxSheet(false); refreshUser && refreshUser(); flash("세금계산서 정보를 저장했습니다."); }}
              />
            </SheetBody>
          </Sheet>
        </SheetDim>
      )}
    </SimpleBackLayout>
  );
};

/* 닫아 둔 동안의 화면 — 주소로 바로 들어와도 보내기 · 조회 대신 이 안내만 보인다 (대표 리뷰 12/11, featureFlags.PAYLINK_SEND_ENABLED) */
const PgPaymentPaused = () => (
  <SimpleBackLayout NAME="결제링크 보내기 / 조회" hideFooter>
    <Wrap>
      <Gate>
        <GateTitle>준비 중입니다</GateTitle>
        <GateText>결제링크 보내기 / 조회는 현재 준비 중입니다.</GateText>
      </Gate>
    </Wrap>
  </SimpleBackLayout>
);

export default PAYLINK_SEND_ENABLED ? PgPaymentPage : PgPaymentPaused;

const PG_COLS = "110px minmax(150px, 1fr) minmax(200px, 1.5fr) 120px minmax(150px, 1fr) minmax(180px, 1.1fr)";
const Wrap = styled.div` padding: 16px 16px 48px; background: ${THEME.background}; min-height: 100%; box-sizing: border-box; word-break: keep-all;  ${pcOnly`max-width: 1180px; margin: 0 auto; padding: 28px 32px 60px;`} `;
const Intro = styled.div` background: #fff; border: 1px solid #d9dde3; border-radius: 12px; padding: 16px; margin-bottom: 14px;  ${pcOnly`border-radius: 0; border: 1px solid ${PC.line}; padding: 24px 26px; margin-bottom: 22px;`} `;
const IntroTitle = styled.div` font-size: 17px; font-weight: 700; color: ${THEME.text}; margin-bottom: 10px;  ${pcOnly`font-size: 18px;`} `;
const IntroList = styled.ul` margin: 0; padding-left: 18px; font-size: 15px; line-height: 1.6; color: ${THEME.textSecondary}; li + li { margin-top: 6px; }  ${pcOnly`color: ${PC.body}; max-width: 940px;`} `;
const IntroFee = styled.div` margin-top: 12px; font-size: 15px; font-weight: 700; color: ${THEME.primary}; `;
const Gate = styled.div` background: #fff; border: 1px solid #d9dde3; border-radius: 12px; padding: 20px 16px;  ${pcOnly`border-radius: 0; border: 1px solid ${PC.line}; padding: 24px 26px;`} `;
const GateTitle = styled.div` font-size: 17px; font-weight: 700; color: ${THEME.text}; margin-bottom: 8px; `;
const GateText = styled.div` font-size: 15px; line-height: 1.6; color: ${THEME.textSecondary};  ${pcOnly`color: ${PC.body};`} `;
const Tabs = styled.div` display: flex; border: 1px solid #d9dde3; background: #fff; margin-bottom: 14px; `;
const TabBtn = styled.button`
  flex: 1; height: 50px; border: none; font-family: inherit; font-size: 15px; cursor: pointer; color: ${THEME.text};
  background: ${({ $on }) => ($on ? "#e9ecf1" : "#fff")}; font-weight: ${({ $on }) => ($on ? 700 : 500)};
  & + & { border-left: 1px solid #d9dde3; }
`;
const Panel = styled.div` min-height: 560px; `;
const PcSectionTitle = styled.div` font-size: 18px; font-weight: 700; color: ${PC.ink}; margin: 0 0 12px; `;
const PcFormCard = styled.div` background: #fff; border: 1px solid ${PC.line}; padding: 28px 30px; margin-bottom: 34px; `;
/* 입력 묶음 — 폰에서는 없는 것과 같고(display: contents), PC 에서는 한 줄 3칸 */
const FormGrid = styled.div`
  display: contents;
  ${pcOnly`display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 24px 26px; align-items: start; margin-bottom: 24px; @media (max-width: 1040px) { grid-template-columns: repeat(2, minmax(0, 1fr)); }`}
`;
const Field = styled.div` margin-bottom: 18px;  ${pcOnly`margin-bottom: 0; min-width: 0;`} ${({ $wide }) => $wide && pcOnly`grid-column: 1 / -1; max-width: 760px;`} `;
const Label = styled.div` font-size: 15px; font-weight: 700; color: ${THEME.text}; margin-bottom: 9px; `;
const Help = styled.div` font-size: 14px; color: ${THEME.textSecondary}; margin-top: 7px; line-height: 1.5;  ${pcOnly`color: ${PC.body};`} `;
const Warn = styled.div` font-size: 14px; color: ${THEME.danger}; margin-top: 6px; `;
const Input = styled.input`
  width: 100%; box-sizing: border-box; height: 52px; padding: 0 14px; font-size: 16px; font-family: inherit;
  border: 1px solid #d9dde3; border-radius: 10px; background: #fff; color: ${THEME.text};
  &:focus { outline: none; border-color: ${THEME.primary}; }
 ${pcOnly`height: 46px; border-color: ${PC.line};`} `;
const TextArea = styled.textarea`
  width: 100%; box-sizing: border-box; min-height: 84px; padding: 12px 14px; font-size: 16px; line-height: 1.5; font-family: inherit; resize: vertical;
  border: 1px solid #d9dde3; border-radius: 10px; background: #fff; color: ${THEME.text};
  &:focus { outline: none; border-color: ${THEME.primary}; }
 ${pcOnly`border-color: ${PC.line};`} `;
const Select = styled.select`
  width: 100%; height: 52px; padding: 0 12px; font-size: 16px; font-family: inherit;
  border: 1px solid #d9dde3; border-radius: 10px; background: #fff; color: ${THEME.text};
 ${pcOnly`height: 46px; border-color: ${PC.line};`} `;
const Choice = styled.div` display: flex; gap: 8px; `;
const ChoiceBtn = styled.button`
  flex: 1; min-height: 52px; padding: 8px; font-size: 15px; font-family: inherit; cursor: pointer; border-radius: 10px;
  border: 1px solid ${({ $on }) => ($on ? THEME.primary : "#d9dde3")}; background: #fff;
  color: ${({ $on }) => ($on ? THEME.primary : THEME.text)}; font-weight: ${({ $on }) => ($on ? 700 : 500)};
 ${pcOnly`min-height: 46px;`} `;
const PreviewWrap = styled.div` margin-bottom: 14px;  ${pcOnly`max-width: 560px;`} `;
const SettleBox = styled.div` background: #fff; border: 1px solid #d9dde3; border-radius: 10px; padding: 4px 14px; margin-top: 12px;  ${pcOnly`border-color: ${PC.line}; border-radius: 0;`} `;
const SettleRow = styled.div`
  display: flex; justify-content: space-between; align-items: baseline; gap: 12px; padding: 11px 0; font-size: 15px; color: ${THEME.text};
  & + & { border-top: 1px solid #eceef2; }
  span { min-width: 0; }
  b { flex-shrink: 0; font-weight: ${({ $strong }) => ($strong ? 700 : 500)}; font-size: ${({ $strong }) => ($strong ? "17px" : "15px")}; color: ${({ $strong }) => ($strong ? THEME.primary : THEME.text)}; }
`;
const SettleNote = styled.em` display: block; font-style: normal; font-size: 13px; color: ${THEME.textSecondary}; margin-top: 2px; `;
const Notice = styled.div`
  font-size: 14px; line-height: 1.6; margin-bottom: 12px; color: ${({ $warn }) => ($warn ? THEME.danger : THEME.textSecondary)};
 ${pcOnly`max-width: 760px;`} `;
const InlineLink = styled.button` background: none; border: none; padding: 0; font-size: inherit; font-family: inherit; color: ${THEME.primary}; text-decoration: underline; cursor: pointer; `;
const SubmitBtn = styled.button`
  width: 100%; min-height: 54px; border: none; border-radius: 10px; background: ${THEME.button}; color: #fff; margin-top: 6px;
  font-size: 16px; font-weight: 700; font-family: inherit; cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 8px;
  &:disabled { background: #c9ced6; cursor: default; }
 ${pcOnly`width: auto; min-height: 48px; padding: 0 30px;`} `;
const Note = styled.div` font-size: 14px; color: ${THEME.textSecondary}; margin-top: 12px; line-height: 1.55;  ${pcOnly`color: ${PC.body};`} `;
const FilterBar = styled.div` display: flex; border: 1px solid #d9dde3; background: #fff; margin-bottom: 12px;  ${pcOnly`display: inline-flex; border-color: ${PC.line}; margin-bottom: 14px;`} `;
const FilterBtn = styled.button`
  flex: 1; min-height: 46px; padding: 4px 6px; border: none; font-family: inherit; font-size: 14px; cursor: pointer; color: ${THEME.text};
  background: ${({ $on }) => ($on ? "#e9ecf1" : "#fff")}; font-weight: ${({ $on }) => ($on ? 700 : 500)};
  & + & { border-left: 1px solid #d9dde3; }
 ${pcOnly`flex: none; padding: 0 22px; font-size: 15px;`} `;
const Empty = styled.div` padding: 70px 20px; text-align: center; font-size: 16px; color: ${THEME.textSecondary}; `;
const Card = styled.div` background: #fff; border: 1px solid #d9dde3; border-radius: 12px; padding: 16px; margin-bottom: 10px; `;
const Top = styled.div` display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; margin-bottom: 6px; `;
const Title = styled.div` font-size: 17px; font-weight: 700; color: ${THEME.text}; `;
const StateText = styled.span` font-size: 15px; font-weight: 700; color: ${({ $c }) => $c}; text-align: right; flex-shrink: 0; `;
const Meta = styled.div` font-size: 14px; color: ${THEME.textSecondary}; margin-top: 3px; line-height: 1.5; `;
const LinkBox = styled.div` margin-top: 12px; padding: 12px; background: ${THEME.background}; border: 1px solid #d9dde3; border-radius: 10px; font-size: 14px; color: ${THEME.text}; word-break: break-all;  ${pcOnly`margin-top: 0; flex: 1; min-width: 0; background: #fff; border-color: ${PC.line}; border-radius: 0; font-size: 15px;`} `;
const BtnRow = styled.div` display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; & > * { flex: 1 1 calc(50% - 4px); }  ${pcOnly`flex-wrap: nowrap; margin-top: 0; flex-shrink: 0; & > * { flex: none; }`} `;
const MainBtn = styled.button`
  min-height: 48px; padding: 0 16px; border: none; border-radius: 10px; background: ${THEME.button}; color: #fff;
  font-size: 15px; font-weight: 700; font-family: inherit; cursor: pointer;
  &:disabled { opacity: 0.6; cursor: default; }
 ${pcOnly`min-height: 44px; padding: 0 22px;`} `;
const LineBtn = styled.button`
  min-height: 48px; padding: 0 12px; border: 1px solid #d9dde3; border-radius: 10px; background: #fff; color: ${THEME.text};
  font-size: 15px; font-weight: 500; font-family: inherit; cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 6px;
  &:disabled { opacity: 0.6; cursor: default; }
 ${pcOnly`min-height: 44px; padding: 0 18px; border-color: ${PC.line};`} `;
const PcActionStrip = styled.div` display: flex; align-items: center; gap: 14px; padding: 12px 24px 16px; background: ${PC.hover}; `;
const PcSettle = styled.div` flex: 1; min-width: 0; max-width: 520px; & > div { margin-top: 0; } `;
const Toast = styled.div`
  position: fixed; left: 50%; bottom: calc(24px + env(safe-area-inset-bottom, 0px)); transform: translateX(-50%);
  max-width: 360px; width: calc(100% - 40px); padding: 14px 16px; background: #1b1f27; color: #fff; font-size: 15px; line-height: 1.5; border-radius: 10px; text-align: center; z-index: 50;
`;
const TaxLine = styled.div`
  display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; margin-bottom: 14px;
  padding: 12px 14px; background: #fff; border: 1px solid #d9dde3; border-radius: 10px;
  font-size: 15px; color: ${THEME.text}; b { font-weight: 600; word-break: break-all; }
  ${pcOnly`border-radius: 0; border-color: ${PC.line}; padding: 14px 26px; margin-bottom: 22px;`}
`;
const SheetDim = styled.div`
  position: fixed; inset: 0; z-index: 1000; background: rgba(0, 0, 0, 0.4);
  display: flex; align-items: flex-end; justify-content: center;
  @media (min-width: 900px) { align-items: center; }
`;
const Sheet = styled.div`
  width: 100%; max-width: 560px; max-height: 88vh; display: flex; flex-direction: column;
  background: #fff; border-radius: 16px 16px 0 0;
  @media (min-width: 900px) { max-width: 860px; border-radius: 4px; }
`;
const SheetHead = styled.div` display: flex; align-items: center; justify-content: space-between; padding: 18px 20px 12px; border-bottom: 1px solid #e6e8ec; `;
const SheetTitle = styled.div` font-size: 18px; font-weight: 700; color: ${THEME.text}; `;
const SheetClose = styled.button` background: none; border: 1px solid #d9dde3; border-radius: 8px; padding: 8px 14px; font-size: 15px; font-family: inherit; color: ${THEME.text}; cursor: pointer; `;
const SheetBody = styled.div` padding: 18px 20px calc(24px + env(safe-area-inset-bottom)); overflow-y: auto; `;
