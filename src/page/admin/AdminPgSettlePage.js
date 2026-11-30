/* eslint-disable */
/**
 * 운영자 — PG 결제 정산 (대표 리뷰 2026-11-27 "소개수수료 수령 수단 · PG안전결제 받기")
 *
 *  수락자가 소개수수료를 카드로 결제하면 돈은 토스 → 홈프로(플랫폼) 계좌로 들어온다.
 *  운영자가 결제수수료 3.5%(VAT 포함)를 뺀 금액을 접수자 정산계좌로 보내고, 여기서 [정산 완료 처리]를 누른다.
 *  자동 송금(지급대행)은 아직 없다 — 이 화면은 "누구 계좌로 얼마를 보낼지"와 "보냈다"는 기록만 맡는다.
 *
 *  읽는 곳: pg_payment_requests 중 결제가 끝났고(status paid) 플랫폼을 거치는 것(settleRoute platform).
 *    소개수수료(referralOrder) 는 feeAmount · settleAmount 가 적혀 있다. 그 전에 만든 결제 링크(작업대금)는 수수료 값이 없어 결제 금액 그대로 보여 준다.
 *  쓰는 것: settleStatus "settled", distribution { status "done", doneAt, by, amount } + 받는 사람에게 알림.
 *  환불: 카드로 낸 뒤 오더가 취소되거나 대기로 돌아가면 앱이 요청에 refundNeeded 를 적는다(OrderService.flagReferralPgRefund).
 *    그런 건은 정산하지 않고, 토스 상점관리자에서 결제를 취소한 뒤 [환불 완료 처리]를 누른다 → settleStatus "refunded".
 *  스타일은 PG 결제 내역(AdminPaymentsPage)과 같은 결 — 뱃지 · 좌측 바 · stat 카드 금지.
 *
 *  ★대표 리뷰 2026-11-28
 *   · 사업자도구 결제링크(작업대금)도 같은 길이다 — PG 결제·정산 수수료 3.5%(VAT 포함)를 뺀 금액을 사업자 정산계좌로.
 *     수수료 값은 결제 승인 때 서버가 요청 문서에 적는다(config/pgFee.js). 그 전에 결제된 작업대금 링크는 값이 없어 수수료 없이 본다.
 *   · 결제 뒤 사업자가 [결제 취소 요청]을 누른 결제링크도 '환불 필요'로 뜬다(PgPaymentService.requestPgRefund).
 *   · 탭 [월별 수수료 집계] — 공제한 수수료는 홈프로 명의 세금계산서 발행 대상이라, 달마다 회원별 합계(공급가 · 부가세)를 낸다.
 *     전자세금계산서 자동 발행 연동은 아직 없다. 받는 쪽 정보는 회원이 적은 users.taxInvoice(사업자번호 · 상호 · 대표자 · 이메일 · 주소 · 업태, 11/30)를 쓴다.
 */
import React, { useEffect, useMemo, useState } from "react";
import { collection, getDocs, getDoc, doc, updateDoc, addDoc, serverTimestamp } from "firebase/firestore";
import { db } from "../../api/config";
import {
  Page, PageHead, PageTitle, PageDesc, HeadRight, SmallBtn, FilterRow, FilterLabel, Select, Input, Count,
  SummaryTable, TableWrap, Table, Th, Td, Tr, Empty, Loading, Status, Mono,
} from "../insurance-admin/insAdminUi";
import styled from "styled-components";
import { PG_FEE_NAME, PG_FEE_LABEL, pgMoneyOf } from "../../config/pgFee";

const PG_COL = "pg_payment_requests";
const KIND_LABEL = { referral: "소개수수료", work: "작업대금(결제링크)" };
const toDate = (v) => (v?.toDate ? v.toDate() : v ? new Date(v) : null);
const pad = (n) => String(n).padStart(2, "0");
const fmt = (d) => (d ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}` : "");
const won = (n) => `${Number(n || 0).toLocaleString()}원`;
const isSettled = (r) => r.settleStatus === "settled" || r.distribution?.status === "done";
const isRefunded = (r) => r.settleStatus === "refunded";
const needsRefund = (r) => r.refundNeeded === true && !isRefunded(r);
/** 아직 운영자가 할 일이 남았나 — 정산 대기이거나 환불 필요 */
const isOpen = (r) => !isRefunded(r) && (needsRefund(r) || !isSettled(r));

/** 결제 금액 · PG 결제·정산 수수료 · 정산 금액 — 문서에 적힌 값(서버가 결제 승인 때 적는다), 없으면 소개수수료는 3.5%로 계산.
 *  수수료 규칙이 생기기 전에 결제된 작업대금 링크는 값이 없어 수수료 없이(fee null) 본다 */
const moneyOf = (r) => pgMoneyOf(r, { legacyNoFee: true });
const ymOf = (d) => (d ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}` : "");

const adminName = () => {
  try { const s = JSON.parse(localStorage.getItem("adminSession") || "null"); return s?.name || s?.id || s?.email || "운영자"; }
  catch (e) { return "운영자"; }
};

export default function AdminPgSettlePage() {
  const [rows, setRows] = useState(null);
  const [kind, setKind] = useState("all");
  const [state, setState] = useState("pending");
  const [q, setQ] = useState("");
  const [busyId, setBusyId] = useState(null);
  const [tab, setTab] = useState("settle");
  const [month, setMonth] = useState(ymOf(new Date()));
  const [names, setNames] = useState({});

  const load = async () => {
    try {
      const snap = await getDocs(collection(db, PG_COL));
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
        .filter((r) => r.status === "paid" && r.settleRoute === "platform")
        .sort((a, b) => (toDate(b.paidAt)?.getTime() || 0) - (toDate(a.paidAt)?.getTime() || 0));
      // 받을 계좌가 요청에 안 적혀 있으면(만들 때 미등록) 지금 회원 정보의 정산계좌를 읽어 채운다
      const need = [...new Set(list.filter((r) => !r.distribution?.account?.number && (r.distribution?.toUid || r.uid)).map((r) => r.distribution?.toUid || r.uid))];
      const accounts = {};
      await Promise.all(need.map(async (uid) => {
        try { const u = await getDoc(doc(db, "users", uid)); accounts[uid] = u.exists() ? (u.data().account || null) : null; } catch (e) { accounts[uid] = null; }
      }));
      setRows(list.map((r) => {
        const toUid = r.distribution?.toUid || r.uid;
        const acc = r.distribution?.account?.number ? r.distribution.account : (accounts[toUid]?.number ? accounts[toUid] : null);
        return { ...r, _toUid: toUid, _account: acc, _accountFromProfile: !r.distribution?.account?.number && !!acc };
      }));
    } catch (e) { console.error(e); setRows([]); }
  };
  useEffect(() => { load(); }, []);

  const filtered = useMemo(() => {
    if (!rows) return [];
    const needle = q.trim().toLowerCase();
    return rows.filter((r) => {
      if (kind !== "all" && (r.kind || "work") !== kind) return false;
      if (state === "pending" && !isOpen(r)) return false;
      if (state === "settled" && isOpen(r)) return false;
      if (needle && !(`${r.sellerName || ""} ${r.customerName || ""} ${r.orderTitle || ""} ${r.itemName || ""} ${r.memo || ""} ${r._toUid || ""} ${r.orderId || ""} ${r._account?.holder || ""}`.toLowerCase().includes(needle))) return false;
      return true;
    });
  }, [rows, kind, state, q]);

  const sumSettle = (list) => list.reduce((a, r) => a + moneyOf(r).settle, 0);
  const pendingAll = (rows || []).filter((r) => !isSettled(r) && !isRefunded(r) && !needsRefund(r));
  const settledAll = (rows || []).filter((r) => isSettled(r) && !isRefunded(r));
  const refundAll = (rows || []).filter((r) => needsRefund(r));

  const markRefunded = async (r) => {
    if (!window.confirm(`토스 상점관리자에서 이 결제(${won(r.amount)})를 취소했습니까?\n\n[확인]을 누르면 환불 완료로 기록합니다. 실제 결제 취소는 여기서 되지 않습니다.`)) return;
    setBusyId(r.id);
    try {
      await updateDoc(doc(db, PG_COL, r.id), {
        settleStatus: "refunded",
        "distribution.status": "refunded",
        refundDoneAt: serverTimestamp(),
        refundDoneBy: adminName(),
        updatedAt: serverTimestamp(),
      });
      const isReferral = r.referralOrder === true || r.kind === "referral";
      if (isReferral && r.payerUid) {
        await addDoc(collection(db, "notifications"), {
          targetUids: [r.payerUid],
          title: "소개수수료 결제 취소",
          body: `카드로 결제한 소개수수료 ${won(r.amount)}의 결제를 취소했습니다. 카드사에 따라 반영까지 며칠 걸릴 수 있습니다.`,
          type: "pg_refunded",
          data: { orderId: r.orderId || null, requestId: r.id },
          read: false, sent: false,
          createdAt: serverTimestamp(),
        }).catch(() => {});
      }
      // 결제링크(작업대금) — 링크를 보낸 사업자에게 알린다. 결제한 고객은 회원이 아닐 수 있어 카드사 취소 문자로 안다
      if (!isReferral && r.uid) {
        await addDoc(collection(db, "notifications"), {
          targetUids: [r.uid],
          title: "결제 취소 완료",
          body: `${r.customerName || "고객"}님이 결제한 ${won(r.amount)}의 카드 결제를 취소했습니다. 이 건은 정산되지 않습니다.`,
          type: "pg_refunded",
          data: { orderId: r.orderId || null, requestId: r.id },
          read: false, sent: false,
          createdAt: serverTimestamp(),
        }).catch(() => {});
      }
      await load();
    } catch (e) { console.error(e); window.alert("환불 완료 처리에 실패했습니다. 다시 시도해 주세요."); }
    setBusyId(null);
  };

  const markSettled = async (r) => {
    const m = moneyOf(r);
    if (!r._account?.number) { window.alert("받을 정산계좌가 없습니다. 회원에게 정산계좌 등록을 요청해 주세요."); return; }
    const line = `${r._account.bank || ""} ${r._account.number} ${r._account.holder || ""}`.trim();
    if (!window.confirm(`${r.sellerName || "회원"}님에게 ${won(m.settle)}을 보냈습니까?\n\n받는 계좌: ${line}\n\n[확인]을 누르면 정산 완료로 기록하고 회원에게 알림을 보냅니다.`)) return;
    setBusyId(r.id);
    try {
      await updateDoc(doc(db, PG_COL, r.id), {
        settleStatus: "settled",
        "distribution.status": "done",
        "distribution.doneAt": serverTimestamp(),
        "distribution.by": adminName(),
        "distribution.amount": m.settle,
        "distribution.account": { bank: r._account.bank || "", number: r._account.number || "", holder: r._account.holder || "" },
        updatedAt: serverTimestamp(),
      });
      if (r._toUid) {
        await addDoc(collection(db, "notifications"), {
          targetUids: [r._toUid],
          title: `${KIND_LABEL[r.kind] || "결제 대금"} 정산 입금`,
          body: `${won(m.settle)}을 정산계좌로 입금했습니다.${m.fee != null ? ` (결제 ${won(m.amount)} − ${PG_FEE_NAME} ${won(m.fee)})` : ""}`,
          type: "pg_settled",
          data: { orderId: r.orderId || null, requestId: r.id },
          read: false, sent: false,
          createdAt: serverTimestamp(),
        }).catch(() => {});
      }
      await load();
    } catch (e) { console.error(e); window.alert("정산 완료 처리에 실패했습니다. 다시 시도해 주세요."); }
    setBusyId(null);
  };

  const downloadCsv = () => {
    const head = ["결제 일시", "종류", "오더 · 결제 항목", "낸 사람", "받는 사람", "받는 사람 uid", "결제 금액", PG_FEE_NAME, "정산 금액", "은행", "계좌번호", "예금주", "정산 상태", "정산 처리 일시"];
    const lines = filtered.map((r) => {
      const m = moneyOf(r);
      return [
        fmt(toDate(r.paidAt)), KIND_LABEL[r.kind] || r.kind || "", r.itemName || r.orderTitle || r.memo || "", r.customerName || "", r.sellerName || "", r._toUid || "",
        m.amount, m.fee == null ? "" : m.fee, m.settle, r._account?.bank || "", r._account?.number || "", r._account?.holder || "",
        isRefunded(r) ? "환불 완료" : needsRefund(r) ? `환불 필요(${r.refundReason || ""})` : isSettled(r) ? "정산 완료" : "정산 대기", fmt(toDate(r.distribution?.doneAt)),
      ].map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",");
    });
    const blob = new Blob(["﻿" + [head.join(","), ...lines].join("\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "pg결제정산.csv"; a.click(); URL.revokeObjectURL(a.href);
  };

  /* ── 월별 수수료 집계 (세금계산서 발행용) — 그 달에 결제됐고 환불되지 않은 건을 받는 회원별로 묶는다 ── */
  const months = useMemo(() => {
    const set = new Set([ymOf(new Date())]);
    (rows || []).forEach((r) => { const k = ymOf(toDate(r.paidAt)); if (k) set.add(k); });
    return [...set].sort().reverse();
  }, [rows]);
  const monthly = useMemo(() => {
    const map = new Map();
    (rows || []).forEach((r) => {
      if (isRefunded(r) || needsRefund(r)) return;
      if (ymOf(toDate(r.paidAt)) !== month) return;
      const m = moneyOf(r);
      if (m.fee == null) return;
      const key = r._toUid || "(받는 사람 없음)";
      const cur = map.get(key) || { uid: key, name: r.sellerName || "", count: 0, amount: 0, fee: 0, settle: 0 };
      cur.count += 1; cur.amount += m.amount; cur.fee += m.fee; cur.settle += m.settle;
      if (!cur.name && r.sellerName) cur.name = r.sellerName;
      map.set(key, cur);
    });
    // 세금계산서는 회원별 합계로 한 장 — 공급가 · 부가세도 합계에서 나눈다
    return [...map.values()].map((x) => { const supply = Math.round(x.fee / 1.1); return { ...x, supply, vat: x.fee - supply }; })
      .sort((a, b) => b.fee - a.fee);
  }, [rows, month]);
  const monthlySum = monthly.reduce((a, x) => ({ count: a.count + x.count, amount: a.amount + x.amount, fee: a.fee + x.fee, supply: a.supply + x.supply, vat: a.vat + x.vat, settle: a.settle + x.settle }), { count: 0, amount: 0, fee: 0, supply: 0, vat: 0, settle: 0 });

  // 집계에 나온 회원의 상호 · 이름 · 연락처 (세금계산서 받는 쪽 확인용)
  useEffect(() => {
    const need = monthly.map((x) => x.uid).filter((u) => u && !u.startsWith("(") && !names[u]);
    if (!need.length) return;
    let alive = true;
    Promise.all(need.map(async (u) => {
      try { const d = await getDoc(doc(db, "users", u)); const v = d.exists() ? d.data() : {}; const t = v.taxInvoice || {}; return [u, { company: t.company || v.companyName || v.bizName || "", name: v.name || v.nickname || "", phone: v.phone || v.phoneNumber || "", bizNo: t.bizNo || "", ceo: t.ceo || "", email: t.email || "", address: t.address || "", bizType: t.bizType || "" }]; }
      catch (e) { return [u, { company: "", name: "", phone: "" }]; }
    })).then((list) => { if (alive) setNames((prev) => ({ ...prev, ...Object.fromEntries(list) })); });
    return () => { alive = false; };
    // eslint-disable-next-line
  }, [monthly]);

  const downloadMonthlyCsv = () => {
    const head = ["귀속 월", "회원(상호)", "이름", "연락처", "사업자등록번호", "대표자", "세금계산서 이메일", "사업장 주소", "업태", "회원 uid", "결제 건수", "결제 합계", `${PG_FEE_NAME} 합계(VAT 포함)`, "공급가액", "부가세", "정산 합계"];
    const lines = monthly.map((x) => {
      const n = names[x.uid] || {};
      return [month, n.company || x.name || "", n.name || "", n.phone || "", n.bizNo || "", n.ceo || "", n.email || "", n.address || "", n.bizType || "", x.uid, x.count, x.amount, x.fee, x.supply, x.vat, x.settle]
        .map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",");
    });
    const blob = new Blob(["\ufeff" + [head.join(","), ...lines].join("\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `pg수수료집계_${month}.csv`; a.click(); URL.revokeObjectURL(a.href);
  };

  const tabBar = (
    <TabBar>
      <TabItem type="button" $on={tab === "settle"} onClick={() => setTab("settle")}>정산 처리</TabItem>
      <TabItem type="button" $on={tab === "monthly"} onClick={() => setTab("monthly")}>월별 수수료 집계</TabItem>
    </TabBar>
  );

  if (tab === "monthly") {
    return (
      <Page>
        <PageHead>
          <div>
            <PageTitle>PG 결제 정산</PageTitle>
            <PageDesc>정산에서 공제한 {PG_FEE_LABEL}의 달별 · 회원별 합계입니다. 홈프로 명의 세금계산서 발행에 쓰는 표입니다(익월 10일까지 발행). 환불된 결제는 빠집니다.</PageDesc>
          </div>
          <HeadRight><SmallBtn type="button" onClick={downloadMonthlyCsv} disabled={!monthly.length}>CSV 다운로드</SmallBtn></HeadRight>
        </PageHead>
        {tabBar}
        <FilterRow>
          <FilterLabel>귀속 월</FilterLabel>
          <Select value={month} onChange={(e) => setMonth(e.target.value)}>
            {months.map((m) => <option key={m} value={m}>{m.replace("-", "년 ")}월</option>)}
          </Select>
          <Count>{monthly.length}명 · {monthlySum.count}건</Count>
        </FilterRow>
        <SummaryTable>
          <tbody>
            <tr>
              <th>결제 합계</th><td>{won(monthlySum.amount)}</td>
              <th>수수료 합계 (VAT 포함)</th><td>{won(monthlySum.fee)}</td>
              <th>공급가액 · 부가세</th><td>{won(monthlySum.supply)} · {won(monthlySum.vat)}</td>
            </tr>
          </tbody>
        </SummaryTable>
        <div style={{ minHeight: 420 }}>
          {rows === null ? <Loading>불러오는 중...</Loading> : monthly.length === 0 ? <Empty>이 달에 수수료가 공제된 결제가 없습니다.</Empty> : (
            <TableWrap>
              <Table $minW="1260px">
                <thead>
                  <tr>
                    <Th>번호</Th><Th>회원(상호)</Th><Th>이름 · 연락처</Th><Th>세금계산서 정보</Th>
                    <Th style={{ textAlign: "right" }}>결제 건수</Th><Th style={{ textAlign: "right" }}>결제 합계</Th>
                    <Th style={{ textAlign: "right" }}>수수료 합계</Th><Th style={{ textAlign: "right" }}>공급가액</Th><Th style={{ textAlign: "right" }}>부가세</Th>
                    <Th style={{ textAlign: "right" }}>정산 합계</Th>
                  </tr>
                </thead>
                <tbody>
                  {monthly.map((x, i) => {
                    const n = names[x.uid] || {};
                    const num = { textAlign: "right", fontVariantNumeric: "tabular-nums" };
                    return (
                      <Tr key={x.uid}>
                        <Td>{i + 1}</Td>
                        <Td>{n.company || x.name || ""}<div><Mono>{x.uid}</Mono></div></Td>
                        <Td>{n.name || ""}{n.phone ? <div>{n.phone}</div> : null}</Td>
                        <Td>{n.email ? <>{n.bizNo}{n.ceo ? ` · ${n.ceo}` : ""}<div>{n.email}</div></> : <span style={{ color: "#d93025" }}>미등록</span>}</Td>
                        <Td style={num}>{x.count}건</Td>
                        <Td style={num}>{won(x.amount)}</Td>
                        <Td style={{ ...num, fontWeight: 600 }}>{won(x.fee)}</Td>
                        <Td style={num}>{won(x.supply)}</Td>
                        <Td style={num}>{won(x.vat)}</Td>
                        <Td style={num}>{won(x.settle)}</Td>
                      </Tr>
                    );
                  })}
                </tbody>
              </Table>
            </TableWrap>
          )}
        </div>
      </Page>
    );
  }

  return (
    <Page>
      <PageHead>
        <div>
          <PageTitle>PG 결제 정산</PageTitle>
          <PageDesc>카드로 결제된 소개수수료와 사업자도구 결제링크(작업대금)입니다. {PG_FEE_LABEL}를 뺀 정산 금액을 받는 사람 정산계좌로 보낸 뒤 [정산 완료 처리]를 눌러 주세요. 결제 뒤 오더가 취소됐거나 사업자가 결제 취소를 요청한 건은 '환불 필요'로 뜹니다 — 토스 상점관리자에서 결제를 취소한 뒤 [환불 완료 처리]를 누릅니다.</PageDesc>
        </div>
        <HeadRight><SmallBtn type="button" onClick={downloadCsv} disabled={!filtered.length}>CSV 다운로드</SmallBtn></HeadRight>
      </PageHead>
      {tabBar}

      <FilterRow>
        <FilterLabel>정산 상태</FilterLabel>
        <Select value={state} onChange={(e) => setState(e.target.value)}>
          <option value="pending">처리할 것 (정산 대기 · 환불 필요)</option>
          <option value="settled">처리 끝난 것</option>
          <option value="all">전체</option>
        </Select>
        <FilterLabel>종류</FilterLabel>
        <Select value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="all">전체</option>
          <option value="referral">소개수수료</option>
          <option value="work">작업대금(결제링크)</option>
        </Select>
        <Input placeholder="받는 사람 · 낸 사람 · 오더 · 결제 항목 · 예금주" value={q} onChange={(e) => setQ(e.target.value)} style={{ minWidth: 260 }} />
        <Count>{filtered.length}건</Count>
      </FilterRow>

      <SummaryTable>
        <tbody>
          <tr>
            <th>정산 대기</th><td>{pendingAll.length}건 · {won(sumSettle(pendingAll))}</td>
            <th>정산 완료</th><td>{settledAll.length}건 · {won(sumSettle(settledAll))}</td>
            <th>환불 필요</th><td>{refundAll.length}건 · {won(refundAll.reduce((a, r) => a + (Number(r.amount) || 0), 0))}</td>
          </tr>
        </tbody>
      </SummaryTable>

      {rows === null ? <Loading>불러오는 중...</Loading> : filtered.length === 0 ? <Empty>{state === "pending" ? "처리할 결제가 없습니다." : "조건에 맞는 결제가 없습니다."}</Empty> : (
        <TableWrap>
          <Table $minW="1280px">
            <thead>
              <tr>
                <Th>결제 일시</Th><Th>종류</Th><Th>오더 · 결제 항목</Th><Th>낸 사람</Th><Th>받는 사람</Th>
                <Th style={{ textAlign: "right" }}>결제 금액</Th><Th style={{ textAlign: "right" }}>결제·정산 수수료</Th><Th style={{ textAlign: "right" }}>정산 금액</Th>
                <Th>정산 계좌</Th><Th>정산 상태</Th><Th>처리</Th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((r) => {
                const m = moneyOf(r);
                const done = isSettled(r);
                const refunded = isRefunded(r);
                const refund = needsRefund(r);
                return (
                  <Tr key={r.id}>
                    <Td>{fmt(toDate(r.paidAt))}</Td>
                    <Td>{KIND_LABEL[r.kind] || r.kind || ""}</Td>
                    <Td style={{ whiteSpace: "normal", minWidth: 180 }}>
                      {r.orderId
                        ? <a href={`/order/detail/${r.orderId}`} target="_blank" rel="noreferrer" style={{ textDecoration: "underline" }}>{r.orderTitle || r.itemName || r.memo || r.orderId}</a>
                        : (r.itemName || r.orderTitle || r.memo || "")}
                      {r.orderId && r.itemName && r.itemName !== r.orderTitle ? <div>{r.itemName}</div> : null}
                    </Td>
                    <Td>{r.customerName || ""}</Td>
                    <Td>{r.sellerName || ""}<div><Mono>{r._toUid}</Mono></div></Td>
                    <Td style={{ textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{won(m.amount)}</Td>
                    <Td style={{ textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{m.fee == null ? "" : won(m.fee)}</Td>
                    <Td style={{ textAlign: "right", fontVariantNumeric: "tabular-nums", fontWeight: 600 }}>{won(m.settle)}</Td>
                    <Td style={{ whiteSpace: "normal", minWidth: 190 }}>
                      {r._account
                        ? <>{r._account.bank} {r._account.number}<div>{r._account.holder}{r._accountFromProfile ? " (회원 정보의 계좌)" : ""}</div></>
                        : <Status $color="#b91c1c">정산계좌 미등록</Status>}
                    </Td>
                    <Td>
                      {refunded ? (
                        <Status $color="#545E6B">환불 완료</Status>
                      ) : refund ? (
                        <>
                          <Status $color="#b91c1c" $weight={700}>환불 필요</Status>
                          <div style={{ fontSize: 14, whiteSpace: "normal" }}>{r.refundReason || "오더가 취소됨"}{done ? " · 이미 정산한 건입니다. 회원에게 회수가 필요합니다" : ""}</div>
                        </>
                      ) : (
                        <Status $color={done ? "#15803d" : "#b45309"} $weight={done ? 500 : 700}>{done ? "정산 완료" : "정산 대기"}</Status>
                      )}
                      {done && <div style={{ fontSize: 14 }}>{fmt(toDate(r.distribution?.doneAt))}{r.distribution?.by ? ` · ${r.distribution.by}` : ""}</div>}
                    </Td>
                    <Td>
                      {refund
                        ? <SmallBtn type="button" onClick={() => markRefunded(r)} disabled={busyId === r.id}>{busyId === r.id ? "처리 중" : "환불 완료 처리"}</SmallBtn>
                        : (!done && !refunded) && <SmallBtn type="button" onClick={() => markSettled(r)} disabled={busyId === r.id}>{busyId === r.id ? "처리 중" : "정산 완료 처리"}</SmallBtn>}
                    </Td>
                  </Tr>
                );
              })}
            </tbody>
          </Table>
        </TableWrap>
      )}
    </Page>
  );
}

/* 탭바 — 한 박스로 묶고 탭 사이에만 세로선, 열린 탭은 연회색 면 + 굵은 글씨 (형 기준 탭바) */
const TabBar = styled.div`display: inline-flex; align-self: flex-start; border: 1px solid #d9dee5; background: #fff;`;
const TabItem = styled.button`
  height: 44px; padding: 0 26px; border: none; font-family: inherit; font-size: 15px; cursor: pointer; color: #14181F;
  background: ${(p) => (p.$on ? "#e9ecf1" : "#fff")}; font-weight: ${(p) => (p.$on ? 700 : 400)};
  & + & { border-left: 1px solid #d9dee5; }
`;
