/**
 * 사업자도구 · 결제링크 보내기 / 조회 (대표 리뷰 9/17 → 11/28 개편)
 *
 *  사업자가 홈프로 명의 결제링크를 만들어 고객(홈프로 회원 · 일반 고객)에게 보내고, 결제 여부를 한 화면에서 본다.
 *
 * 문서 (pg_payment_requests)
 *   target        "member" 홈프로 고객(오더로 연결된 회원) | "guest" 일반 고객(미가입 소비자 · 외부 거래처)
 *   customerUid   member 일 때 그 회원. orderId · orderTitle 은 고른 오더
 *   customerName · customerPhone   받는 분 이름(상호) · 휴대폰
 *   itemName      결제 항목명(결제창 · 영수증에 나오는 이름). memo 는 덧붙이는 말
 *   amount        청구 금액(VAT 포함)
 *   refundNote    취소·환불 안내, expiresAt 링크 유효기간, sellerPhone 문의받을 사업자 번호
 *   feeRate · feeAmount · settleAmount   PG 결제·정산 수수료 3.5%(config/pgFee.js). 결제 승인 때 서버가 다시 적는다
 *   smsCount · lastSentAt · sends[]      문자 발송 기록 (서버 payLinkSend)
 *   refundNeeded · refundReason          결제 뒤 사업자가 취소를 요청한 건 → 관리자 'PG 결제 정산'의 환불 필요
 *
 * 상태 (status)
 *   link_issued  링크 발급(만들면 바로 이 상태)   paying  결제 진행   paid  결제완료 — 서버(payLinkConfirm)만 바꾼다
 *   canceled     취소      requested  예전 화면에서 만들고 링크를 아직 안 낸 것(지금은 만들지 않는다)
 * 화면에 보이는 상태는 pgViewState() — 결제대기 / 결제완료 / 만료 / 취소.
 * 정산 (settleStatus) — paid 이후: pending → settled, 환불하면 refunded. 정산은 운영자가 관리자 화면에서 처리한다.
 * 돈의 길: PG → 홈프로 → 수수료 3.5%를 뺀 금액을 사업자 정산계좌로.
 */
import {
  collection, doc, getDoc, getDocs, setDoc, query, where, updateDoc, serverTimestamp, onSnapshot, Timestamp, arrayUnion,
} from "firebase/firestore";
import { getFunctions, httpsCallable } from "firebase/functions";
import { db, firebaseApp, FUNCTIONS_REGION } from "../api/config";
import { REFERRAL_PG_FEE_RATE, referralPgSettle } from "../config/referralReceive";
import { PG_FEE_RATE, pgSettle } from "../config/pgFee";

export const PG_COL = "pg_payment_requests";

export const PG_STATUS_LABEL = {
  requested: "링크 발급 전",
  link_issued: "결제대기",
  paying: "결제대기",
  paid: "결제완료",
  canceled: "취소",
};

export const PG_SETTLE_LABEL = { pending: "정산 대기", settled: "정산 완료", refunded: "환불 완료" };

export const PG_KIND = {
  work: { label: "작업대금", desc: "홈프로 오더 또는 외부 일반 고객의 작업대금" },
  referral: { label: "소개수수료", desc: "홈프로에서 오더를 공유해 생긴 소개수수료" },
};

/** 결제 대상 구분 */
export const PG_TARGETS = [
  { value: "member", label: "홈프로 고객", desc: "홈프로 오더로 연결된 회원입니다. 오더를 고르면 이름 · 연락처 · 작업명이 자동으로 들어갑니다." },
  { value: "guest", label: "일반 고객", desc: "홈프로에 가입하지 않은 고객 · 거래처입니다. 이름과 휴대폰 번호를 직접 입력합니다." },
];
export const pgTargetLabel = (v) => (PG_TARGETS.find((t) => t.value === v) || {}).label || "";

/** 링크 유효기간 보기(일) */
export const PG_EXPIRE_DAYS = [3, 7, 14, 30];
export const PG_EXPIRE_DEFAULT = 7;
/** 취소·환불 안내 기본 글 — 사업자가 고쳐 쓸 수 있다 */
export const PG_REFUND_NOTE_DEFAULT = "작업을 시작하기 전에는 전액 취소할 수 있습니다. 작업을 마친 뒤의 취소 · 환불은 담당 사업자와 협의해 주세요.";

const ms = (v) => (v?.toMillis ? v.toMillis() : v ? new Date(v).getTime() : 0);
/** 휴대폰 번호를 숫자만, 국내 꼴로 — 회원 정보에는 +8210… 꼴로 들어 있는 경우가 있다 */
export const pgLocalPhone = (v) => String(v || "").replace(/[^0-9]/g, "").replace(/^82(?=1)/, "0");

/** 유효기간이 지났나 (결제가 끝난 건은 만료가 없다) */
export const isPgExpired = (r) => !!r && r.status !== "paid" && r.status !== "canceled" && ms(r.expiresAt) > 0 && ms(r.expiresAt) < Date.now();

/**
 * 화면에 보이는 상태 한 가지.
 *   waiting 결제대기 · paid 결제완료 · expired 만료 · canceled 취소
 */
export function pgViewState(r) {
  if (!r) return "waiting";
  if (r.status === "paid") return "paid";
  if (r.status === "canceled") return "canceled";
  if (isPgExpired(r)) return "expired";
  return "waiting";
}
export const PG_VIEW_LABEL = { waiting: "결제대기", paid: "결제완료", expired: "만료", canceled: "취소" };

/** 결제완료 뒤의 정산 한 줄 — 정산 대기 / 정산 완료 / 취소 요청 중 / 환불 완료 */
export function pgSettleText(r) {
  if (!r || r.status !== "paid") return "";
  if (r.settleStatus === "refunded") return "환불 완료";
  if (r.refundNeeded === true) return "결제 취소 요청 중";
  if (r.settleStatus === "settled" || r.distribution?.status === "done") return "정산 완료";
  return "정산 대기";
}

/** 오더의 작업 날짜를 실제 날짜로 — '오늘·긴급·내일'은 접수일 기준으로 바꾸고, 날짜가 없는 선택지(협의 등)는 그 말 그대로 */
export function workDateOf(order) {
  const f = (d) => `${d.getFullYear()}.${d.getMonth() + 1}.${d.getDate()}`;
  if (order?.workDatePicker) return order.workDatePicker.replace(/-/g, ".").replace(/\.0/g, ".");
  const wd = order?.workDate || order?.schedule;
  if (!wd) return null;
  const base = order.createdAt?.toDate ? order.createdAt.toDate() : new Date();
  if (wd === "오늘" || wd === "긴급") return f(base);
  if (wd === "내일") { const d = new Date(base); d.setDate(d.getDate() + 1); return f(d); }
  return wd;
}

/** 결제 한 건 최대 금액 — PG 심사 요청 (형 지시 2026-10-15). 서버 functions/payLink.js 도 같은 값으로 막는다 */
export const PG_MAX_AMOUNT = 3000000;
export const PG_MAX_MSG = "결제 금액은 최대 3,000,000원까지 가능합니다";

/* 고객에게 나가는 주소는 대표 도메인으로 통일한다 — 앱(WebView)은 web.app 주소로 떠 있어 그대로 쓰면 문자 · 복사마다 주소가 달라진다.
   개발 중(localhost)에는 지금 주소를 그대로 쓴다. 서버 payLinkSend 의 LINK_ORIGIN 과 같은 값 */
const PG_PUBLIC_ORIGIN = "https://www.tryhomepro.com";
export const pgLinkUrl = (id) => `${/^(localhost|127\.0\.0\.1)$/.test(window.location.hostname) ? window.location.origin : PG_PUBLIC_ORIGIN}/pg/${id}`;

/**
 * 결제링크 만들기 — 만들면 바로 링크가 발급된 상태다(예전의 '요청 생성 → 링크 발급' 두 단계를 하나로).
 * 문자 발송은 sendPgLink(서버)가 따로 한다.
 */
export async function createPgLink(uid, {
  target, customerUid = null, customerName, customerPhone, itemName, amount, memo = "",
  orderId = null, orderTitle = null, expireDays = PG_EXPIRE_DEFAULT, refundNote = "",
  sellerName = "", sellerPhone = "", account = null,
}) {
  const amt = Math.round(Number(amount));
  if (!uid) throw new Error("로그인 정보를 확인해 주세요");
  if (!(amt >= 1000)) throw new Error("결제 금액은 1,000원부터 가능합니다");
  if (amt > PG_MAX_AMOUNT) throw new Error(PG_MAX_MSG);
  const days = PG_EXPIRE_DAYS.includes(Number(expireDays)) ? Number(expireDays) : PG_EXPIRE_DEFAULT;
  const m = pgSettle(amt);
  const ref = doc(collection(db, PG_COL));
  await setDoc(ref, {
    uid,
    sellerName: sellerName || "",
    sellerPhone: pgLocalPhone(sellerPhone),
    kind: "work",
    target: target === "member" ? "member" : "guest",
    customerUid: target === "member" ? (customerUid || null) : null,
    customerName: String(customerName || "").trim(),
    customerPhone: pgLocalPhone(customerPhone),
    itemName: String(itemName || "").trim(),
    memo: String(memo || "").trim(),
    amount: amt,
    orderId: orderId || null,
    orderTitle: orderTitle || null,
    refundNote: String(refundNote || "").trim(),
    expireDays: days,
    expiresAt: Timestamp.fromMillis(Date.now() + days * 86400000),
    // 돈의 길: PG → 홈프로 → 수수료를 뺀 금액을 사업자 정산계좌로 (형 확정 2026-10-13, 수수료 3.5%는 대표 11/28)
    settleRoute: "platform",
    feeRate: PG_FEE_RATE,
    feeAmount: m.fee,
    settleAmount: m.settle,
    distribution: { status: "pending", toUid: uid, account: account?.number ? { bank: account.bank || "", number: account.number || "", holder: account.holder || "" } : null },
    status: "link_issued",
    linkUrl: pgLinkUrl(ref.id),
    linkIssuedAt: serverTimestamp(),
    settleStatus: null,
    smsCount: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  return ref.id;
}

/** 문자(와 홈프로 회원이면 앱 푸시)로 링크 보내기 — 서버 payLinkSend. 돌려주는 값 { ok, sms, push, url } */
export async function sendPgLink(id) {
  try {
    const res = await httpsCallable(getFunctions(firebaseApp, FUNCTIONS_REGION), "payLinkSend")({ requestId: id });
    return res?.data || {};
  } catch (e) {
    const msg = String(e?.message || "").replace(/^FirebaseError:\s*/, "");
    throw new Error(!msg || /internal/i.test(msg) ? "문자를 보내지 못했습니다. 링크 복사로 직접 전달해 주세요." : msg);
  }
}

/** 문자 말고 다른 길로 보낸 기록(복사 · 공유) — 목록의 '보낸 기록'에만 쓴다. 실패해도 조용히 넘어간다 */
export async function logPgShare(id, channel) {
  try {
    await updateDoc(doc(db, PG_COL, id), { sends: arrayUnion({ at: Timestamp.now(), channel, ok: true }), updatedAt: serverTimestamp() });
  } catch (_) { /* 무시 */ }
}

/** 예전 화면에서 만든 '링크 발급 전' 요청에 링크 내기 */
export async function issuePgLink(id) {
  await updateDoc(doc(db, PG_COL, id), {
    status: "link_issued",
    linkUrl: pgLinkUrl(id),
    linkIssuedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
}

/** 결제 전 취소 — 링크가 바로 닫힌다 */
export async function cancelPgRequest(id) {
  await updateDoc(doc(db, PG_COL, id), { status: "canceled", canceledAt: serverTimestamp(), updatedAt: serverTimestamp() });
}

/**
 * 결제 뒤 취소 요청 — 카드 취소는 운영자가 한다. 요청에 '환불 필요'를 적어 관리자 'PG 결제 정산'에 띄운다.
 * 이미 정산(입금)이 끝난 건은 앱에서 받지 않는다.
 */
export async function requestPgRefund(id, reason = "") {
  const ref = doc(db, PG_COL, id);
  const snap = await getDoc(ref);
  if (!snap.exists()) throw new Error("결제 요청을 찾을 수 없습니다");
  const r = snap.data();
  if (r.status !== "paid") throw new Error("결제가 끝난 건만 취소를 요청할 수 있습니다");
  if (r.settleStatus === "refunded") throw new Error("이미 환불이 끝난 결제입니다");
  if (r.refundNeeded === true) throw new Error("이미 취소를 요청한 결제입니다");
  if (r.settleStatus === "settled" || r.distribution?.status === "done") throw new Error("이미 정산된 결제입니다. 고객센터로 문의해 주세요");
  await updateDoc(ref, {
    refundNeeded: true,
    refundReason: `사업자 취소 요청${reason ? ` · ${String(reason).trim().slice(0, 100)}` : ""}`,
    refundRequestedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
}

const sortByCreated = (list) => list.sort((a, b) => ms(b.createdAt) - ms(a.createdAt));

/** 내가 보낸 결제링크 — 오더 소개수수료 카드 결제(내가 '받는 사람'으로 적힌 것)는 여기 목록이 아니다 */
const mineOnly = (list) => list.filter((r) => r.referralOrder !== true);

export async function listMyPgRequests(uid) {
  const snap = await getDocs(query(collection(db, PG_COL), where("uid", "==", uid)));
  return sortByCreated(mineOnly(snap.docs.map((d) => ({ id: d.id, ...d.data() }))));
}

/** 보낸 링크 목록 실시간 구독 — 결제가 승인되면 화면이 저절로 결제완료로 바뀐다. 돌려주는 값은 구독 해제 함수 */
export function watchMyPgRequests(uid, onRows) {
  return onSnapshot(
    query(collection(db, PG_COL), where("uid", "==", uid)),
    (snap) => onRows(sortByCreated(mineOnly(snap.docs.map((d) => ({ id: d.id, ...d.data() }))))),
    () => onRows([]),
  );
}

export async function getPgRequest(id) {
  const s = await getDoc(doc(db, PG_COL, id));
  return s.exists() ? { id: s.id, ...s.data() } : null;
}

/* ───────── 오더 소개수수료 카드 결제 (대표 리뷰 2026-11-27 '소개수수료 수령 수단') ─────────
 * 접수자가 'PG안전결제 받기'(pg) 또는 '상관없음'(any)으로 접수한 오더에서, 배정된 홈프로(수락자)가 소개수수료를 카드로 낸다.
 *   오더 상세 [카드로 결제하기] → 여기서 결제 요청 문서를 만들고 → 결제 화면(/pg/:id)에서 토스 카드 결제창.
 *   결제가 승인되면 서버(functions/payLink.js payLinkConfirm)가 요청을 paid 로 바꾸고, 오더의 referralPay 를
 *   { status:"confirmed", method:"pg" } 로 바꾼다 — 접수자가 따로 [입금 확인]을 누르지 않는다.
 * 돈의 길: PG → 홈프로(플랫폼) 정산계좌 → 결제수수료 3.5%(VAT 포함)를 뺀 금액을 접수자 정산계좌로 정산.
 *   정산 API 는 아직 없다. 문서에 settleRoute:"platform" · feeAmount · settleAmount · distribution { status:"pending", toUid, account } 를 남겨
 *   정산할 대상 · 금액 · 계좌를 이 값으로 찾는다.
 * 문서에서 uid 는 '받는 사람'(접수자), payerUid 는 '내는 사람'(수락자). referralOrder:true 가 서버의 자동 입금 확인 표시다.
 * 오더 문서에는 referralPg { requestId, amount } 를 남겨, 아직 안 낸 요청이 있으면 새로 만들지 않고 그것으로 다시 연다.
 *
 * (오더 시공대금 결제 링크 — createOrderPayLink 등 — 는 대표 리뷰 11/27 "시공대금 PG기능 삭제"로 걷어냈다.
 *  예전 오더 문서의 payLink 필드와 그때 만든 결제 요청 문서는 그대로 남아 있다.) */
export async function createReferralPayRequest(order, { payerUid, payerName, amount, receiverAccount = null }) {
  const amt = Math.round(Number(amount));
  if (!order?.id) throw new Error("오더를 찾을 수 없습니다");
  if (!payerUid) throw new Error("로그인 정보를 확인해 주세요");
  if (!(amt > 0)) throw new Error("소개수수료 금액이 아직 정해지지 않았습니다");
  if (amt > PG_MAX_AMOUNT) throw new Error(PG_MAX_MSG);

  // 화면이 열려 있는 사이 입금 확인 · 결제가 끝났을 수 있어 오더를 다시 읽는다
  const orderRef = doc(db, "homepro_orders", order.id);
  const snap = await getDoc(orderRef);
  const cur = snap.exists() ? snap.data() : order;
  if (cur.orderStatus === "취소" || cur.orderStatus === "거부") throw new Error("취소된 오더입니다");
  if (cur.matchedProUid && cur.matchedProUid !== payerUid) throw new Error("배정된 홈프로만 결제할 수 있습니다");
  if (cur.referralPay?.status === "confirmed") throw new Error("이미 입금 확인이 끝난 소개수수료입니다");
  if (cur.referralPay?.status === "sent") throw new Error("이미 입금 완료로 표시한 소개수수료입니다. 접수자 확인을 기다려 주세요");

  // 아직 안 낸 요청이 있으면 그것으로 다시 연다. 금액이 달라졌으면 옛 요청은 취소하고 새로 만든다
  const prevId = cur.referralPg?.requestId;
  if (prevId) {
    const prev = await getPgRequest(prevId).catch(() => null);
    if (prev) {
      if (prev.status === "paid") throw new Error("이미 결제가 끝난 소개수수료입니다");
      const open = prev.status === "link_issued" || prev.status === "paying";
      if (open && Number(prev.amount) === amt && prev.payerUid === payerUid) return prevId;
      if (open) await cancelPgRequest(prevId).catch(() => {});
    }
  }

  const { fee, settle } = referralPgSettle(amt);
  const ref = doc(collection(db, PG_COL));
  await setDoc(ref, {
    uid: cur.createdBy || order.createdBy || null,          // 받는 사람 = 접수자
    sellerName: cur.writer || order.writer || "접수자",
    kind: "referral",
    amount: amt,
    customerName: String(payerName || "홈프로").trim(),      // 내는 사람 = 수락자
    customerPhone: "",
    memo: `소개수수료 · ${cur.title || order.title || ""}`.trim(),
    orderId: order.id,
    orderTitle: cur.title || order.title || null,
    payerUid,
    referralOrder: true,
    settleRoute: "platform",
    feeRate: REFERRAL_PG_FEE_RATE,
    feeAmount: fee,
    settleAmount: settle,
    distribution: {
      status: "pending",
      toUid: cur.createdBy || order.createdBy || null,
      account: receiverAccount?.number
        ? { bank: receiverAccount.bank || "", number: receiverAccount.number || "", holder: receiverAccount.holder || "" }
        : null,
    },
    workDate: workDateOf({ ...order, ...cur }),
    status: "link_issued",
    linkUrl: pgLinkUrl(ref.id),
    linkIssuedAt: serverTimestamp(),
    settleStatus: null,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  await updateDoc(orderRef, {
    referralPg: { requestId: ref.id, amount: amt, createdAt: serverTimestamp() },
    updatedAt: serverTimestamp(),
  });
  return ref.id;
}

/**
 * 결제링크를 보낼 수 있는 내 오더 — 상대가 정해진 오더만(내가 배정받은 오더의 접수자, 내가 접수한 오더의 배정 홈프로).
 * 돌려주는 값: [{ id, title, orderStatus, otherUid, role }] — role: "pro"(내가 수행) | "owner"(내가 접수)
 */
export async function listMyOrdersForPg(uid) {
  const col = collection(db, "homepro_orders");
  const [a, b] = await Promise.all([
    getDocs(query(col, where("createdBy", "==", uid))),
    getDocs(query(col, where("matchedProUid", "==", uid))),
  ]);
  const map = new Map();
  [...a.docs, ...b.docs].forEach((d) => map.set(d.id, { id: d.id, ...d.data() }));
  return [...map.values()]
    .filter((o) => o.orderStatus !== "취소" && o.orderStatus !== "거부" && o.matchedProUid && o.createdBy && o.matchedProUid !== o.createdBy)
    .map((o) => ({ ...o, role: o.matchedProUid === uid ? "pro" : "owner", otherUid: o.matchedProUid === uid ? o.createdBy : o.matchedProUid }))
    .sort((x, y) => ms(y.createdAt) - ms(x.createdAt))
    .slice(0, 50);
}

/** 오더 상대 회원의 이름 · 휴대폰 (결제링크 받는 분 자동 입력용) */
export async function getPgCounterpart(uid) {
  if (!uid) return { name: "", phone: "" };
  try {
    const s = await getDoc(doc(db, "users", uid));
    const u = s.exists() ? s.data() || {} : {};
    return {
      name: u.companyName || u.bizName || u.nickname || u.name || "",
      phone: pgLocalPhone(u.phone || u.phoneNumber),
    };
  } catch (_) { return { name: "", phone: "" }; }
}
