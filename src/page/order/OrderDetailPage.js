/* eslint-disable */
import React, { useState, useEffect, useCallback, useContext } from "react";
import { insuranceHidden, ORDER_DETAIL_INSURANCE_ROW } from "../../config/featureFlags";
import { fetchRecruitSiblings, recruitLine } from "../../service/RecruitService";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import styled, { keyframes } from "styled-components";
import { THEME, CATEGORIES, ORDER_STATUS } from "../../config/homeproConfig";
import ORDER_FORM_CONFIG, { infoIncentiveText, COMMON_B2B_FIELDS } from "../../config/orderFormConfig";
import { getOrder, formatOrderTime, hasMyQuote, sendQuote, getQuotes, acceptQuote, updateOrderStatus, addOrderLog, getOrderLogs } from "../../service/OrderService";
import { createChatRoom } from "../../service/ChatService";
import { getMyProDocs } from "../../service/ProService";
import { getUserProfileByUid } from "../../service/UserProfileService";
import {
  getReferralFeeAmount, isCheckInBlockedByQuote, getUserAccount,
  buildTossSendUrl, openExternal, markReferralSent, confirmReferralReceived,
} from "../../service/PayFlowService";
import { PG_MAX_AMOUNT, createReferralPayRequest } from "../../service/PgPaymentService";
import { referralReceiveOf, referralReceiveLabel, referralAllowsPg, referralAllowsTransfer, referralPgSettle, REFERRAL_PG_FEE_RATE } from "../../config/referralReceive";
import { PG_FEE_LABEL, pgSettle, pgSettleLines } from "../../config/pgFee";
import { acquireLock, releaseLock, subscribeLock, isLockValid, lockRemainSec, validCompareLocks, COMPARE_MAX } from "../../service/OrderLockService";
import { isInsuranceRequired, getOrderInsuranceState, needsInsuranceDecision, autoApplyPolicy, skipOrderInsurance, resetOrderInsurance, INSURANCE_TYPE_LABEL } from "../../service/OrderInsuranceService";
import { useAuth } from "../../context/AuthContext";
import { UserContext } from "../../context/User";
// TODO: 에이전트A가 만들 함수들 — 아직 없으면 런타임에서 에러 catch
let acceptOrder, applyToOrder, setOrderWaiting, getApplicants, selectPro;
try {
  const os = require("../../service/OrderService");
  acceptOrder = os.acceptOrder;
  applyToOrder = os.applyToOrder;
  setOrderWaiting = os.setOrderWaiting;
  getApplicants = os.getApplicants;
  selectPro = os.selectPro;
} catch (e) {}
let isBlockedEither;
try {
  const bs = require("../../service/BlockService");
  isBlockedEither = bs.isBlockedEither;
} catch (e) {}
import SimpleBackLayout from "../../screen/Layout/Layout/SimpleBackLayout";
import {
  IoLocationOutline,
  IoCalendarOutline,
  IoPersonOutline,
  IoCashOutline,
  IoChatbubbleEllipsesOutline,
  IoCallOutline,
  IoHomeOutline,
  IoChevronBack,
  IoChevronForward,
  IoCloseOutline,
  IoCheckmarkCircle,
  IoPersonCircleOutline,
  IoCopyOutline,
} from "react-icons/io5";
import { collection, addDoc, serverTimestamp, doc, updateDoc, getDoc } from "firebase/firestore";
import { db } from "../../api/config";
import { CATEGORY_ICONS } from "../../utility/CategoryIcons";
import { SCHEDULE_OPTIONS } from "../../config/homeproConfig";
import { GradeBadge } from "../../utility/gradeUtils";
import { getAccessTier, getTierDelaySec, getAcceptRemainSec, formatAcceptRemain, TIER_LABEL, tierFullLabel } from "../../utility/tierUtils";
import { pcOnly, PC } from "../../pc/pcKit";
import usePcWide from "../../hooks/usePcWide";
import { isIosApp } from "../../bridge/webviewBridge";
import { acceptBlockReason } from "../../utility/acceptRules";

const STATUS_BADGE = {
  "접수": { bg: THEME.logoPurple, text: "#fff" },
  "지원가능": { bg: THEME.primary, text: "#fff" },
  "배차대기": { bg: "#F59E0B", text: "#fff" },
  "진행중": { bg: THEME.primary, text: "#fff" },
  "작업완료": { bg: THEME.success, text: "#fff" },
  "취소": { bg: THEME.danger, text: "#fff" },
  "완료": { bg: THEME.success, text: "#fff" },
};

const PRICE_TYPE_LABEL = { fixed: "시공금액", balance: "잔금", hpoint: "H-포인트", onsite: "현장견적", estimate: "견적요청", quote: "견적요청", info: "정보공유", contract: "도급", sale: "매매" };
const MATCH_TYPE_LABEL = { priority: "빠른배정", compare: "비교선정", direct: "지정배정" };
const HP_ASSIGNED_STATUSES = new Set(["배정", "선정대기", "업체선택대기", "완료", "마감"]);
// 종료된 오더 — 되돌릴 수 없으므로 접수자의 대기·재접수·취소를 모두 막는다 (대표 지시 8/5)
const CLOSED_STATUSES = new Set(["완료", "취소", "거부", "마감", "리뷰"]);
// 운영자가 숨긴 오더 안내 (대표 리뷰 11/22 — 관리자 강제 숨김, homepro_orders.adminHidden)
const ADMIN_HIDDEN_TEXT = "운영자에 의해 숨김 처리된 오더입니다";

const OrderDetailPage = () => {
  const { state } = useLocation();
  const { orderId } = useParams();
  const navigate = useNavigate();
  const { user } = useContext(UserContext);
  const { userData } = useAuth();
  const [fetchedOrder, setFetchedOrder] = useState(null);
  const order = fetchedOrder || state?.order; // 액션 후 재조회분이 우선
  const category = state?.category || (order ? CATEGORIES.find((c) => c.id === order.categoryId) : null);
  const myUid = userData?.uid || user?.USERS_ID;
  const myName = userData?.nickname || userData?.name || "사용자";
  const pcWide = usePcWide(); // PC 넓은 화면 — 배치만 다르게(사진 썸네일 줄). 로직은 공유

  // state 없으면 Firestore에서 직접 조회
  useEffect(() => {
    if (state?.order || !orderId) return;
    getOrder(orderId).then((data) => {
      if (data) setFetchedOrder(data);
    }).catch((err) => console.error("오더 조회 실패:", err));
  }, [orderId, state?.order]);

  const [photoIdx, setPhotoIdx] = useState(0);
  const [toast, setToast] = useState("");
  const [orderLogs, setOrderLogs] = useState([]);
  const [proDocs, setProDocs] = useState(null);
  const [showQuoteSheet, setShowQuoteSheet] = useState(false);
  const [quotePrice, setQuotePrice] = useState("");
  const [quoteMsg, setQuoteMsg] = useState("");
  const [quoteSending, setQuoteSending] = useState(false);
  const [quotes, setQuotes] = useState([]);
  const [isBlocked, setIsBlocked] = useState(false);
  const [applicants, setApplicants] = useState([]);
  const [showCancelModal, setShowCancelModal] = useState(false);
  // [대기]는 배정 전이어도 한 번 더 확인받는다 (대표 리뷰 11/21)
  const [showWaitModal, setShowWaitModal] = useState(false);
  // [?] 안내 팝업 — 접수폼과 같은 문구 · 같은 모양 (대표 리뷰 11/22). { title, items:[{name,desc}] | text }
  const [helpPopup, setHelpPopup] = useState(null);
  // 정보공유 미계약 신고 (대표 10/26)
  const [showNoContract, setShowNoContract] = useState(false);
  const [ncReason, setNcReason] = useState("");
  const [ncDetail, setNcDetail] = useState("");
  const [cancelReason, setCancelReason] = useState("");
  const [matchedProInfo, setMatchedProInfo] = useState(null); // 배정된 홈프로 프로필(접수자 시점)
  // 구인 모집 묶음 — 같은 접수에서 올라온 오더들을 읽어 "[4명중 2명 모집] 3/4" 를 보여 준다 (대표 리뷰 11/21 · 11/24)
  const [recruitSiblings, setRecruitSiblings] = useState([]);
  const recruitGroupId = order?.recruit?.groupId || null;
  useEffect(() => {
    if (!recruitGroupId) { setRecruitSiblings([]); return; }
    let alive = true;
    fetchRecruitSiblings(recruitGroupId).then((list) => { if (alive) setRecruitSiblings(list); }).catch(() => {});
    return () => { alive = false; };
  }, [recruitGroupId, order?.orderStatus]);
  const isOwner = order?.createdBy === myUid;
  const matchType = order?.matchType; // "priority" | "compare" | "direct"
  const isMatchedPro = order?.matchedProUid === myUid;
  // 비교선정에 지원했고 아직 선정 전 → 상태 "선정대기" + 접수자와 전화/채팅 가능 (대표 지시 7/24)
  const isApplicant = !isOwner && !isMatchedPro && (order?.applicantUids || []).includes(myUid);
  const isPendingApplicant = isApplicant && !order?.matchedProUid;
  const isUnselectedApplicant = isApplicant && !!order?.matchedProUid;
  // 금액 미정 단가유형(현장견적/견적요청) — 수락 단계에서 금액 입력 X.
  // 명세 D8/E11: 매칭방식(빠른/비교)으로 먼저 수락·배정되고, 견적가는 배정 후 전송.
  // (현장견적·견적요청 모두 동일 흐름으로 통합 — 견적 먼저 보내기 패러다임 폐지)
  const isUnpriced = ["onsite", "estimate", "quote"].includes(order?.b2bPriceType);
  // 정보공유 오더 — 견적·체크인 없이 리드 확인 → 계약 성사로 진행 (대표 지시 8/20)
  const isInfoOrder = order?.b2bPriceType === "info";

  const showToast = useCallback((msg) => { setToast(msg); setTimeout(() => setToast(""), 2000); }, []);

  /* ── 돈·H-포인트 흐름 (대표 확정 9/13): 소개수수료 송금 → 입금 확인 / 후불 대금 지급 → 입금 확인 ── */
  const [payAccount, setPayAccount] = useState(undefined); // 접수자 정산계좌 (undefined=미조회, null=없음)
  const [payBusy, setPayBusy] = useState(false);
  const receiptInputRef = React.useRef(null);
  const referralFeeInfo = order ? getReferralFeeAmount(order) : { amount: 0, pending: false };
  const referralOpen = !!(order && order.matchedProUid && order.orderStatus !== "취소" && order.orderStatus !== "거부"
    && (referralFeeInfo.pending || referralFeeInfo.amount > 0));
  /* 소개수수료 수령 수단 (대표 리뷰 11/27) — 오더 문서 referralReceiveMethod: any 상관없음 / transfer 계좌이체 / pg 카드. 없으면 계좌이체.
     돈으로 주는 소개수수료(정률 · 정액)에만 쓴다. H-포인트 소개수수료는 해당 없음 */
  // 잔금 · 정보공유 · H-포인트 단가유형은 돈으로 보내는 소개수수료가 없다(getReferralFeeAmount 와 같은 기준) — 그 오더들은 예전 '지급방법' 줄 그대로
  const referralIsMoney = !!order?.referralFee && order.referralFee.type !== "none" && order.referralFee.type !== "hpoint"
    && !["balance", "info", "hpoint"].includes(order.b2bPriceType);
  const referralReceive = referralReceiveOf(order);
  const referralPgOnly = referralReceive === "pg";
  const referralOverPgMax = referralFeeInfo.amount > PG_MAX_AMOUNT; // 결제 링크 한 건 상한(300만원)
  // 카드 결제 버튼 — 아이폰 앱에는 결제 화면을 두지 않는다(형 지시 2026-10-01)
  const referralCanCard = referralAllowsPg(order) && !isIosApp() && !referralOverPgMax && referralFeeInfo.amount > 0;
  // 계좌이체 묶음 — 카드로만 받는 오더라도 카드 결제를 못 하는 경우(아이폰 앱 · 상한 초과)에는 대신 보여 준다
  const referralShowTransfer = referralAllowsTransfer(order) || !referralCanCard;
  useEffect(() => {
    if (!order?.createdBy || !referralOpen) return;
    getUserAccount(order.createdBy).then(setPayAccount).catch(() => setPayAccount(null));
  }, [order?.createdBy, referralOpen]);
  const refreshOrder = async () => { const u = await getOrder(order.id); if (u) setFetchedOrder(u); };

  /* ── 보험 적용 (대표 8/20 · 형 확정 9/13): 월 보험 가입자는 자동, 아니면 월 보험 가입 또는 보험 없이 진행.
     건당 보험은 걷어냈다 — 가입은 업종 그룹별 월 정기결제만 (대표 10/26 확정 · 리뷰 10/30 "월보험 변경 합니다") ── */
  const insuranceState = order ? getOrderInsuranceState(order) : "pending";
  const insuranceNeeded = order ? needsInsuranceDecision(order) : false;
  const insuranceRequired = order ? isInsuranceRequired(order) : false;
  const [insChecked, setInsChecked] = useState(false); // 월 보험 가입 여부 확인 끝남
  const [insGroup, setInsGroup] = useState(""); // 적용된 월 보험의 업종 그룹 (A~D)
  const [insBusy, setInsBusy] = useState(false);
  useEffect(() => {
    if (!order?.id || !isMatchedPro || !insuranceNeeded) return;
    let alive = true;
    (async () => {
      try {
        const applied = await autoApplyPolicy(order, myUid);
        if (applied) { if (alive) await refreshOrder(); return; }
        if (alive) setInsChecked(true);
      } catch (e) { console.warn("[insurance]", e); }
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order?.id, isMatchedPro, insuranceNeeded, order?.onsiteQuotedPrice, order?.b2bPriceAmount]);
  // 적용 기록에 그룹이 없던 예전 오더 — 증권에서 그룹을 읽어 온다
  useEffect(() => {
    const ins = order?.insurance;
    if (!ins?.applied) { setInsGroup(""); return; }
    if (ins.group) { setInsGroup(ins.group); return; }
    if (!ins.policyId) return;
    let alive = true;
    getDoc(doc(db, "insurance_policies", ins.policyId)).then((d) => { if (alive && d.exists()) setInsGroup(d.data().group || ""); }).catch(() => {});
    return () => { alive = false; };
  }, [order?.insurance?.applied, order?.insurance?.group, order?.insurance?.policyId]);
  const insuranceAppliedText = (() => {
    const ins = order?.insurance || {};
    const label = ins.type === "monthly" ? "월 보험" : (INSURANCE_TYPE_LABEL[ins.type] || "가입");
    return `보험 적용 · ${label}${insGroup ? ` · ${insGroup}그룹` : ""}`;
  })();

  // 보험은 선택 옵션 — 배정 뒤 홈프로가 원하면 가입 (대표 9/14 카톡). 수락 게이트 없음
  const handleInsuranceSkip = async () => {
    if (insBusy) return;
    if (!window.confirm("보험 없이 진행하시겠습니까?\n현장 사고가 나도 보험 보장을 받을 수 없습니다.")) return;
    setInsBusy(true);
    try { await skipOrderInsurance(order.id); showToast("보험 없이 진행으로 표시했습니다"); await refreshOrder(); }
    catch (e) { showToast(e.message || "처리에 실패했습니다"); }
    finally { setInsBusy(false); }
  };
  const handleInsuranceReset = async () => {
    if (insBusy) return;
    setInsBusy(true);
    try { await resetOrderInsurance(order.id); await refreshOrder(); }
    catch (e) { showToast(e.message || "처리에 실패했습니다"); }
    finally { setInsBusy(false); }
  };
  // 단가유형 [?] — 접수폼과 같은 문구, 그 카테고리에 있는 유형만 (대표 리뷰 11/22)
  const openPriceTypeHelp = () => setHelpPopup({
    title: "단가유형 안내",
    items: COMMON_B2B_FIELDS.priceType.options
      .filter((o) => !o.onlyCategories || o.onlyCategories.includes(order?.categoryId))
      .map((o) => ({ name: o.label, desc: o.desc })),
  });
  // 주소 복사 — 내비 앱에 붙여 넣게 (대표 리뷰 11/21). 앱(웹뷰)에서 clipboard 가 막히면 textarea 로 한 번 더 시도
  const handleCopyAddress = async () => {
    const text = String(order?.location || "").trim();
    if (!text) return;
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; }
    catch (e) {
      try {
        const ta = document.createElement("textarea");
        ta.value = text; ta.setAttribute("readonly", ""); ta.style.position = "fixed"; ta.style.top = "-1000px";
        document.body.appendChild(ta); ta.select(); ta.setSelectionRange(0, text.length);
        try { ok = document.execCommand("copy"); } finally { document.body.removeChild(ta); }
      } catch (e2) { ok = false; }
    }
    if (ok) showToast("주소를 복사했습니다");
    else window.prompt("주소를 복사하세요", text);
  };
  const handleCopyAccount = async () => {
    if (!payAccount) return;
    const text = `${payAccount.bank} ${payAccount.number} ${payAccount.holder}`;
    try { await navigator.clipboard.writeText(text); showToast("계좌번호를 복사했습니다"); }
    catch { window.prompt("계좌번호를 복사하세요", text); }
  };
  const handleTossSend = () => {
    if (!payAccount) { showToast("접수자 정산계좌가 없습니다"); return; }
    openExternal(buildTossSendUrl({ bank: payAccount.bank, number: payAccount.number, amount: referralFeeInfo.amount }));
  };
  const handleReferralSent = async (file) => {
    if (payBusy) return;
    setPayBusy(true);
    try {
      await markReferralSent(order, { byUid: myUid, byName: myName, receiptFile: file || null });
      showToast("입금 완료로 표시했습니다. 접수자 확인을 기다려 주세요");
      await refreshOrder();
    } catch (e) { showToast(e.message || "처리에 실패했습니다"); }
    finally { setPayBusy(false); }
  };
  const handleReferralConfirm = async () => {
    if (payBusy) return;
    if (!window.confirm("소개수수료 입금을 확인하셨습니까?")) return;
    setPayBusy(true);
    try { await confirmReferralReceived(order, { byUid: myUid }); showToast("입금 확인 완료"); await refreshOrder(); }
    catch (e) { showToast(e.message || "처리에 실패했습니다"); }
    finally { setPayBusy(false); }
  };
  /* ── 소개수수료 카드 결제 (대표 리뷰 11/27 '소개수수료 수령 수단') ──
     접수자가 'PG안전결제 받기' 또는 '상관없음'으로 접수한 오더에서 수락자가 카드로 낸다.
     결제 요청을 만들고 결제 화면(/pg/:id)으로 보낸다. 결제가 승인되면 서버(payLinkConfirm)가 이 오더의 referralPay 를 confirmed 로 바꾼다.
     시공대금 결제 링크는 걷어냈다 (대표 리뷰 11/27 "시공대금 PG기능 삭제") */
  const handleReferralCardPay = async () => {
    if (payBusy) return;
    setPayBusy(true);
    try {
      // 정산받을 계좌 — 아직 못 읽었으면 지금 읽는다. 없어도 결제는 된다(정산할 때 접수자 계좌를 다시 확인)
      const account = payAccount === undefined ? await getUserAccount(order.createdBy).catch(() => null) : payAccount;
      const id = await createReferralPayRequest(order, {
        payerUid: myUid,
        payerName: userData?.companyName || myName,
        amount: referralFeeInfo.amount,
        receiverAccount: account || null,
      });
      navigate(`/pg/${id}`);
    } catch (e) {
      showToast(e.message || "결제 화면을 열지 못했습니다");
      // 그 사이 결제가 끝났거나 입금 확인이 된 경우 — 화면을 최신으로
      try { await refreshOrder(); } catch (_) {}
    } finally { setPayBusy(false); }
  };
  // 결제 화면을 다녀오면(뒤로가기 포함) 목록에서 넘겨받은 옛 오더 정보가 남아 있다 — 소개수수료가 열려 있는 오더는 한 번 새로 읽는다
  useEffect(() => {
    if (!state?.order?.id || fetchedOrder) return;
    if (!(isOwner || isMatchedPro) || !referralOpen || order?.referralPay?.status === "confirmed") return;
    let alive = true;
    getOrder(state.order.id).then((u) => { if (alive && u) setFetchedOrder(u); }).catch(() => {});
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state?.order?.id, isOwner, isMatchedPro, referralOpen]);

  /* ── 차수(등급) 게이트 — 대표 지시 7/29 ──
     1차수: 오더 접수 즉시 수락 / 2차수: 오더 등록 후 300초(5분) 경과해야 수락 가능.
     지원하기(다중비교)는 게이트 대상 아님. 접수자 본인 화면에도 영향 없음. */
  const [nowMs, setNowMs] = useState(() => Date.now());
  const myTier = getAccessTier(userData);
  const myDelaySec = getTierDelaySec(userData); // 0차수 0초 · 1차수 3분 · 2차수 7분 (대표 9/14)
  const acceptRemainSec = myDelaySec > 0 && !isOwner ? getAcceptRemainSec(order, nowMs, myDelaySec) : 0;
  const acceptLocked = acceptRemainSec > 0;
  const acceptDelayMin = Math.round(myDelaySec / 60);
  const tierGateText = `${tierFullLabel(myTier)}은 오더 등록 ${acceptDelayMin}분 후부터 수락할 수 있습니다`;

  // 남은 시간 1초 카운트다운 (0 되면 인터벌 스스로 정리 → 버튼 정상 복귀)
  useEffect(() => {
    // 1차수(3분)도 돌아야 한다 — tier2 만 돌려서 1차수는 시간이 멈춰 있었다 (10/25 전면 점검)
    if (myDelaySec <= 0 || isOwner || !order) return;
    if (getAcceptRemainSec(order, Date.now(), myDelaySec) <= 0) return;
    const timer = setInterval(() => {
      const n = Date.now();
      setNowMs(n);
      if (getAcceptRemainSec(order, n, myDelaySec) <= 0) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [myDelaySec, isOwner, order?.id, order?.createdAt]);

  /* ── 30초 독점 수락권 (대표 리뷰 10/31) ──
     상세에 먼저 들어온 홈프로가 30초 동안 혼자 수락할 수 있다. 시간이 다 되면 자동으로 닫히고 다음 사람 차례.
     비교선정은 동시에 3명까지 상세를 연다. 접수자 · 끝난/배정된 오더 · 지정되지 않은 홈프로는 잡지 않는다.
     차수 게이트(acceptLocked)가 걸려 있으면 게이트가 먼저, 풀린 뒤 잡는다. */
  const digitsOf = (s) => String(s || "").replace(/[^0-9]/g, "").replace(/^82/, "0");
  const isDesignatedPro = !!order?.directPhone && digitsOf(order.directPhone) === digitsOf(userData?.phoneE164 || userData?.phone);
  const lockOpenOrder = !!order && !order.matchedProUid && ["접수", "요청"].includes(order.orderStatus || "접수");
  const lockMode = (() => {
    if (!order || !myUid || isOwner || !lockOpenOrder || isApplicant) return null;
    // 수락 자격이 없는 사람(프리랜서 · 외벽 미등록)은 30초 독점권을 잡지 않는다 — 남의 차례를 막지 않게 (대표 리뷰 11/12)
    if (acceptBlockReason(order, userData, proDocs)) return null;
    if (matchType === "compare") return "compare";
    if (matchType === "direct" && !isDesignatedPro) return null;
    return "single";
  })();
  const lockActive = !!lockMode && !(lockMode === "single" && acceptLocked);
  const [lockSnap, setLockSnap] = useState(null); // { viewLock, viewLocks, open }
  const [lockNow, setLockNow] = useState(() => Date.now());
  const [compareIn, setCompareIn] = useState(false); // 비교선정 — 한 번 자리를 잡으면 상세를 닫을 때까지 유지
  const lockHeldRef = React.useRef(null);   // { orderId, uid, compare } — 내가 잡은 잠금 (정리용)
  const lockTryRef = React.useRef({ busy: false, at: 0 });
  const lockExpiredRef = React.useRef(false);
  const acceptingRef = React.useRef(false);

  const lockRelease = useCallback(() => {
    const h = lockHeldRef.current;
    if (!h) return Promise.resolve();
    lockHeldRef.current = null;
    return releaseLock(h.orderId, h.uid, { compare: h.compare });
  }, []);

  // 잠금 구독 + 1초 시계
  useEffect(() => {
    if (!lockActive || !order?.id) { setLockSnap(null); return; }
    const unsub = subscribeLock(order.id, setLockSnap);
    const t = setInterval(() => setLockNow(Date.now()), 1000);
    return () => { unsub(); clearInterval(t); };
  }, [lockActive, order?.id]);

  // 화면을 떠나면(뒤로가기 · 다른 화면 · 창 닫기) 내 잠금을 푼다
  useEffect(() => {
    const onHide = () => { lockRelease(); };
    window.addEventListener("pagehide", onHide);
    return () => { window.removeEventListener("pagehide", onHide); lockRelease(); };
  }, [order?.id, lockRelease]);
  // 잠금 대상이 아니게 되면(배정됨 · 취소 등) 바로 푼다
  useEffect(() => { if (!lockActive) lockRelease(); }, [lockActive, lockRelease]);

  const singleLock = lockSnap?.viewLock || null;
  const lockMine = lockMode === "single" && !!singleLock && singleLock.uid === myUid && isLockValid(singleLock, lockNow);
  const lockOther = lockMode === "single" && !!singleLock && singleLock.uid !== myUid && isLockValid(singleLock, lockNow);
  const lockRemain = singleLock ? lockRemainSec(singleLock, lockNow) : 0;
  const compareValid = lockMode === "compare" ? validCompareLocks(lockSnap?.viewLocks, lockNow) : {};
  const compareCount = Object.keys(compareValid).length;
  const compareFull = lockMode === "compare" && !compareIn && !compareValid[myUid] && compareCount >= COMPARE_MAX;

  const tryAcquire = useCallback(async () => {
    const st = lockTryRef.current;
    if (st.busy || Date.now() - st.at < 1500 || !order?.id || !myUid) return null;
    st.busy = true; st.at = Date.now();
    const compare = lockMode === "compare";
    try {
      const r = await acquireLock(order.id, myUid, userData?.companyName || myName, { compare });
      if (r?.ok) {
        lockHeldRef.current = { orderId: order.id, uid: myUid, compare };
        if (compare) setCompareIn(true);
      }
      return r;
    } catch (e) { console.warn("[viewLock]", e); return null; }
    finally { st.busy = false; }
  }, [order?.id, myUid, lockMode, userData?.companyName, myName]);

  // 비어 있거나 만료됐으면 잡는다 — 남이 풀거나 30초가 지나는 순간 내 차례가 온다
  useEffect(() => {
    if (!lockActive || !lockSnap || !lockSnap.open) return;
    if (lockMode === "single" && !lockMine && !lockOther) tryAcquire();
    if (lockMode === "compare" && !compareIn && !compareValid[myUid] && compareCount < COMPARE_MAX) tryAcquire();
    // eslint-disable-next-line react-hooks/exhaustive-deps
    // lockNow 도 넣는다 — 만료 직후 첫 시도가 간발로 지면(상대 해제 전) 다음 초에 다시 잡도록
  }, [lockActive, lockSnap, lockMine, lockOther, compareIn, compareCount, lockMode, lockNow]);

  // 내 30초가 끝나면 자동으로 닫는다
  useEffect(() => {
    if (lockMode !== "single" || !lockHeldRef.current || acceptingRef.current || lockExpiredRef.current) return;
    if (singleLock && singleLock.uid === myUid && lockRemain <= 0) {
      lockExpiredRef.current = true;
      lockRelease();
      showToast("확인 시간이 지나 목록으로 돌아갑니다");
      setTimeout(() => { if (window.history.length > 1) navigate(-1); else navigate("/MobileMain"); }, 1200);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lockMode, singleLock, lockRemain, myUid]);

  useEffect(() => {
    if (!myUid) return;
    getMyProDocs(myUid).then(setProDocs).catch(() => setProDocs([]));
  }, [myUid]);

  // 견적 목록 로드 (프로 등급 포함)
  const loadQuotes = useCallback(async () => {
    if (!order?.id) return;
    try {
      const raw = await getQuotes(order.id);
      const enriched = await Promise.all(raw.map(async (q) => {
        try {
          const profile = await getUserProfileByUid(q.proUid);
          return { ...q, proGrade: profile?.grade || "rookie" };
        } catch { return { ...q, proGrade: "rookie" }; }
      }));
      setQuotes(enriched);
    } catch {}
  }, [order?.id]);

  useEffect(() => { loadQuotes(); }, [loadQuotes]);

  // 오더 활동 이력 로드
  const loadLogs = useCallback(() => {
    if (!order?.id) return;
    getOrderLogs(order.id).then(setOrderLogs).catch(() => {});
  }, [order?.id]);
  useEffect(() => { loadLogs(); }, [loadLogs]);

  // 거부 체크
  useEffect(() => {
    if (!myUid || !order?.createdBy || !isBlockedEither) return;
    isBlockedEither(myUid, order.createdBy).then(setIsBlocked).catch(() => {});
  }, [myUid, order?.createdBy]);

  // 다중비교 지원자 목록 (접수자 전용)
  useEffect(() => {
    if (!isOwner || matchType !== "compare" || !order?.id || !getApplicants) return;
    getApplicants(order.id).then(setApplicants).catch(() => setApplicants([]));
  }, [isOwner, matchType, order?.id]);

  // 배정된 홈프로 프로필 로드 (접수자 시점 — 누가 배정됐는지 확인)
  useEffect(() => {
    if (!isOwner || !order?.matchedProUid) { setMatchedProInfo(null); return; }
    getUserProfileByUid(order.matchedProUid)
      .then((p) => setMatchedProInfo(p))
      .catch(() => setMatchedProInfo(null));
  }, [isOwner, order?.matchedProUid]);

  // 호출 유형별 핸들러
  // 나의오더현황으로 이동 — 상세에서 상태를 바꾼 뒤(수락 · 지원 · 취소)에는 메인 첫 탭이 아니라 여기로 돌아간다 (대표 리뷰 11/27).
  // 휴대폰은 메인이 탭을 sessionStorage 에서 되살리고, PC 는 왼쪽 메뉴와 같은 주소(?tab=my_orders)를 쓴다.
  // 상세 기록은 덮어쓴다(replace) — 뒤로 눌렀을 때 바뀌기 전 내용이 담긴 상세로 돌아가지 않게.
  const goMyOrders = () => {
    try { sessionStorage.setItem("homepro.main.activeTab", "my_orders"); } catch (e) {}
    navigate(pcWide ? "/MobileMain?tab=my_orders" : "/MobileMain", { replace: true });
  };

  // 채팅 시작 — 오더 기준 방 생성/재사용 후 진입 (당근식: 오더별 대화방)
  const handleStartChat = async (otherUid, otherName, otherPhoto) => {
    if (!otherUid) { showToast("상대 정보를 찾을 수 없습니다"); return; }
    try {
      const myPhoto = userData?.profileImage || userData?.photoURL || "";
      const roomId = await createChatRoom(
        myUid, myName, myPhoto,
        otherUid, otherName || "상대", otherPhoto || "",
        { orderId: order.id }
      );
      navigate(`/chat/${roomId}`);
    } catch (e) {
      showToast("채팅방을 열지 못했습니다");
    }
  };
  // 리뷰 작성 — 리뷰 저장은 채팅방(roomId) 기준이라 배정 홈프로와의 방을 열고 시트를 띄운다
  const handleWriteReview = async () => {
    const proUid = order?.matchedProUid;
    if (!proUid) { showToast("배정된 홈프로가 없습니다"); return; }
    try {
      const myPhoto = userData?.profileImage || userData?.photoURL || "";
      const roomId = await createChatRoom(
        myUid, myName, myPhoto,
        proUid, matchedProInfo?.companyName || matchedProInfo?.name || "홈프로", matchedProInfo?.profileImage || "",
        { orderId: order.id }
      );
      navigate(`/chat/${roomId}`, { state: { openReview: true } });
    } catch (e) {
      showToast("리뷰 화면을 열지 못했습니다");
    }
  };

  const handlePhoneCall = (phone) => {
    if (!phone) { showToast("등록된 전화번호가 없습니다"); return; }
    window.location.href = `tel:${phone}`;
  };

  const handleAcceptOrder = async () => {
    if (isBlocked) { showToast("거부된 오더입니다"); return; }
    if (order.adminHidden === true) { showToast(ADMIN_HIDDEN_TEXT); return; }
    // 프리랜서는 구인 오더만 · 외벽.고소청소는 그 서비스를 등록한 홈프로만 (대표 리뷰 11/12 8 · 9번)
    { const why = acceptBlockReason(order, userData, proDocs); if (why) { showToast(why); return; } }
    // 블랙리스트 확정 사용자 — 관리자가 차단한 계정은 오더 수락 불가 (형 지시 7/31)
    if (userData?.orderBlocked) { showToast("관리자에 의해 오더 수락 권한이 차단된 계정입니다"); return; }
    // 차수 게이트 방어 (버튼 우회 대비) — 2차수는 오더 등록 후 5분 경과 전 수락 불가
    if (myDelaySec > 0) {
      const remain = getAcceptRemainSec(order, Date.now(), myDelaySec);
      if (remain > 0) {
        showToast(`${tierGateText} (${formatAcceptRemain(remain)} 남음)`);
        return;
      }
    }
    if (order.orderStatus === "대기") { showToast("접수자가 보류 중인 오더입니다. 다시 접수되면 수락할 수 있어요"); return; }
    // 30초 독점 수락권 — 남이 확인 중이면 막고, 아직 못 잡았으면 지금 잡아 본다 (대표 리뷰 10/31)
    if (lockMode === "single" && !lockMine) {
      const r = await tryAcquire();
      if (!r?.ok) { showToast(r?.closed ? "수락할 수 없는 오더입니다" : "다른 홈프로가 확인 중입니다. 잠시 뒤 차례가 넘어옵니다"); return; }
    }
    acceptingRef.current = true; // 확인 창을 띄운 사이 30초가 끝나도 자동으로 닫지 않는다 (수락 트랜잭션이 최종 판정)
    if (!window.confirm("해당 오더를 수락 하시겠습니까?")) { acceptingRef.current = false; return; } // 팝업 확인
    try {
      if (!acceptOrder) throw new Error("acceptOrder 함수 없음");
      await acceptOrder(order.id, myUid);
      await lockRelease().catch(() => {});
      await addOrderLog(order.id, { type: "accept", message: "홈프로가 수락 → 배정", byUid: myUid, byName: myName, byRole: "홈프로" });
      goMyOrders(); // 수락 → 자동으로 나의오더현황 이동
    } catch (e) {
      await lockRelease().catch(() => {});
      if (e.message?.includes("배정")) showToast("배정된 오더입니다");
      else showToast(e.message || "수락에 실패했습니다");
    } finally { acceptingRef.current = false; }
  };

  const handleApplyOrder = async () => {
    if (isBlocked) { showToast("거부된 오더입니다"); return; }
    if (order.adminHidden === true) { showToast(ADMIN_HIDDEN_TEXT); return; }
    { const why = acceptBlockReason(order, userData, proDocs); if (why) { showToast(why); return; } }
    // 블랙리스트 확정 사용자 — 관리자가 차단한 계정은 오더 지원 불가 (형 지시 7/31)
    if (userData?.orderBlocked) { showToast("관리자에 의해 오더 수락 권한이 차단된 계정입니다"); return; }
    // 비교선정 — 3명이 상세를 보고 있으면 지원도 잠시 막는다 (대표 리뷰 10/31)
    if (compareFull) { showToast("3명이 확인 중입니다 — 잠시 뒤 다시 열어 주세요"); return; }
    if (!window.confirm("해당 오더에 지원 하시겠습니까?")) return; // 팝업 확인
    try {
      if (!applyToOrder) throw new Error("applyToOrder 함수 없음");
      const proName = userData?.nickname || userData?.name || "전문가";
      const proProfile = userData?.profileImage || userData?.photoURL || "";
      await applyToOrder(order.id, myUid, { proName, proProfile });
      await lockRelease().catch(() => {});
      await addOrderLog(order.id, { type: "apply", message: "홈프로 지원", byUid: myUid, byName: myName, byRole: "홈프로" });
      goMyOrders(); // 지원 → 자동으로 나의오더현황 이동
    } catch (e) {
      if (e.message?.includes("이미")) showToast("이미 지원한 오더입니다");
      else showToast(e.message || "지원에 실패했습니다");
    }
  };

  const handleRejectDirect = async () => {
    try {
      if (!setOrderWaiting) throw new Error("setOrderWaiting 함수 없음");
      await setOrderWaiting(order.id);
      showToast("거절되었습니다");
      // 거절한 오더는 내 오더가 아니라 나의오더현황에 없다 — 보던 목록으로 한 칸 뒤로
      if (window.history.length > 1) navigate(-1); else navigate("/MobileMain", { replace: true });
    } catch (e) {
      showToast(e.message || "거절에 실패했습니다");
    }
  };

  // 접수자 핸들러
  const handleOwnerWaiting = async () => {
    // 확인은 화면의 확인 창(showWaitModal)에서 받는다 — 배정 전에도 한 번 더 확인 (대표 리뷰 11/12 3번 · 11/21)
    setShowWaitModal(false);
    try {
      if (!setOrderWaiting) throw new Error("setOrderWaiting 함수 없음");
      const hadPro = !!order.matchedProUid;
      await setOrderWaiting(order.id, { actorUid: myUid });
      await addOrderLog(order.id, { type: "status", message: hadPro ? "대기 전환 (배정 취소 · 홈프로에게 알림)" : "대기 전환", byUid: myUid, byName: myName, byRole: "접수자" });
      showToast(hadPro ? "대기로 돌리고 홈프로에게 알렸습니다" : "대기 상태로 변경되었습니다");
      const updated = await getOrder(order.id);
      if (updated) setFetchedOrder(updated);
    } catch (e) {
      showToast(e.message || "상태 변경에 실패했습니다");
    }
  };

  const handleOwnerReregister = async () => {
    try {
      await updateOrderStatus(order.id, ORDER_STATUS.REGISTERED);
      await addOrderLog(order.id, { type: "status", message: "재접수", byUid: myUid, byName: myName, byRole: "접수자" });
      showToast("재접수되었습니다");
      const updated = await getOrder(order.id);
      if (updated) setFetchedOrder(updated);
    } catch (e) {
      showToast(e.message || "재접수에 실패했습니다");
    }
  };

  const handleOwnerCancel = async () => {
    if (!cancelReason) { showToast("취소 사유를 선택해주세요"); return; }
    try {
      // 상태 + 취소사유를 한 번에 (기존엔 잘못된 'orders' 컬렉션에 써서 누락되던 버그 수정)
      await updateOrderStatus(order.id, ORDER_STATUS.CANCELLED, { cancelReason, cancelledBy: myUid }); // 취소자를 넘겨 상대에게만 알림 (대표 리뷰 10/30)
      await addOrderLog(order.id, { type: "cancel", message: `접수자가 취소 (사유: ${cancelReason})`, byUid: myUid, byName: myName, byRole: "접수자" });
      setShowCancelModal(false);
      showToast("오더가 취소되었습니다");
      goMyOrders(); // 취소 → 나의오더현황 (예전엔 한 칸 뒤로 — 들어온 길에 따라 메인 첫 탭이 열렸다. 대표 리뷰 11/27)
    } catch (e) {
      showToast(e.message || "취소에 실패했습니다");
    }
  };

  // ── 정보공유 계약 취소 및 미계약 신고 (대표 10/26) ──
  // 한쪽이 사유와 함께 신고 → 상대에게 알림 · 채팅 → 상대가 동의하거나 48시간 안에 이의가 없으면 '미계약'으로 확정.
  // 확정은 오더 취소(cancelReason "미계약")로 처리해 보관된 H-포인트가 있으면 전액 돌려준다 (updateOrderStatus → refundHpointEscrow)
  const NC_WAIT_MS = 48 * 3600 * 1000;
  const ncOtherUid = order ? (isOwner ? order.matchedProUid : order.createdBy) : "";
  const ncNotify = async (targetUid, title, body, chatText) => {
    try {
      if (targetUid) await addDoc(collection(db, "notifications"), { targetUids: [targetUid], title, body, type: "order", data: { orderId: order.id }, read: false, sent: false, createdAt: serverTimestamp() });
    } catch (_) {}
    try {
      const { query: q, where: w, getDocs: gd } = await import("firebase/firestore");
      const { sendSystemMessage } = await import("../../service/ChatService");
      const rooms = await gd(q(collection(db, "chatRooms"), w("participants", "array-contains", myUid)));
      for (const r of rooms.docs) {
        if (r.data().orderId === order.id && (r.data().participants || []).includes(targetUid)) {
          try { await sendSystemMessage(r.id, { text: chatText, type: "system" }); } catch (_) {}
        }
      }
    } catch (_) {}
  };
  const reloadOrder = async () => { const u = await getOrder(order.id); if (u) setFetchedOrder(u); getOrderLogs(order.id).then(setOrderLogs).catch(() => {}); };
  const handleReportNoContract = async () => {
    const reason = ncReason === "기타" ? ncDetail.trim() : ncReason;
    if (!reason) { showToast("사유를 선택하거나 입력해주세요"); return; }
    const role = isOwner ? "접수자" : "홈프로";
    try {
      await updateDoc(doc(db, "homepro_orders", order.id), { noContract: { status: "pending", byUid: myUid, byName: myName, byRole: role, reason, atMs: Date.now() }, updatedAt: serverTimestamp() });
      await addOrderLog(order.id, { type: "cancel", message: `계약 취소 및 미계약 신고 (사유: ${reason})`, byUid: myUid, byName: myName, byRole: role });
      await ncNotify(ncOtherUid, "미계약 신고", `${myName}님이 미계약을 신고했습니다. 사유: ${reason}`,
        `${role}가 계약 취소 및 미계약을 신고했습니다.\n사유: ${reason}\n동의하거나 48시간 안에 이의가 없으면 미계약으로 확정됩니다.`);
      setShowNoContract(false); setNcReason(""); setNcDetail("");
      showToast("미계약 신고를 보냈습니다");
      reloadOrder();
    } catch (e) { showToast(e.message || "신고에 실패했습니다"); }
  };
  const confirmNoContract = async (auto = false) => {
    const nc = order.noContract || {};
    try {
      await updateOrderStatus(order.id, ORDER_STATUS.CANCELLED, { cancelReason: "미계약", noContract: { ...nc, status: "confirmed", confirmedBy: auto ? "auto" : myUid, confirmedAtMs: Date.now() } });
      await addOrderLog(order.id, { type: "status", message: auto ? "미계약 확정 (48시간 이의 없음) · 소개비 지급 의무 소멸" : "미계약 확정 (양측 합의) · 소개비 지급 의무 소멸", byUid: myUid, byName: myName, byRole: isOwner ? "접수자" : "홈프로" });
      if (!auto) await ncNotify(nc.byUid, "미계약 확정", "상대방이 동의해 미계약으로 확정되었습니다.", "미계약으로 확정되었습니다. 소개비 지급 의무는 소멸되었습니다.");
      showToast("미계약으로 확정되었습니다");
      reloadOrder();
    } catch (e) { showToast(e.message || "처리에 실패했습니다"); }
  };
  // 48시간 이의 없음 → 둘 중 누가 화면을 열든 그때 확정한다 (서버 일정 작업 없이)
  useEffect(() => {
    const nc = order?.noContract;
    if (!nc || nc.status !== "pending" || !(isOwner || isMatchedPro)) return;
    if (Date.now() - (nc.atMs || 0) >= NC_WAIT_MS) confirmNoContract(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order?.noContract?.status, order?.noContract?.atMs]);
  const objectNoContract = async () => {
    const nc = order.noContract || {};
    try {
      await updateDoc(doc(db, "homepro_orders", order.id), { noContract: { ...nc, status: "disputed", disputedBy: myUid, disputedAtMs: Date.now() }, updatedAt: serverTimestamp() });
      await addOrderLog(order.id, { type: "status", message: "미계약 신고에 이의 제기", byUid: myUid, byName: myName, byRole: isOwner ? "접수자" : "홈프로" });
      await ncNotify(nc.byUid, "미계약 이의", "상대방이 미계약 신고에 이의를 제기했습니다.", "상대방이 미계약 신고에 이의를 제기했습니다. 채팅으로 조율해 주세요.");
      showToast("이의를 보냈습니다");
      reloadOrder();
    } catch (e) { showToast(e.message || "처리에 실패했습니다"); }
  };

  // 오더이력 — 접수자 · 배정 홈프로는 전체, 그 밖의 지원 홈프로는 내 기록만 (대표 10/26 "다른 홈프로의 이력·견적 금액은 표시하지 않음").
  // 다른 홈프로가 선정됐으면 '미선정 마감' 한 줄로 끝맺는다
  const visibleLogs = (() => {
    if (!order || isOwner || isMatchedPro) return orderLogs;
    const mine = orderLogs.filter((l) => l.byUid === myUid);
    if (!order.matchedProUid) return mine;
    return [{ id: "_unselected", type: "cancel", message: "미선정 · 다른 홈프로가 선정되어 마감되었습니다", byName: "선정 마감", byRole: "", createdAt: order.assignedAt || null }, ...mine];
  })();

  const handleSelectPro = async (proUid) => {
    if (order.matchedProUid) { showToast("이미 1팀이 선정된 오더입니다"); return; } // 중복선정 방지
    if (!window.confirm("이 홈프로를 선정 하시겠습니까?\n선정 후 자동으로 배정됩니다.")) return; // 팝업 확인
    try {
      if (!selectPro) throw new Error("selectPro 함수 없음");
      await selectPro(order.id, proUid); // 자동 배정(orderStatus="배정") + 나머지 지원자 rejected. 선정된 홈프로 푸시 · 채팅은 selectPro(OrderNotifyService)가 보낸다 (11/02)
      // 선정되지 않은 나머지 홈프로에게 마감 알림 (B-2)
      try {
        const others = applicants.filter((a) => a.proUid !== proUid).map((a) => a.proUid);
        if (others.length) {
          await addDoc(collection(db, "notifications"), {
            targetUids: others,
            title: "선정 마감",
            body: "아쉽지만 다른 홈프로가 선정되어 마감되었습니다.",
            type: "select_closed",
            data: { orderId: order.id },
            read: false,
            sent: false,
            createdAt: serverTimestamp(),
          });
        }
      } catch (e) {}
      // 대화방에도 남긴다 — 앱 푸시를 못 받는 사람(웹)도 채팅에서 바로 알게 (대표 10/26)
      try {
        const { query: q, where: w, getDocs: gd } = await import("firebase/firestore");
        const { sendSystemMessage } = await import("../../service/ChatService");
        const rooms = await gd(q(collection(db, "chatRooms"), w("participants", "array-contains", myUid)));
        for (const r of rooms.docs) {
          if (r.data().orderId !== order.id) continue;
          const parts = r.data().participants || [];
          if (parts.includes(proUid)) continue; // 선정된 홈프로 방은 selectPro 가 남긴다
          const text = "다른 홈프로가 선정되어 이 오더는 마감되었습니다.\n견적을 보내 주셔서 감사합니다.";
          try { await sendSystemMessage(r.id, { text, type: "system" }); } catch (_) {}
        }
      } catch (_) {}
      await addOrderLog(order.id, { type: "select", message: "선정완료", byUid: myUid, byName: myName, byRole: "접수자" });
      showToast("홈프로가 선정되었습니다");
      const updated = await getOrder(order.id);
      if (updated) setFetchedOrder(updated);
      if (getApplicants) getApplicants(order.id).then(setApplicants).catch(() => {});
    } catch (e) {
      showToast(e.message || "선정에 실패했습니다");
    }
  };

  const checkPermission = () => {
    if (isOwner) { showToast("본인이 등록한 오더입니다"); return false; }
    if (!proDocs || proDocs.length === 0) { showToast("비즈프로필에 등록된 사업자가 아닙니다"); return false; }
    const hasPending = proDocs.some((d) => d.status === "pending");
    const hasApproved = proDocs.some((d) => d.status === "approved");
    if (!hasApproved && hasPending) { showToast("전문분야 승인 대기 중입니다"); return false; }
    if (!hasApproved) { showToast("비즈프로필에 등록된 사업자가 아닙니다"); return false; }
    return true;
  };

  const handleCall = async () => {
    if (!checkPermission()) return;
    let phone = "";
    if (order.contactType === "customer" && order.customerPhone) {
      phone = order.customerPhone;
    } else {
      try {
        const profile = await getUserProfileByUid(order.createdBy);
        phone = profile?.phoneE164 || profile?.phone || "";
      } catch (e) {}
    }
    if (!phone) { showToast("연락처 정보가 없습니다"); return; }
    window.location.href = `tel:${phone}`;
  };

  const handleQuote = async () => {
    if (!checkPermission()) return;
    const already = await hasMyQuote(order.id, myUid);
    if (already) { showToast("이미 견적을 보낸 오더입니다"); return; }
    setQuotePrice("");
    setQuoteMsg("");
    setShowQuoteSheet(true);
  };

  const handleSendQuote = async () => {
    if (quoteSending) return;
    setQuoteSending(true);
    try {
      const proName = userData?.nickname || userData?.name || "전문가";
      const proPhoto = userData?.profileImage || userData?.photoURL || "";
      const approvedPro = proDocs?.find((d) => d.status === "approved");
      await sendQuote(order.id, {
        proUid: myUid,
        proName,
        proPhoto,
        proGrade: userData?.grade || "rookie",
        categoryId: approvedPro?.categoryId || "",
        price: Number(quotePrice) || 0,
        message: quoteMsg.trim(),
      });
      // 푸시 알림
      try {
        await addDoc(collection(db, "notifications"), {
          targetUids: [order.createdBy],
          title: "견적 도착",
          body: `${proName}님이 견적을 보냈습니다`,
          type: "quote",
          data: { orderId: order.id },
          read: false,
          sent: false,
          createdAt: serverTimestamp(),
        });
      } catch (e) {}
      // 채팅방 자동 생성 + 시스템 메시지
      try {
        const { createChatRoom, sendSystemMessage } = await import("../../service/ChatService");
        const roomId = await createChatRoom(
          myUid, proName, proPhoto,
          order.createdBy, order.writer || "고객", order.writerPhoto || "",
          { orderId: order.id, quoteId: "" }
        );
        const priceText = (Number(quotePrice) || 0).toLocaleString();
        await sendSystemMessage(roomId, {
          text: `견적을 보냈습니다.\n금액: ${priceText}원${quoteMsg.trim() ? `\n${quoteMsg.trim()}` : ""}`,
          type: "quote",
          quoteData: { price: Number(quotePrice) || 0, message: quoteMsg.trim(), proName, proUid: myUid },
        });
        setShowQuoteSheet(false);
        showToast("견적을 보냈습니다");
        navigate(`/chat/${roomId}`);
      } catch (chatErr) {
        console.warn("채팅방 생성 실패:", chatErr);
        setShowQuoteSheet(false);
        showToast("견적을 보냈습니다");
      }
      loadQuotes();
    } catch (e) {
      console.error("견적 전송 실패:", e);
      showToast("견적 전송에 실패했습니다");
    } finally {
      setQuoteSending(false);
    }
  };

  const handleAcceptQuote = async (quote) => {
    try {
      await acceptQuote(order.id, quote.id, quote.proUid);
      // 채팅방 quoteStatus 업데이트
      try {
        const { updateQuoteStatus } = await import("../../service/ChatService");
        // orderId로 채팅방 찾기
        const { getDocs, query, where, collection: col } = await import("firebase/firestore");
        const q = query(col(db, "chatRooms"), where("orderId", "==", order.id), where("participants", "array-contains", quote.proUid));
        const snap = await getDocs(q);
        if (!snap.empty) {
          await updateQuoteStatus(snap.docs[0].id, quote.id, "accepted", order.id);
        }
      } catch (e) { console.warn("채팅방 상태 업데이트 실패:", e); }
      // 프로에게 푸시
      try {
        await addDoc(collection(db, "notifications"), {
          targetUids: [quote.proUid],
          title: "견적 수락",
          body: "견적이 수락되었습니다! 대화를 시작하세요",
          type: "quote_accepted",
          data: { orderId: order.id },
          read: false,
          sent: false,
          createdAt: serverTimestamp(),
        });
      } catch (e) {}
      showToast("견적을 수락했습니다");
      loadQuotes();
    } catch (e) {
      showToast("수락에 실패했습니다");
    }
  };

  if (!order) {
    return (
      <SimpleBackLayout NAME="요청 상세" hideFooter>
        <EmptyWrap>
          <EmptyText>요청 정보를 불러올 수 없습니다.</EmptyText>
        </EmptyWrap>
      </SimpleBackLayout>
    );
  }

  const photos = order.photos || [];
  const badgeColor = STATUS_BADGE[order.orderStatus] || STATUS_BADGE["접수"];
  const timeLabel = formatOrderTime(order.createdAt);
  const headerName = category ? category.name : "요청 상세";
  // 예약날짜(구 희망날짜지정)는 문구 없이 날짜만 표기
  const isReserveDate = (v) => v === "예약날짜" || v === "희망날짜지정";
  const scheduleLabel = (() => {
    // 셀프보장등록 간단 등재는 공사 기간(시작~종료)으로 (대표 리뷰 11/02)
    if (order.workPeriod?.start) return `${order.workPeriod.start}${order.workPeriod.end ? ` ~ ${order.workPeriod.end}` : ""}`;
    if (isReserveDate(order.schedule)) return order.workDatePicker || "예약날짜";
    return SCHEDULE_OPTIONS.find((o) => o.key === order.schedule)?.label || order.schedule || "-";
  })();

  // PC 오른쪽 요약 패널용 글자 (기본 정보 '금액'·'작업 일정'과 같은 규칙)
  const pcPriceText = (() => {
    if (order.b2bPriceType) {
      const label = PRICE_TYPE_LABEL[order.b2bPriceType] || order.b2bPriceType;
      if (order.b2bPriceAmount) return `${label} ${Number(order.b2bPriceAmount).toLocaleString()}${order.b2bPriceType === "hpoint" ? "P" : "원"}`;
      return label;
    }
    return order.price || "-";
  })();
  const pcWorkText = (() => {
    const d = order.workDate ? (isReserveDate(order.workDate) ? (order.workDatePicker || "예약날짜") : order.workDate) : scheduleLabel;
    const t = order.workTime ? (typeof order.workTime === "object" ? `${order.workTime.start} ~ ${order.workTime.end}` : order.workTime) : "";
    return t ? `${d} · ${t}` : d;
  })();
  const pcStatusColor = ["취소", "거부"].includes(order.orderStatus) ? PC.danger : CLOSED_STATUSES.has(order.orderStatus) ? PC.ink : PC.primary;

  // 수락하기 버튼 — 30초 독점 수락권 상태를 글씨로 보여 준다 (대표 리뷰 10/31)
  const renderAcceptBtn = () => {
    if (order.orderStatus === "대기") return <PrimaryCTA onClick={handleAcceptOrder}>보류 중 (수락 불가)</PrimaryCTA>;
    if (lockOther) return <PrimaryCTA disabled $locked>다른 홈프로가 확인 중입니다 ({lockRemain}초)</PrimaryCTA>;
    if (lockMine) return <PrimaryCTA onClick={handleAcceptOrder}>수락하기 ({lockRemain}초)</PrimaryCTA>;
    return <PrimaryCTA onClick={handleAcceptOrder}>수락하기</PrimaryCTA>;
  };

  return (
    <SimpleBackLayout NAME={headerName} hideFooter>
      <PcCols>
      <Wrapper>
        {/* ── 제목 (최상단) ── */}
        <TitleSection>
          <OrderTitle>{order.title}</OrderTitle>
          <WriterRow>
            <IoPersonOutline size={14} color={THEME.muted} />
            <WriterText>{order.writer}</WriterText>
            <TimeLabel style={{ color: THEME.muted, marginLeft: "auto" }}>{timeLabel}</TimeLabel>
          </WriterRow>
          {/* 운영자가 숨긴 오더 — 뱃지 없이 글 한 줄 (대표 리뷰 11/22) */}
          {order.adminHidden === true && <AdminHiddenNote>{ADMIN_HIDDEN_TEXT}</AdminHiddenNote>}
        </TitleSection>

        {/* ── 업무 분류 ── */}
        {(order.subcategory || order.matchType || order.spaceType) && (
          <DetailSection>
            <SectionTitle>업무 분류</SectionTitle>
            <TagSection>
              {order.subcategory && order.subcategory.split(", ").map((s, i) => (
                <SubTag key={i}>{s.trim()}</SubTag>
              ))}
              {order.spaceType && <SpaceTag>{order.spaceType}</SpaceTag>}
              {order.matchType && <MatchTag>{MATCH_TYPE_LABEL[order.matchType] || order.matchType}</MatchTag>}
            </TagSection>
          </DetailSection>
        )}

        {/* ── 사진 ── */}
        {photos.length > 0 && (
          <DetailSection>
            <SectionTitle>첨부 사진</SectionTitle>
            <PhotoWrap>
              <HeroPhoto src={photos[photoIdx]} alt={`사진${photoIdx + 1}`} style={{ borderRadius: 10 }} />
              {photos.length > 1 && (
                <PhotoNavRow>
                  <NavBtnInline onClick={() => setPhotoIdx((p) => (p - 1 + photos.length) % photos.length)}>
                    <IoChevronBack size={18} color={THEME.muted} />
                  </NavBtnInline>
                  <PhotoCounterInline>{photoIdx + 1} / {photos.length}</PhotoCounterInline>
                  <NavBtnInline onClick={() => setPhotoIdx((p) => (p + 1) % photos.length)}>
                    <IoChevronForward size={18} color={THEME.muted} />
                  </NavBtnInline>
                </PhotoNavRow>
              )}
              {/* PC — 첨부 사진을 썸네일 줄로 (누르면 큰 사진이 바뀐다) */}
              {pcWide && photos.length > 1 && (
                <PcThumbs>
                  {photos.map((src, i) => (
                    <PcThumb key={i} src={src} alt={`사진${i + 1}`} $on={i === photoIdx} onClick={() => setPhotoIdx(i)} />
                  ))}
                </PcThumbs>
              )}
            </PhotoWrap>
          </DetailSection>
        )}

        {/* ── 기본 정보 ── */}
        <DetailSection>
          <SectionTitle>기본 정보</SectionTitle>
          <ConditionRow>
            <ConditionLabel>지역</ConditionLabel>
            <ConditionValue>
              {/* 주소 전체가 보이는 사람(접수자 · 배정 홈프로)에게만 [주소 복사] (대표 리뷰 11/21) */}
              {(isOwner || isMatchedPro)
                ? (order.location ? (
                    <AddrCopyWrap>
                      <span>{order.location}</span>
                      <AddrCopyBtn type="button" onClick={handleCopyAddress}><IoCopyOutline size={16} /> 주소 복사</AddrCopyBtn>
                    </AddrCopyWrap>
                  ) : "-")
                : (order.location ? order.location.split(" ").slice(0, 2).join(" ") : "-")}
            </ConditionValue>
          </ConditionRow>
          <ConditionRow>
            <ConditionLabel>일정</ConditionLabel>
            <ConditionValue>{scheduleLabel}</ConditionValue>
          </ConditionRow>
          <ConditionRow>
            <ConditionLabel>
              <WithHelp>
                금액
                {order.b2bPriceType && <HelpBtn type="button" aria-label="단가유형 안내" onClick={openPriceTypeHelp}>?</HelpBtn>}
              </WithHelp>
            </ConditionLabel>
            <ConditionValue>{(() => {
              if (order.b2bPriceType) {
                const label = PRICE_TYPE_LABEL[order.b2bPriceType] || order.b2bPriceType;
                if (order.b2bPriceAmount) return `${label} ${Number(order.b2bPriceAmount).toLocaleString()}${order.b2bPriceType === "hpoint" ? "P" : "원"}`;
                return label;
              }
              return order.price || "-";
            })()}</ConditionValue>
          </ConditionRow>
          {order.spaceType && (
            <ConditionRow>
              <ConditionLabel>공간 유형</ConditionLabel>
              <ConditionValue>{order.spaceType}</ConditionValue>
            </ConditionRow>
          )}
        </DetailSection>

        {/* ── 접수 상세 정보 ── 접수폼에서 고른 속성·입력값·수량 (검수 7/28: 입력만 받고
            아무 데도 표시하지 않아 홈프로가 견적에 필요한 정보를 못 보던 문제 수정) */}
        {(() => {
          const fc = ORDER_FORM_CONFIG[order.categoryId] || {};
          const rows = [];
          if (order.buildingType) rows.push(["건물유형", order.buildingType]);
          if (order.areaValue) rows.push(["면적", order.areaValue]);
          // 선택 속성 (오염유형·발생시점 등) — config 라벨로 표시
          if (order.attrs) {
            const labelOf = (key) => (fc.attrSections || []).find((s) => s.key === key)?.label || key;
            Object.entries(order.attrs).forEach(([k, v]) => rows.push([labelOf(k), Array.isArray(v) ? v.join(", ") : String(v)]));
          }
          // 직접 입력값 (주소·치수·차량정보 등)
          if (order.inputs) {
            Object.entries(order.inputs).forEach(([secKey, fields]) => {
              const sec = (fc.inputSections || []).find((s) => s.key === secKey);
              const fieldLabel = (fk) => sec?.fields?.find((f) => f.key === fk);
              Object.entries(fields).forEach(([fk, fv]) => {
                const f = fieldLabel(fk);
                // rowLabel · rowValue 가 있으면 그 이름 · 값으로 (구인의 도착 방식: "도착 방식 | 현장도착", "픽업위치 | 장소")
                rows.push([f?.rowLabel || `${sec?.label || secKey} ${f?.label || fk}`, f?.rowValue || `${fv}${f?.unit || ""}`]);
              });
            });
          }
          // 종목별 수량
          if (order.itemQty) {
            Object.entries(order.itemQty).forEach(([k, v]) => {
              const name = k.includes(":") ? k.split(":")[1] : k;
              rows.push([`${name} 수량`, `${v}${fc.qtyPerSelected?.unit || "개"}`]);
            });
          }
          if (order.options?.length) rows.push(["옵션", order.options.join(", ")]);
          if (order.customInput) rows.push(["기타 입력", order.customInput]);
          if (!rows.length) return null;
          return (
            <DetailSection>
              <SectionTitle>접수 상세 정보</SectionTitle>
              {rows.map(([label, value], i) => (
                <ConditionRow key={i}>
                  <ConditionLabel>{label}</ConditionLabel>
                  <ConditionValue>{value}</ConditionValue>
                </ConditionRow>
              ))}
            </DetailSection>
          );
        })()}

        {/* ── 작업 일정 ── */}
        {(order.workDate || order.workTime || order.workPeriod) && (
          <DetailSection>
            <SectionTitle>작업 일정</SectionTitle>
            {/* 셀프보장등록 간단 등재 — 공사 기간(시작~종료) · 발주처 (대표 리뷰 11/02) */}
            {order.workPeriod?.start && (
              <ConditionRow>
                <ConditionLabel>공사 기간</ConditionLabel>
                <ConditionValue>{order.workPeriod.start}{order.workPeriod.end ? ` ~ ${order.workPeriod.end}` : ""}</ConditionValue>
              </ConditionRow>
            )}
            {order.selfOrder && order.clientName && (
              <ConditionRow>
                <ConditionLabel>발주처 · 현장명</ConditionLabel>
                <ConditionValue>{order.clientName}</ConditionValue>
              </ConditionRow>
            )}
            {order.workDate && !order.workPeriod?.start && (
              <ConditionRow>
                <ConditionLabel>작업날짜</ConditionLabel>
                <ConditionValue>{isReserveDate(order.workDate) ? (order.workDatePicker || "예약날짜") : order.workDate}</ConditionValue>
              </ConditionRow>
            )}
            {order.workTime && (
              <ConditionRow>
                <ConditionLabel>작업시간</ConditionLabel>
                <ConditionValue>{typeof order.workTime === "object" ? `${order.workTime.start} ~ ${order.workTime.end}` : order.workTime}</ConditionValue>
              </ConditionRow>
            )}
          </DetailSection>
        )}

        {/* 셀프보장등록 오더 — 배정 홈프로가 본인이라 전화 · 채팅 칸 대신 한 줄 (대표 리뷰 11/02) */}
        {isOwner && order.selfOrder && (
          <DetailSection>
            <SectionTitle>배정 홈프로</SectionTitle>
            <ConditionRow>
              <ConditionLabel>셀프보장등록</ConditionLabel>
              <ConditionValue>본인 시공 (내가 직접 수주한 일)</ConditionValue>
            </ConditionRow>
          </DetailSection>
        )}
        {/* ── 배정 홈프로 (접수자 시점) — 누가 배정됐는지 + 프로필 ── */}
        {isOwner && order.matchedProUid && !order.selfOrder && (
          <DetailSection>
            <SectionTitle>배정 홈프로</SectionTitle>
            <ApplicantCard
              style={{ cursor: "pointer" }}
              onClick={() => navigate(`/profile/${order.matchedProUid}`, { state: { fallbackName: matchedProInfo?.nickname || matchedProInfo?.name, fallbackPhoto: matchedProInfo?.profileImage || matchedProInfo?.photoURL } })}
            >
              <ApplicantTop>
                {(matchedProInfo?.profileImage || matchedProInfo?.photoURL) ? (
                  <QuoteAvatar src={matchedProInfo.profileImage || matchedProInfo.photoURL} alt="배정 홈프로" />
                ) : (
                  <QuoteAvatarPlaceholder>
                    <IoPersonCircleOutline size={36} color={THEME.muted} />
                  </QuoteAvatarPlaceholder>
                )}
                <ApplicantInfo>
                  <ApplicantName>{matchedProInfo?.nickname || matchedProInfo?.name || "배정된 홈프로"}</ApplicantName>
                  <ProfileHint>프로필 보기</ProfileHint>
                </ApplicantInfo>
              </ApplicantTop>
              <ContactRow onClick={(e) => e.stopPropagation()}>
                <ContactBtn onClick={() => handlePhoneCall(matchedProInfo?.phoneE164 || matchedProInfo?.phone)}>
                  <IoCallOutline size={16} /> 전화
                </ContactBtn>
                <ContactBtn $primary onClick={() => handleStartChat(order.matchedProUid, matchedProInfo?.nickname || matchedProInfo?.name, matchedProInfo?.profileImage || matchedProInfo?.photoURL)}>
                  <IoChatbubbleEllipsesOutline size={16} /> 채팅
                </ContactBtn>
              </ContactRow>
            </ApplicantCard>
          </DetailSection>
        )}

        {/* ── 연락처 (배정 후에만 공개) ──
            전수검사 7/29: 접수폼은 contactPhone/customerPhone 으로 저장하는데 여기선
            ordererPhone/clientPhone 만 읽어 섹션이 영원히 안 뜨던 필드 불일치 수정
            (구 필드는 폴백으로 유지) */}
        {/* 접수자 번호는 홈프로 화면에 적지 않는다 — [전화] 버튼으로만 건다 (대표 리뷰 11/02 "접수자 연락처 기재 불필요") */}
        {(isOwner || isMatchedPro) && ((isOwner && (order.contactPhone || order.ordererPhone)) || order.customerPhone || order.clientPhone) && (
          <DetailSection>
            <SectionTitle>연락처</SectionTitle>
            {isOwner && (order.contactPhone || order.ordererPhone) && (
              <ConditionRow>
                <ConditionLabel>접수자</ConditionLabel>
                <ConditionValue>{order.contactPhone || order.ordererPhone}</ConditionValue>
              </ConditionRow>
            )}
            {(order.customerPhone || order.clientPhone) && (
              <ConditionRow>
                <ConditionLabel>고객(실무자)</ConditionLabel>
                <ConditionValue>{order.customerPhone || order.clientPhone}</ConditionValue>
              </ConditionRow>
            )}
          </DetailSection>
        )}

        {/* ── 단가 · 결제 ── */}
        {(order.b2bPriceType || order.paymentMethod) && (
          <DetailSection>
            <SectionTitle>단가 · 결제</SectionTitle>
            {order.b2bPriceType && (
              <ConditionRow>
                <ConditionLabel>
                  <WithHelp>단가유형 <HelpBtn type="button" aria-label="단가유형 안내" onClick={openPriceTypeHelp}>?</HelpBtn></WithHelp>
                </ConditionLabel>
                <ConditionValue>
                  {PRICE_TYPE_LABEL[order.b2bPriceType] || order.b2bPriceType}
                  {order.b2bPriceAmount ? ` ${Number(order.b2bPriceAmount).toLocaleString()}${order.b2bPriceType === "hpoint" ? "P" : "원"}` : ""}
                </ConditionValue>
              </ConditionRow>
            )}
            {isInfoOrder && order.infoIncentive && (
              <ConditionRow>
                <ConditionLabel>소개비</ConditionLabel>
                <ConditionValue>{infoIncentiveText(order.infoIncentive)}</ConditionValue>
              </ConditionRow>
            )}
            {isInfoOrder && !order.infoIncentive && (
              <>
                <ConditionRow>
                  <ConditionLabel>정보제공 리워드</ConditionLabel>
                  <ConditionValue>{order.infoReward ? `${Number(order.infoReward).toLocaleString()}원` : "-"}</ConditionValue>
                </ConditionRow>
                <ConditionRow>
                  <ConditionLabel>계약성사 인센티브</ConditionLabel>
                  <ConditionValue>{order.contractBonus ? `${Number(order.contractBonus).toLocaleString()}원` : "-"}</ConditionValue>
                </ConditionRow>
              </>
            )}
            {order.paymentMethod && (
              <ConditionRow>
                <ConditionLabel>{order.payMode ? "결제방식" : "결제수단"}</ConditionLabel>
                <ConditionValue>{order.paymentMethod}</ConditionValue>
              </ConditionRow>
            )}
          </DetailSection>
        )}

        {/* ── 소개수수료 ── */}
        {order.referralFee && (
          <DetailSection>
            {/* 역할별 제목 — 접수자는 받을 돈, 수락자는 보낼 돈 (대표 리뷰 11/02) */}
            <SectionTitle>
              <WithHelp>
                {isOwner ? "입금받을 소개수수료" : isMatchedPro ? "송금보낼 소개수수료" : "소개수수료"}
                <HelpBtn type="button" aria-label="소개수수료 안내" onClick={() => setHelpPopup({ title: "소개수수료 안내", text: COMMON_B2B_FIELDS.referralFee.desc })}>?</HelpBtn>
              </WithHelp>
            </SectionTitle>
            <ConditionRow>
              <ConditionLabel>수수료</ConditionLabel>
              <ConditionValue>
                {order.referralFee.type === "fixed"
                  ? `정액 ${Number(order.referralFee.amount).toLocaleString()}원`
                  : order.referralFee.type === "hpoint"
                    ? `H-포인트 ${Number(order.referralFee.point).toLocaleString()}P`
                    : order.referralFee.type === "multiple"
                      ? `${order.referralFee.times}배수`
                      : `정률 ${order.referralFee.rate}%`}
              </ConditionValue>
            </ConditionRow>
            {/* 돈으로 주는 소개수수료는 접수자가 고른 수령 수단을 보여 준다 (대표 리뷰 11/27). 값이 없는 예전 오더는 계좌이체.
                H-포인트 소개수수료는 예전처럼 지급방법 한 줄 */}
            {referralIsMoney ? (
              <ConditionRow>
                <ConditionLabel>수령 수단</ConditionLabel>
                <ConditionValue>{referralReceiveLabel(referralReceive)}</ConditionValue>
              </ConditionRow>
            ) : order.referralPayMethod ? (
              <ConditionRow>
                <ConditionLabel>지급방법</ConditionLabel>
                <ConditionValue>{order.referralPayMethod}</ConditionValue>
              </ConditionRow>
            ) : null}
          </DetailSection>
        )}

        {/* ── 소개수수료 송금 / 후불 대금 / H-포인트 보관 — 앱은 상태 버튼만 둔다 (대표 확정 9/13) ── */}
        {(isOwner || isMatchedPro) && referralOpen && (
          <DetailSection>
            <SectionTitle>{isOwner ? "입금받을 소개수수료 · 입금 확인" : "송금보낼 소개수수료 · 송금"}</SectionTitle>
            {referralFeeInfo.pending ? (
              <PayNote>{isMatchedPro ? "견적서를 전송해 금액이 정해지면 소개수수료가 계산되고 보내는 버튼이 생깁니다. 현장 체크인도 그 뒤에 할 수 있습니다." : "홈프로가 견적서를 전송해 금액이 정해지면 소개수수료가 계산됩니다."}</PayNote>
            ) : order.referralPay?.status === "confirmed" ? (
              order.referralPay.method === "pg" ? (
                /* 카드로 결제된 소개수수료 — 접수자에게는 정산 내역 네 줄까지 (대표 리뷰 11/27 · 표기 기준 11/28) */
                <>
                  <PayNote $done>소개수수료 {Number(order.referralPay.amount || referralFeeInfo.amount).toLocaleString()}원 · 카드 결제 완료</PayNote>
                  {isOwner && pgSettleLines(
                    order.referralPay.settleAmount != null && order.referralPay.feeAmount != null
                      ? { amount: Number(order.referralPay.amount) || 0, fee: Number(order.referralPay.feeAmount) || 0, settle: Number(order.referralPay.settleAmount) || 0, rate: Number(order.referralPay.feeRate) || REFERRAL_PG_FEE_RATE }
                      : pgSettle(order.referralPay.amount || referralFeeInfo.amount)
                  ).map((l) => (
                    <ConditionRow key={l.k}>
                      <ConditionLabel style={{ flex: "1 1 auto", width: "auto" }}>{l.k}</ConditionLabel>
                      <ConditionValue style={l.strong ? { fontWeight: 700 } : undefined}>{l.v}</ConditionValue>
                    </ConditionRow>
                  ))}
                  {isOwner && <PayNote>공제된 수수료는 홈프로 세금계산서 발행 대상입니다. 정산 입금액은 등록된 정산계좌로 입금됩니다.</PayNote>}
                </>
              ) : (
                <PayNote $done>소개수수료 {Number(order.referralPay.amount || referralFeeInfo.amount).toLocaleString()}원 · 입금 확인 완료</PayNote>
              )
            ) : order.referralPay?.status === "sent" ? (
              <>
                <ConditionRow><ConditionLabel>금액</ConditionLabel><ConditionValue>{Number(order.referralPay.amount).toLocaleString()}원</ConditionValue></ConditionRow>
                {order.referralPay.receiptUrl && <ReceiptImg src={order.referralPay.receiptUrl} alt="송금증" onClick={() => window.open(order.referralPay.receiptUrl, "_blank")} />}
                {isOwner ? (
                  <>
                    <PayNote>홈프로가 송금했다고 표시했습니다. 통장을 확인한 뒤 눌러 주세요.</PayNote>
                    <ActionRow style={{ marginTop: 10 }}><PrimaryCTA onClick={handleReferralConfirm} disabled={payBusy}>입금 확인</PrimaryCTA></ActionRow>
                  </>
                ) : (
                  <PayNote>입금 완료로 표시했습니다. 접수자 확인을 기다리는 중입니다.</PayNote>
                )}
              </>
            ) : isMatchedPro ? (
              /* 수락자 — 접수자가 고른 수령 수단에 따라 계좌이체 묶음 · 카드 결제 버튼을 나눠 보여 준다 (대표 리뷰 11/27).
                 계좌이체만 = 카드 결제창을 만들지 않는다 / 카드만 = 계좌 · 송금 버튼 없이 카드 결제만 / 상관없음 = 둘 다(하나만 하면 끝) */
              <>
                <ConditionRow><ConditionLabel>보낼 금액</ConditionLabel><ConditionValue>{referralFeeInfo.amount.toLocaleString()}원</ConditionValue></ConditionRow>
                {referralPgOnly && isIosApp() && (
                  <PayNote $warn>아이폰 앱에서는 카드 결제를 할 수 없습니다. 웹(tryhomepro.com)에서 결제하거나 접수자와 협의해 계좌로 보내 주세요.</PayNote>
                )}
                {referralPgOnly && !isIosApp() && referralOverPgMax && (
                  <PayNote $warn>카드 결제는 한 번에 {(PG_MAX_AMOUNT / 10000).toLocaleString()}만원까지 됩니다. 접수자와 협의해 계좌로 보내 주세요.</PayNote>
                )}
                {referralShowTransfer && (
                  <>
                    {referralCanCard && <PayNote style={{ marginTop: 10, color: THEME.text, fontWeight: 700 }}>방법 1 · 계좌이체</PayNote>}
                    {payAccount ? (
                      <ConditionRow><ConditionLabel>받는 계좌</ConditionLabel><ConditionValue>{payAccount.bank} {payAccount.number}<br />{payAccount.holder}</ConditionValue></ConditionRow>
                    ) : payAccount === null ? (
                      <PayNote>접수자가 정산계좌를 아직 등록하지 않았습니다. 채팅으로 계좌를 확인해 주세요.</PayNote>
                    ) : null}
                    <PayNote>매칭 직후 접수자 계좌로 보내는 것이 원칙이지만, 작업 완료 전후에 보내도 됩니다. 송금 후 [입금 완료]를 누르고 송금증을 붙여 주세요.</PayNote>
                    <ActionRow style={{ marginTop: 10 }}>
                      <OutlinedBtn onClick={handleTossSend} disabled={!payAccount}>토스로 송금</OutlinedBtn>
                      <OutlinedBtn onClick={handleCopyAccount} disabled={!payAccount}><IoCopyOutline size={17} /> 계좌 복사</OutlinedBtn>
                    </ActionRow>
                    <ActionRow style={{ marginTop: 8 }}>
                      {/* 카드 결제 버튼이 같이 있으면 주 버튼은 하나만 — 이쪽은 테두리 버튼으로 */}
                      {referralCanCard
                        ? <OutlinedBtn onClick={() => receiptInputRef.current?.click()} disabled={payBusy}>{payBusy ? "처리 중..." : "입금 완료 (송금증 첨부)"}</OutlinedBtn>
                        : <PrimaryCTA onClick={() => receiptInputRef.current?.click()} disabled={payBusy}>{payBusy ? "처리 중..." : "입금 완료 (송금증 첨부)"}</PrimaryCTA>}
                      <input ref={receiptInputRef} type="file" accept="image/*" style={{ display: "none" }}
                        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; handleReferralSent(f); }} />
                    </ActionRow>
                    <PayNote style={{ marginTop: 6 }}>송금증이 없으면 <button type="button" onClick={() => handleReferralSent(null)} style={{ background: "none", border: "none", padding: 0, color: THEME.button, fontSize: "inherit", fontFamily: "inherit", textDecoration: "underline" }}>첨부 없이 입금 완료</button></PayNote>
                  </>
                )}
                {referralCanCard && (
                  <>
                    {referralShowTransfer && <PayNote style={{ marginTop: 16, color: THEME.text, fontWeight: 700 }}>방법 2 · 카드 결제</PayNote>}
                    <PayNote>{referralShowTransfer
                      ? "계좌이체 대신 카드로 결제할 수 있습니다. 결제하면 접수자 확인 없이 바로 입금 확인까지 끝납니다."
                      : "접수자가 PG안전결제로 받기를 선택한 오더입니다. 카드로 결제하면 접수자 확인 없이 바로 입금 확인까지 끝납니다."}</PayNote>
                    <ActionRow style={{ marginTop: 10 }}>
                      <PrimaryCTA onClick={handleReferralCardPay} disabled={payBusy}>{payBusy ? "처리 중..." : `카드로 결제하기 (${referralFeeInfo.amount.toLocaleString()}원)`}</PrimaryCTA>
                    </ActionRow>
                  </>
                )}
              </>
            ) : (
              /* 접수자 — 카드로 받는 오더면 결제수수료를 뺀 정산 금액을 미리 알린다 (대표 리뷰 11/27) */
              <>
                <ConditionRow><ConditionLabel>받을 금액</ConditionLabel><ConditionValue>{referralFeeInfo.amount.toLocaleString()}원</ConditionValue></ConditionRow>
                {referralAllowsPg(order) && (
                  <PayNote>카드로 결제되면 {PG_FEE_LABEL}를 뺀 {referralPgSettle(referralFeeInfo.amount).settle.toLocaleString()}원이 정산계좌로 입금됩니다. 공제 수수료에 대해서는 매월 전자세금계산서가 발행됩니다.</PayNote>
                )}
                {payAccount === null ? (
                  <PayNote $warn>정산계좌를 등록하세요. {referralPgOnly ? "카드로 결제된 소개수수료를 이 계좌로 정산해 드립니다." : "등록된 계좌로 홈프로가 소개수수료를 입금해 드립니다."} <button type="button" onClick={() => navigate("/biz-profile")} style={{ background: "none", border: "none", padding: 0, color: THEME.button, fontSize: "inherit", fontFamily: "inherit", textDecoration: "underline" }}>비즈프로필에서 정산계좌 등록</button></PayNote>
                ) : referralPgOnly ? (
                  <PayNote>홈프로가 카드로 결제하면 입금 확인까지 자동으로 끝납니다.</PayNote>
                ) : referralAllowsPg(order) ? (
                  <PayNote>홈프로가 계좌로 송금하면 입금 확인 요청이 오고, 카드로 결제하면 입금 확인까지 자동으로 끝납니다.</PayNote>
                ) : (
                  <PayNote>홈프로가 소개수수료를 송금하면 입금 확인 요청이 옵니다.</PayNote>
                )}
              </>
            )}
          </DetailSection>
        )}
        {/* ── 보험 적용 — 일하는 홈프로가 정한다. 체크인 전까지 (정보공유 제외) ── */}
        {/* PG 심사 계정(users.pgReview)에서는 보험 칸을 그리지 않는다 (형 2026-10-07) */}
        {!insuranceHidden(userData) && order.matchedProUid && (isOwner || isMatchedPro) && order.b2bPriceType !== "info" && (insuranceState !== "pending" || insuranceNeeded) && (
          <DetailSection>
            <SectionTitle>보험 적용{insuranceRequired ? " · 보험가입 필수" : ""}</SectionTitle>
            {insuranceRequired && insuranceState !== "applied" && (
              <PayNote $warn>{isIosApp() ? "접수자가 보험가입 필수로 등록한 오더입니다. 보험이 적용된 뒤에 현장 체크인을 할 수 있습니다." : "접수자가 보험가입 필수로 등록한 오더입니다. 월 보험에 가입해야 현장 체크인을 할 수 있습니다."}</PayNote>
            )}
            {insuranceState === "applied" ? (
              <PayNote $done>{insuranceAppliedText}{order.insurance?.type === "perOrder" ? " (이 오더 결제 완료)" : ""}</PayNote>
            ) : insuranceState === "skipped" ? (
              <>
                <PayNote $warn>보험 적용 제외 — 보험 없이 진행합니다.</PayNote>
                {isMatchedPro && !order.checkInAt && (
                  <ActionRow style={{ marginTop: 10 }}><OutlinedBtn onClick={handleInsuranceReset} disabled={insBusy}>다시 정하기</OutlinedBtn></ActionRow>
                )}
                {/* 필수 오더인데 예전에 '보험 없이 진행'으로 표시된 경우 */}
              </>
            ) : isMatchedPro && isIosApp() ? (
              /* 아이폰 앱에서는 결제가 없다 — 보험료·결제 버튼 없이 상태만 (형 지시 2026-10-01) */
              <>
                <PayNote>보험이 적용되지 않은 오더입니다.</PayNote>
                {!insuranceRequired && <PayNote style={{ marginTop: 6 }}><button type="button" onClick={handleInsuranceSkip} style={{ background: "none", border: "none", padding: 0, color: THEME.muted, fontSize: "inherit", fontFamily: "inherit", textDecoration: "underline" }}>보험 없이 진행</button></PayNote>}
              </>
            ) : isMatchedPro ? (
              <>
                {!insChecked ? (
                  <PayNote>보험 가입 여부를 확인하는 중입니다.</PayNote>
                ) : (
                  <PayNote>월 보험(업종 그룹별 정기결제)에 가입하면 이 오더부터 자동 적용됩니다. 이 오더의 체크인부터 체크아웃까지 보장됩니다.</PayNote>
                )}
                <ActionRow style={{ marginTop: 10 }}>
                  <OutlinedBtn onClick={() => navigate("/insurance/join")} disabled={insBusy}>월 보험 가입하기</OutlinedBtn>
                </ActionRow>
                {!insuranceRequired && <PayNote style={{ marginTop: 6 }}><button type="button" onClick={handleInsuranceSkip} style={{ background: "none", border: "none", padding: 0, color: THEME.muted, fontSize: "inherit", fontFamily: "inherit", textDecoration: "underline" }}>보험 없이 진행</button></PayNote>}
              </>
            ) : (
              <PayNote>{insuranceRequired ? (isIosApp() ? "보험가입 필수 오더 — 보험이 적용된 뒤 체크인합니다." : "보험가입 필수 오더 — 배정된 홈프로가 월 보험에 가입한 뒤 체크인합니다.") : "홈프로가 원하면 이 오더에 보험을 적용합니다(선택)."}</PayNote>
            )}
          </DetailSection>
        )}
        {(isOwner || isMatchedPro) && order.b2bPriceType === "hpoint" && order.hpointEscrow && (
          <DetailSection>
            <SectionTitle>H-포인트 보관</SectionTitle>
            <PayNote $done={order.hpointEscrow.status !== "held"}>
              {order.hpointEscrow.status === "held" && `대금 ${Number(order.hpointEscrow.amount).toLocaleString()}P를 앱이 보관 중입니다. 완료되면 홈프로에게 배분됩니다.`}
              {order.hpointEscrow.status === "released" && `배분 완료 · 홈프로 ${Number(order.hpointEscrow.toPro ?? order.hpointEscrow.amount).toLocaleString()}P${order.hpointEscrow.referral ? ` · 접수자 소개수수료 ${Number(order.hpointEscrow.referral).toLocaleString()}P` : ""}`}
              {order.hpointEscrow.status === "refunded" && `취소되어 ${Number(order.hpointEscrow.amount).toLocaleString()}P를 접수자에게 돌려드렸습니다.`}
            </PayNote>
          </DetailSection>
        )}
        {/* 시공대금 결제 링크 칸은 걷어냈다 — 시공대금은 당사자끼리 직접 주고받는다 (대표 리뷰 11/27 "시공대금 PG기능 삭제") */}

        {/* ── 요청 방식 (매칭) ── */}
        {order.matchType && (
          <DetailSection>
            <SectionTitle>
              <WithHelp>
                요청 방식
                <HelpBtn type="button" aria-label="요청방식 안내" onClick={() => setHelpPopup({ title: "요청방식 안내", items: COMMON_B2B_FIELDS.matchType.options.map((o) => ({ name: o.label, desc: o.desc })) })}>?</HelpBtn>
              </WithHelp>
            </SectionTitle>
            <ConditionRow>
              <ConditionLabel>매칭방식</ConditionLabel>
              <ConditionValue>{MATCH_TYPE_LABEL[order.matchType] || order.matchType}</ConditionValue>
            </ConditionRow>
            {order.recruit && recruitLine(order, recruitSiblings) && (
              <ConditionRow>
                <ConditionLabel>모집 인원</ConditionLabel>
                <ConditionValue>{recruitLine(order, recruitSiblings)}{order.recruit.skill ? ` · 이 오더는 ${order.recruit.skill} 한 자리` : ""}</ConditionValue>
              </ConditionRow>
            )}
            {/* 이 줄만 감춘다 (대표 리뷰 11/28 "오더상세 목록에서만 삭제") — featureFlags.ORDER_DETAIL_INSURANCE_ROW */}
            {ORDER_DETAIL_INSURANCE_ROW && !insuranceHidden(userData) && order.b2bPriceType !== "info" && !order.selfOrder && (
              <ConditionRow>
                <ConditionLabel>보험</ConditionLabel>
                {/* '선택'은 접수자가 보험을 고른 것으로 읽힌다 — 안 골랐으면 미선택 (대표 9/21) */}
                <ConditionValue>{insuranceRequired ? "가입필수" : "미선택"}</ConditionValue>
              </ConditionRow>
            )}
          </DetailSection>
        )}

        {/* ── 요청 상세 내용 ── */}
        <DetailSection>
          <SectionTitle>요청 상세 내용</SectionTitle>
          <DetailText>{order.description || "-"}</DetailText>
        </DetailSection>

        {/* ── 정보공유 계약 취소 및 미계약 신고 (대표 10/26) ── */}
        {isInfoOrder && order.matchedProUid && (isOwner || isMatchedPro) && (order.orderStatus === "배정" || order.noContract) && (() => {
          const nc = order.noContract;
          const mineReport = nc && nc.byUid === myUid;
          return (
            <DetailSection>
              <SectionTitle>계약 진행</SectionTitle>
              {!nc && (
                <>
                  <DetailText>매칭 후 현장 상황으로 계약이 불발되거나 취소되면 아래 버튼으로 신고해 주세요. 미계약으로 확정되면 소개비 지급 의무는 소멸되고, 보관된 포인트가 있으면 전액 돌려드립니다.</DetailText>
                  <ActionRow style={{ marginTop: 12 }}><OutlinedBtn $danger onClick={() => setShowNoContract(true)}>계약 취소 및 미계약 신고</OutlinedBtn></ActionRow>
                </>
              )}
              {nc && nc.status === "pending" && (
                <>
                  <DetailText>{mineReport ? "미계약을 신고했습니다. 상대방이 동의하거나 48시간 안에 이의가 없으면 미계약으로 확정됩니다." : `${nc.byName || "상대방"}님이 미계약을 신고했습니다. 동의하면 바로 확정되고, 48시간 안에 이의가 없어도 확정됩니다.`}</DetailText>
                  <DetailText style={{ marginTop: 6 }}>사유: {nc.reason}</DetailText>
                  {!mineReport && (
                    <ActionRow style={{ marginTop: 12 }}>
                      <OutlinedBtn onClick={objectNoContract}>이의 제기</OutlinedBtn>
                      <OutlinedBtn $danger onClick={() => { if (window.confirm("미계약에 동의하시겠습니까?\n동의하면 오더가 미계약으로 마감됩니다.")) confirmNoContract(false); }}>미계약 동의</OutlinedBtn>
                    </ActionRow>
                  )}
                </>
              )}
              {nc && nc.status === "disputed" && (
                <DetailText>미계약 신고에 이의가 제기되었습니다(사유: {nc.reason}). 채팅으로 조율해 주세요.{!mineReport ? "" : " 다시 신고하려면 고객센터로 문의해 주세요."}</DetailText>
              )}
              {nc && nc.status === "confirmed" && (
                <DetailText>계약 불발 · 미계약 완료 (사유: {nc.reason}). 소개비 지급 의무는 소멸되었습니다.</DetailText>
              )}
            </DetailSection>
          );
        })()}

        {/* ── 활동 이력 ── 취소/상태변경/견적통보/수락/지원/선정 타임라인 */}
        {(isOwner || isMatchedPro || (order.applicantUids || []).includes(myUid)) && visibleLogs.length > 0 && (
          <LogSection>
            <SectionTitle>오더이력</SectionTitle>
            {visibleLogs.map((log) => (
              <LogRow key={log.id}>
                <LogDot $type={log.type} />
                <LogBody>
                  <LogMsg>{log.message}</LogMsg>
                  <LogMeta>
                    {log.byName ? `${log.byName}` : ""}{log.byRole ? ` · ${log.byRole}` : ""}{" · "}{formatOrderTime(log.createdAt)}
                  </LogMeta>
                </LogBody>
              </LogRow>
            ))}
          </LogSection>
        )}

        {/* ── 접수자 프로필 (홈프로 시점) ── */}
        {!isOwner && (order.writer || order.writerPhoto) && (
          <DetailSection>
            <SectionTitle>접수자 프로필</SectionTitle>
            <ApplicantCard style={{ cursor: "pointer" }} onClick={() => navigate(`/profile/${order.createdBy}`, { state: { fallbackName: order.writer, fallbackPhoto: order.writerPhoto } })}>
              <ApplicantTop>
                {order.writerPhoto ? (
                  <QuoteAvatar src={order.writerPhoto} alt={order.writer || "접수자"} />
                ) : (
                  <QuoteAvatarPlaceholder>
                    <IoPersonCircleOutline size={36} color={THEME.muted} />
                  </QuoteAvatarPlaceholder>
                )}
                <ApplicantInfo>
                  <ApplicantName>{order.writer || "접수자"}</ApplicantName>
                  <ProfileHint>프로필 보기</ProfileHint>
                </ApplicantInfo>
              </ApplicantTop>
            </ApplicantCard>
          </DetailSection>
        )}

        {/* ── 받은견적 (접수자 시점) ── 사양 R83: 금액/범위/조건 표시, 수정 불가 */}
        {isOwner && quotes.length > 0 && (
          <DetailSection>
            <SectionTitle>받은견적</SectionTitle>
            {quotes.map((q) => (
              <QuoteCard key={q.id}>
                <ApplicantTop>
                  <div style={{ display: "flex", gap: 12, flex: 1, minWidth: 0, cursor: "pointer" }} onClick={() => navigate(`/profile/${q.proUid}`, { state: { fallbackName: q.proName, fallbackPhoto: q.proPhoto } })}>
                  {q.proPhoto ? (
                    <QuoteAvatar src={q.proPhoto} alt={q.proName} />
                  ) : (
                    <QuoteAvatarPlaceholder>
                      <IoPersonCircleOutline size={32} color={THEME.muted} />
                    </QuoteAvatarPlaceholder>
                  )}
                  <ApplicantInfo>
                    <ApplicantName>{q.proName || "전문가"}</ApplicantName>
                    <ConditionValue>{Number(q.price || 0).toLocaleString()}원</ConditionValue>
                    {q.message && <ApplicantIntro>{q.message}</ApplicantIntro>}
                  </ApplicantInfo>
                  </div>
                  {q.status !== "accepted" ? (
                    <SelectProBtn onClick={() => handleAcceptQuote(q)}>수락</SelectProBtn>
                  ) : (
                    <ConditionValue style={{ color: THEME.success, fontWeight: 600 }}>수락됨</ConditionValue>
                  )}
                </ApplicantTop>
              </QuoteCard>
            ))}
          </DetailSection>
        )}

        {/* ── 단가 안내 (홈프로 시점) ── 금액미정은 수락→배정 후 통보, 고정가는 입력 불필요 */}
        {!isOwner && order.b2bPriceType && (
          <DetailSection>
            <SectionTitle>{isUnpriced ? "견적가 안내" : "단가 안내"}</SectionTitle>
            <DetailText style={{ color: THEME.muted }}>
              {/* 현장견적은 방문이 필수, 견적요청은 선택 (대표 확정 8/7) */}
              {isInfoOrder
                ? "정보공유 오더는 견적서·현장 체크인 없이 진행합니다. 계약이 성사되면 수락한 홈프로가 약속한 소개비(정액 또는 정률)를 접수자에게 지급합니다. 매칭 후 현장 상황으로 계약이 불발되거나 취소되면 소개비 지급 의무는 소멸됩니다."
                : !isUnpriced
                ? `${PRICE_TYPE_LABEL[order.b2bPriceType] || order.b2bPriceType} 단가는 견적 작성이 필요하지 않습니다`
                : order.b2bPriceType === "onsite"
                  ? "이 오더는 수락 시 견적 금액을 입력하지 않습니다. 먼저 오더를 수락하여 배정받은 후, 반드시 현장을 직접 방문하여 현장상태·실측 결과·특이 사항을 확인한 뒤 최종 금액을 산정·확정해 접수자에게 전송합니다."
                  : "이 오더는 수락 시 견적 금액을 입력하지 않습니다. 먼저 오더를 수락하여 배정받은 후, 등록된 작업 요구사항과 사진 등을 확인하거나 현장을 직접 방문하여 견적가를 접수자에게 전송합니다."}
            </DetailText>
          </DetailSection>
        )}

        {/* ── 비교선정 지원 홈프로 목록 (접수자 전용) — 견적가 비교 후 선정 ── */}
        {isOwner && matchType === "compare" && applicants.length > 0 && (
          <DetailSection>
            <SectionTitle>지원 홈프로 ({applicants.length}) · 견적가 비교 후 선정</SectionTitle>
            {applicants.map((app) => (
              /* 선정 뒤 — 배정된 홈프로는 초록 테두리, 미선정은 흐리게 (대표 10/26) */
              <ApplicantCard key={app.proUid} $pick={order.matchedProUid ? (order.matchedProUid === app.proUid ? "on" : "off") : ""}>
                <ApplicantTop>
                  <div style={{ display: "flex", gap: 12, flex: 1, minWidth: 0, cursor: "pointer" }} onClick={() => navigate(`/profile/${app.proUid}`, { state: { fallbackName: app.proName, fallbackPhoto: app.proProfile } })}>
                  {app.proProfile ? (
                    <QuoteAvatar src={app.proProfile} alt={app.proName} />
                  ) : (
                    <QuoteAvatarPlaceholder>
                      <IoPersonCircleOutline size={36} color={order.matchedProUid === app.proUid ? THEME.logoPurple : THEME.muted} />
                    </QuoteAvatarPlaceholder>
                  )}
                  <ApplicantInfo>
                    {/* 선정된 홈프로는 로고 보라로 구분 (대표 9/21) */}
                    <ApplicantName style={order.matchedProUid === app.proUid ? { color: THEME.logoPurple } : undefined}>{app.proName || "홈프로"}</ApplicantName>
                    <ConditionValue style={{ textAlign: "left", color: app.quotedPrice > 0 ? THEME.primary : THEME.muted, fontWeight: 600 }}>
                      {app.quotedPrice > 0 ? `견적가 ${Number(app.quotedPrice).toLocaleString()}원` : "견적가 미통보"}
                    </ConditionValue>
                    {app.quoteMessage && <ApplicantIntro>{app.quoteMessage}</ApplicantIntro>}
                  </ApplicantInfo>
                  </div>
                  {order.matchedProUid
                    ? (order.matchedProUid === app.proUid
                        ? <ConditionValue style={{ color: THEME.logoPurple, fontWeight: 700 }}>배정됨</ConditionValue>
                        : <ConditionValue style={{ color: THEME.muted }}>미선정</ConditionValue>)
                    : <SelectProBtn onClick={() => handleSelectPro(app.proUid)}>선정</SelectProBtn>}
                </ApplicantTop>
                <ContactRow onClick={(e) => e.stopPropagation()}>
                  <ContactBtn onClick={() => handlePhoneCall(app.proPhone || app.phone)}>
                    <IoCallOutline size={15} /> 전화
                  </ContactBtn>
                  <ContactBtn $primary onClick={() => handleStartChat(app.proUid, app.proName, app.proProfile)}>
                    <IoChatbubbleEllipsesOutline size={15} /> 채팅
                  </ContactBtn>
                </ContactRow>
              </ApplicantCard>
            ))}
          </DetailSection>
        )}

        {/* 견적 확인/수락은 채팅방에서 처리 */}

        <BottomSpacer />
      </Wrapper>

      {/* 고정 하단 CTA — 호출 유형별 분기. PC 에서는 오른쪽 고정 패널(요약 + 같은 버튼들)이 된다 */}
      <FixedBottom>
        <PcSummary>
          <PcSumStatus style={{ color: pcStatusColor }}>{order.orderStatus || "접수"}</PcSumStatus>
          <PcSumPrice>{pcPriceText}</PcSumPrice>
          <PcSumRow><span>작업일</span><b>{pcWorkText}</b></PcSumRow>
          <PcSumRow><span>지역</span><b>{(isOwner || isMatchedPro) ? (order.location || "-") : (order.location ? order.location.split(" ").slice(0, 2).join(" ") : "-")}</b></PcSumRow>
          {order.matchType && <PcSumRow><span>요청방식</span><b>{MATCH_TYPE_LABEL[order.matchType] || order.matchType}</b></PcSumRow>}
          <PcSumRow><span>접수</span><b>{order.writer ? `${order.writer} · ` : ""}{timeLabel}</b></PcSumRow>
        </PcSummary>
        {isOwner ? (
          /* 접수자 버튼 — 대기 상태면 재접수 / 그 외면 대기후수정 (홈프로 배정 후엔 비활성) */
          <>
          {/* 완료 오더는 리뷰 작성이 최우선 행동 (리뷰 8/5: 체크아웃 후 진입점을 못 찾는다는 지적) */}
          {order.orderStatus === "완료" && !order.reviewed && order.matchedProUid && (
            <ActionRow>
              <PrimaryCTA onClick={handleWriteReview}>리뷰 작성</PrimaryCTA>
            </ActionRow>
          )}
          <ActionRow>
            <OutlinedBtn
              onClick={() => { if (!HP_ASSIGNED_STATUSES.has(order.orderStatus)) navigate("/order/create", { state: { order } }); }}
              disabled={HP_ASSIGNED_STATUSES.has(order.orderStatus)}
              style={HP_ASSIGNED_STATUSES.has(order.orderStatus) ? { opacity: 0.4, cursor: "not-allowed" } : undefined}
            >
              수정
            </OutlinedBtn>
            {order.orderStatus === "대기" ? (
              <OutlinedBtn onClick={handleOwnerReregister}>재접수</OutlinedBtn>
            ) : (() => {
              // 배정 뒤에도 대기로 돌릴 수 있다 — 홈프로에게 취소 알림 (대표 리뷰 11/12 3번). 체크인한 뒤에는 취소만
              const waitBlocked = CLOSED_STATUSES.has(order.orderStatus) || !!order.checkInAt;
              return (
                <OutlinedBtn
                  onClick={() => { if (waitBlocked) { if (order.checkInAt) showToast("작업이 시작된 오더는 대기로 돌릴 수 없어요. 취소를 이용해 주세요"); return; } setShowWaitModal(true); }}
                  disabled={waitBlocked}
                  style={waitBlocked ? { opacity: 0.4, cursor: "not-allowed" } : undefined}
                >대기</OutlinedBtn>
              );
            })()}
            <OutlinedBtn
              $danger
              onClick={() => { if (!CLOSED_STATUSES.has(order.orderStatus)) setShowCancelModal(true); }}
              disabled={CLOSED_STATUSES.has(order.orderStatus)}
              style={CLOSED_STATUSES.has(order.orderStatus) ? { opacity: 0.4, cursor: "not-allowed" } : undefined}
            >취소</OutlinedBtn>
          </ActionRow>
          </>
        ) : isMatchedPro ? (
          /* 이미 배정받은 오더 — 접수자에게 전화/채팅 + 현장기록 (작업완료·취소는 나의오더현황 카드) */
          <>
            <ActionRow>
              <OutlinedBtn onClick={() => handlePhoneCall(order.ordererPhone || order.contactPhone)}>
                <IoCallOutline size={18} /> 전화
              </OutlinedBtn>
              <PrimaryCTA onClick={() => handleStartChat(order.createdBy, order.writer, order.writerPhoto)}>
                <IoChatbubbleEllipsesOutline size={18} style={{ marginRight: 6, verticalAlign: "middle" }} /> 접수자와 채팅
              </PrimaryCTA>
            </ActionRow>
            {/* 정보공유 오더는 체크인 생략 (대표 지시 8/20). 취소된 오더에는 체크인·현장기록을 열지 않는다 (10/25 전면 점검) */}
            {!isInfoOrder && (order.orderStatus === "배정" || (order.orderStatus === "완료" && order.checkInAt)) && (() => {
              // 소개수수료 입금 확인 전에는 체크인을 막는다 (대표 확정 9/13)
              // 체크인은 소개수수료 입금 확인·보험 적용과 무관하게 열어 둔다 (대표 9/14 카톡)
              // 단 접수자가 '보험가입 필수'로 등록한 오더는 보험 적용 전 체크인 불가 (대표 9/15 카톡 8번)
              const blocked = !order.checkInAt && insuranceRequired && insuranceState !== "applied";
              // 소개수수료(정률)가 걸린 오더는 견적서를 보내 금액이 정해진 뒤에 체크인한다 — 그래야 소개수수료 금액이 나온다 (대표 리뷰 11/27)
              const quoteBlocked = isCheckInBlockedByQuote(order);
              return (
                <ActionRow>
                  <OutlinedBtn
                    onClick={() => { if (quoteBlocked) { showToast("견적서를 먼저 전송해 주세요. 금액이 정해져야 소개수수료가 계산됩니다"); return; } if (blocked) { showToast(isIosApp() ? "보험가입 필수 오더입니다. 보험이 적용된 뒤 체크인할 수 있습니다" : "보험가입 필수 오더입니다. 월 보험에 가입한 뒤 체크인해 주세요"); return; } navigate(`/order/worklog/${order.id}`); }}
                    style={blocked || quoteBlocked ? { opacity: 0.45 } : undefined}
                  >
                    {order.checkInAt ? "현장기록" : "현장 체크인"}
                  </OutlinedBtn>
                </ActionRow>
              );
            })()}
          </>
        ) : isPendingApplicant ? (
          /* 비교선정 지원 완료(선정 전) — 상태 선정대기 + 접수자와 전화/채팅 */
          <>
            <ApplyStatusLine>지원 완료 · <b>선정대기</b></ApplyStatusLine>
            <ActionRow>
              <OutlinedBtn onClick={() => handlePhoneCall(order.ordererPhone || order.contactPhone)}>
                <IoCallOutline size={18} /> 전화
              </OutlinedBtn>
              <PrimaryCTA onClick={() => handleStartChat(order.createdBy, order.writer, order.writerPhoto)}>
                <IoChatbubbleEllipsesOutline size={18} style={{ marginRight: 6, verticalAlign: "middle" }} /> 접수자와 채팅
              </PrimaryCTA>
            </ActionRow>
          </>
        ) : isUnselectedApplicant ? (
          /* 비교선정 미선정 — 다른 홈프로가 선정됨 */
          <ApplyStatusLine $muted>미선정 · 다른 홈프로가 선정되었습니다</ApplyStatusLine>
        ) : order.adminHidden === true ? (
          /* 운영자가 숨긴 오더 — 본인 아닌 사람은 지원 · 수락할 수 없다 (대표 리뷰 11/22) */
          <ApplyStatusLine $muted>{ADMIN_HIDDEN_TEXT}</ApplyStatusLine>
        ) : (CLOSED_STATUSES.has(order.orderStatus) || !!order.matchedProUid || order.orderStatus === "배정" || order.orderStatus === "선정대기") ? (
          /* 끝났거나 이미 배정된 오더 — 수락·지원 버튼을 그리지 않는다 (취소 오더를 수락해 되살리던 구멍, 10/25 전면 점검) */
          <ApplyStatusLine $muted>
            {order.orderStatus === "선정대기" ? "지원이 마감된 오더입니다 (접수자 선정 대기 중)"
              : (order.matchedProUid || order.orderStatus === "배정") && !CLOSED_STATUSES.has(order.orderStatus) ? "이미 배정된 오더입니다"
              : `${order.orderStatus}된 오더입니다`}
          </ApplyStatusLine>
        ) : matchType === "priority" ? (
          /* 우선배정호출 — 전화 제거, 수락하기만 (2차수는 등록 5분 후 해제) */
          <>
            {acceptLocked ? <TierGateNote>{tierGateText}</TierGateNote> : lockOther ? <TierGateNote>배정중 — 30초 안에 결정하지 않으면 차례가 넘어옵니다</TierGateNote> : null}
            <ActionRow>
              {acceptLocked ? (
                <PrimaryCTA disabled $locked>수락 가능까지 {formatAcceptRemain(acceptRemainSec)}</PrimaryCTA>
              ) : renderAcceptBtn()}
            </ActionRow>
          </>
        ) : matchType === "compare" ? (
          /* 다중비교호출 — 전화 제거, 지원하기만 */
          <>
            {/* 비교선정 — 동시에 3명까지 상세를 연다. 가득 차면 잠시 막고, 자리가 나면 자동으로 다시 연다 (대표 리뷰 10/31) */}
            {compareFull && <TierGateNote>3명이 확인 중입니다 — 잠시 뒤 다시 열어 주세요</TierGateNote>}
            <ActionRow>
              {/* 비교선정만 '지원하기', 나머지 방식은 모두 '수락하기' (대표 10/27) */}
              {compareFull
                ? <PrimaryCTA disabled $locked>지원하기</PrimaryCTA>
                : <PrimaryCTA onClick={handleApplyOrder}>지원하기</PrimaryCTA>}
            </ActionRow>
          </>
        ) : matchType === "direct" ? (
          /* 지정배정 — 지정된 번호의 홈프로만 수락/거절 가능 (전수검사 7/29:
             가드가 없어 아무 프로나 수락하거나, 거절하기로 남의 오더를 통째로
             '대기' 상태로 내려버릴 수 있었음) */
          (() => {
            return isDesignatedPro ? (
              <>
                {acceptLocked ? <TierGateNote>{tierGateText}</TierGateNote> : lockOther ? <TierGateNote>배정중 — 30초 안에 결정하지 않으면 차례가 넘어옵니다</TierGateNote> : null}
                <ActionRow>
                  <OutlinedBtn $danger onClick={handleRejectDirect}>거절하기</OutlinedBtn>
                  {acceptLocked ? (
                    <PrimaryCTA disabled $locked>수락 가능까지 {formatAcceptRemain(acceptRemainSec)}</PrimaryCTA>
                  ) : renderAcceptBtn()}
                </ActionRow>
              </>
            ) : (
              <ApplyStatusLine $muted>지정배정 오더 · 지정된 홈프로만 수락할 수 있습니다</ApplyStatusLine>
            );
          })()
        ) : (
          /* fallback — 매칭방식 미지정 시에도 수락 흐름 (전화 제거) */
          <>
            {acceptLocked ? <TierGateNote>{tierGateText}</TierGateNote> : lockOther ? <TierGateNote>배정중 — 30초 안에 결정하지 않으면 차례가 넘어옵니다</TierGateNote> : null}
            <ActionRow>
              {acceptLocked ? (
                <PrimaryCTA disabled $locked>수락 가능까지 {formatAcceptRemain(acceptRemainSec)}</PrimaryCTA>
              ) : renderAcceptBtn()}
            </ActionRow>
          </>
        )}
      </FixedBottom>
      </PcCols>

      {/* 취소 사유 선택 모달 */}
      {showCancelModal && (
        <SheetOverlay onClick={() => setShowCancelModal(false)}>
          <CancelSheet onClick={(e) => e.stopPropagation()}>
            <SheetHandle />
            <SheetHeader>
              <SheetTitle>취소 사유 선택</SheetTitle>
              <SheetCloseBtn onClick={() => setShowCancelModal(false)}>
                <IoCloseOutline size={24} color={THEME.text} />
              </SheetCloseBtn>
            </SheetHeader>
            <CancelOptions>
              {["잘못접수", "일정변경", "오더수정", "기타"].map((reason) => (
                <CancelOption key={reason} $selected={cancelReason === reason} onClick={() => setCancelReason(reason)}>
                  <CancelRadio $selected={cancelReason === reason} />
                  <CancelLabel>{reason}</CancelLabel>
                </CancelOption>
              ))}
            </CancelOptions>
            <CancelConfirmBtn onClick={handleOwnerCancel} disabled={!cancelReason}>확인</CancelConfirmBtn>
          </CancelSheet>
        </SheetOverlay>
      )}

      {/* 대기 확인 창 — 배정 전이어도 한 번 더 확인 (대표 리뷰 11/21). 취소 사유 창과 같은 틀 */}
      {showWaitModal && (
        <SheetOverlay onClick={() => setShowWaitModal(false)}>
          <CancelSheet onClick={(e) => e.stopPropagation()}>
            <SheetHandle />
            <SheetHeader>
              <SheetTitle>대기로 돌릴까요?</SheetTitle>
              <SheetCloseBtn onClick={() => setShowWaitModal(false)}>
                <IoCloseOutline size={24} color={THEME.text} />
              </SheetCloseBtn>
            </SheetHeader>
            <WaitText>
              {order.matchedProUid
                ? "배정된 홈프로에게 취소 알림이 가고, 오더는 대기 상태가 됩니다.\n대기 상태에서 수정 · 재접수 · 취소를 할 수 있습니다."
                : "오더가 대기 상태가 되어 홈프로가 수락 · 지원할 수 없습니다.\n대기 상태에서 수정 · 재접수 · 취소를 할 수 있습니다."}
            </WaitText>
            <WaitBtnRow>
              <WaitCloseBtn type="button" onClick={() => setShowWaitModal(false)}>닫기</WaitCloseBtn>
              <WaitOkBtn type="button" onClick={handleOwnerWaiting}>대기로 변경</WaitOkBtn>
            </WaitBtnRow>
          </CancelSheet>
        </SheetOverlay>
      )}

      {/* [?] 안내 팝업 — 접수폼(OrderCreatePage)과 같은 문구 · 같은 모양 */}
      {helpPopup && (
        <HelpOverlay onClick={() => setHelpPopup(null)}>
          <HelpBox onClick={(e) => e.stopPropagation()}>
            <HelpTitle>{helpPopup.title}</HelpTitle>
            {helpPopup.text ? (
              <HelpText>{helpPopup.text}</HelpText>
            ) : (
              (helpPopup.items || []).map((it) => (
                <HelpItem key={it.name}>
                  <HelpItemName>{it.name}</HelpItemName>
                  <HelpItemDesc>{it.desc}</HelpItemDesc>
                </HelpItem>
              ))
            )}
            <HelpCloseBtn type="button" onClick={() => setHelpPopup(null)}>확인</HelpCloseBtn>
          </HelpBox>
        </HelpOverlay>
      )}

      {/* 미계약 신고 시트 (대표 10/26) */}
      {showNoContract && (
        <SheetOverlay onClick={() => setShowNoContract(false)}>
          <CancelSheet onClick={(e) => e.stopPropagation()}>
            <SheetHandle />
            <SheetHeader>
              <SheetTitle>계약 취소 및 미계약 신고</SheetTitle>
              <SheetCloseBtn onClick={() => setShowNoContract(false)}>
                <IoCloseOutline size={24} color={THEME.text} />
              </SheetCloseBtn>
            </SheetHeader>
            <CancelOptions>
              {["고객 변심", "현장 조건 불일치", "일정 조율 실패", "기타"].map((reason) => (
                <CancelOption key={reason} $selected={ncReason === reason} onClick={() => setNcReason(reason)}>
                  <CancelRadio $selected={ncReason === reason} />
                  <CancelLabel>{reason}</CancelLabel>
                </CancelOption>
              ))}
            </CancelOptions>
            {ncReason === "기타" && (
              <textarea value={ncDetail} onChange={(e) => setNcDetail(e.target.value.slice(0, 200))} rows={3} placeholder="사유를 입력해주세요"
                style={{ width: "100%", boxSizing: "border-box", marginTop: 10, padding: 12, fontSize: 15, fontFamily: "inherit", border: `1px solid ${THEME.border}`, borderRadius: 8 }} />
            )}
            <div style={{ fontSize: 14, color: THEME.text, lineHeight: 1.5, margin: "12px 0" }}>상대방에게 알림이 가고, 상대방이 동의하거나 48시간 안에 이의가 없으면 미계약으로 확정됩니다. 매칭 후 현장 상황으로 계약이 불발되거나 취소될 경우, 소개비 지급 의무는 소멸됩니다.</div>
            <CancelConfirmBtn onClick={handleReportNoContract} disabled={!ncReason}>신고하기</CancelConfirmBtn>
          </CancelSheet>
        </SheetOverlay>
      )}

      {/* 견적 바텀시트 */}
      {showQuoteSheet && (
        <SheetOverlay onClick={() => setShowQuoteSheet(false)}>
          <SheetContent onClick={(e) => e.stopPropagation()}>
            <SheetHandle />
            <SheetHeader>
              <SheetTitle>견적 보내기</SheetTitle>
              <SheetCloseBtn onClick={() => setShowQuoteSheet(false)}>
                <IoCloseOutline size={24} color={THEME.text} />
              </SheetCloseBtn>
            </SheetHeader>
            <SheetBody>
              <SheetLabel>견적 금액</SheetLabel>
              <SheetInputRow>
                <SheetInput
                  inputMode="numeric"
                  placeholder="0"
                  value={quotePrice ? Number(quotePrice).toLocaleString() : ""}
                  onChange={(e) => {
                    const raw = e.target.value.replace(/[^0-9]/g, "");
                    setQuotePrice(raw);
                  }}
                />
                <SheetUnit>원</SheetUnit>
              </SheetInputRow>
              <SheetHint>0원 입력 시 "현장 방문 후 결정"으로 표시됩니다</SheetHint>

              <SheetLabel style={{ marginTop: 16 }}>제안하기</SheetLabel>
              <SheetTextarea
                placeholder="작업 방식, 일정 등을 제안해보세요"
                value={quoteMsg}
                onChange={(e) => setQuoteMsg(e.target.value.slice(0, 200))}
                maxLength={200}
                rows={5}
              />
              <SheetCharCount>{quoteMsg.length}/200</SheetCharCount>

              <SheetSubmitBtn onClick={handleSendQuote} disabled={quoteSending}>
                {quoteSending ? "보내는 중..." : "보내기"}
              </SheetSubmitBtn>
            </SheetBody>
          </SheetContent>
        </SheetOverlay>
      )}

      {toast && <DetailToast>{toast}</DetailToast>}
    </SimpleBackLayout>
  );
};

export default OrderDetailPage;

/* ===================== styles ===================== */

/* PC 좌우 2단 틀 — 폰에서는 없는 것과 같다(display: contents) */
const PcCols = styled.div`
  display: contents;
  ${pcOnly`
    display: grid; grid-template-columns: minmax(0, 1fr) 360px; gap: 24px; align-items: start;
    max-width: 1180px; margin: 0 auto; padding: 28px 32px 60px; box-sizing: border-box; word-break: keep-all;
  `}
`;

const Wrapper = styled.div`
  background: ${THEME.background};
  min-height: 100%;
  ${pcOnly`background: transparent; min-height: 0; min-width: 0; display: flex; flex-direction: column; gap: 16px;`}
`;

/* PC 오른쪽 패널 위 요약 — 폰에서는 숨김 */
const PcSummary = styled.div`
  display: none;
  ${pcOnly`display: block; padding-bottom: 18px; margin-bottom: 18px; border-bottom: 1px solid ${PC.line};`}
`;
const PcSumStatus = styled.div` font-size: 17px; font-weight: 800; `;
const PcSumPrice = styled.div` font-size: 24px; font-weight: 800; color: ${PC.ink}; margin: 6px 0 14px; line-height: 1.35; `;
const PcSumRow = styled.div`
  display: grid; grid-template-columns: 76px minmax(0, 1fr); gap: 10px; padding: 6px 0; font-size: 15px; color: ${PC.ink}; line-height: 1.5;
  span { font-weight: 700; } b { font-weight: 500; }
`;
const PcThumbs = styled.div` display: flex; flex-wrap: wrap; gap: 10px; margin-top: 4px; `;
const PcThumb = styled.img`
  width: 96px; height: 96px; object-fit: cover; cursor: pointer; box-sizing: border-box;
  border: 2px solid ${({ $on }) => ($on ? PC.primary : PC.line)};
`;

const HeroArea = styled.div`
  width: 100%;
  height: 300px;
  background: ${({ $bg }) => $bg};
  position: relative;
`;

const HeroCompact = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 16px;
`;

const HeroPhoto = styled.img`
  width: 100%;
  height: 100%;
  object-fit: cover;
  ${pcOnly`width: 560px; max-width: 100%; height: 360px;`}
`;

const NavBtn = styled.button`
  position: absolute;
  top: 50%;
  ${({ $left }) => ($left ? "left: 8px;" : "right: 8px;")}
  transform: translateY(-50%);
  width: 32px;
  height: 32px;
  border-radius: 50%;
  border: none;
  background: rgba(0,0,0,0.35);
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  z-index: 2;
`;

const PhotoCounter = styled.div`
  position: absolute;
  bottom: 10px;
  right: 12px;
  padding: 3px 10px;
  border-radius: 10px;
  background: rgba(0,0,0,0.5);
  color: #fff;
  font-size: 13px;
  font-weight: 400;
`;

const BadgeRow = styled.div`
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  padding: 12px 16px;
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
`;

const Badge = styled.span`
  padding: 5px 12px;
  border-radius: 8px;
  font-size: 14px;
  font-weight: 400;
  background: ${({ $bg }) => $bg};
  color: ${({ $color }) => $color};
`;

const TimeLabel = styled.div`
  font-size: 14px;
  font-weight: 400;
  color: rgba(255, 255, 255, 0.8);
`;

const TagSection = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  ${pcOnly`gap: 8px;`}
`;

const SubTag = styled.span`
  padding: 4px 10px;
  border-radius: 20px;
  font-size: 14px;
  font-weight: 400;
  background: ${THEME.background};
  color: ${THEME.textSecondary};
  ${pcOnly`padding: 7px 14px; border-radius: 0; border: 1px solid ${PC.line}; background: #fff; color: ${PC.ink}; font-size: 15px; font-weight: 500;`}
`;

const SpaceTag = styled.span`
  padding: 4px 10px;
  border-radius: 20px;
  font-size: 14px;
  font-weight: 400;
  background: ${THEME.background};
  color: ${THEME.textSecondary};
  ${pcOnly`padding: 7px 14px; border-radius: 0; border: 1px solid ${PC.line}; background: #fff; color: ${PC.ink}; font-size: 15px; font-weight: 500;`}
`;

const TitleSection = styled.div`
  padding: 20px 16px 0;
  ${pcOnly`padding: 0 0 4px;`}
`;

const OrderTitle = styled.h1`
  margin: 0;
  font-size: 22px;
  font-weight: 400;
  color: ${THEME.text};
  letter-spacing: -0.03em;
  line-height: 1.4;
  ${pcOnly`font-size: 26px; font-weight: 800; letter-spacing: -0.01em; color: ${PC.ink};`}
`;

const WriterRow = styled.div`
  display: flex;
  align-items: center;
  gap: 4px;
  margin-top: 8px;
`;

const WriterText = styled.span`
  font-size: 15px;
  font-weight: 400;
  color: ${THEME.muted};
  ${pcOnly`color: ${PC.ink};`}
`;

const InfoCard = styled.div`
  margin: 12px 12px 0;
  background: ${THEME.surface};
  border-radius: 16px;
  padding: 4px 0;
  box-shadow: ${THEME.cardShadow};
`;

const InfoRow = styled.div`
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px 16px;
`;

const InfoIcon = styled.div`
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
`;

const InfoContent = styled.div`
  flex: 1;
`;

const InfoLabel = styled.div`
  font-size: 13px;
  font-weight: 400;
  color: ${THEME.muted};
  margin-bottom: 2px;
`;

const InfoValue = styled.div`
  font-size: 16px;
  font-weight: 400;
  color: ${THEME.text};
`;

const Divider = styled.div`
  height: 1px;
  background: ${THEME.border};
  margin: 0 16px;
`;

/* PC — 흰 면 + 1px 테두리 카드. 안의 라벨-값 줄(ConditionRow)만 한 줄에 2개씩, 나머지(제목·안내·버튼 줄)는 전폭 */
const DetailSection = styled.div`
  margin: 12px 12px 0;
  background: ${THEME.surface};
  border-radius: 16px;
  padding: 20px 16px;
  box-shadow: ${THEME.cardShadow};
  ${pcOnly`
    margin: 0; border-radius: 0; box-shadow: none; border: 1px solid ${PC.line}; padding: 24px 28px 20px;
    display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); column-gap: 44px;
    & > * { grid-column: 1 / -1; }
  `}
`;
/* 오더이력 — PC 에서는 왼쪽 단 맨 아래로 */
const LogSection = styled(DetailSection)`
  ${pcOnly`order: 50;`}
`;

const SectionTitle = styled.div`
  font-size: 17px;
  font-weight: 700;
  color: ${THEME.text};
  margin-bottom: 12px;
  ${pcOnly`font-size: 18px; font-weight: 800; margin-bottom: 14px; color: ${PC.ink};`}
`;

const DetailText = styled.div`
  font-size: 16px;
  font-weight: 400;
  color: ${THEME.textSecondary};
  line-height: 1.7;
  white-space: pre-line;
  ${pcOnly`max-width: 760px;`}
`;

/* ── 활동 이력 ── */
const LOG_DOT_COLORS = { cancel: "#EF4444", quote: "#00963F", select: "#00963F", accept: "#10B981", apply: "#3B82F6", status: "#F59E0B" };
const LogRow = styled.div`
  display: flex;
  gap: 10px;
  padding: 8px 0;
  border-bottom: 1px solid ${THEME.border};
  &:last-child { border-bottom: none; }
`;
const LogDot = styled.div`
  width: 8px;
  height: 8px;
  border-radius: 50%;
  margin-top: 5px;
  flex-shrink: 0;
  background: ${({ $type }) => LOG_DOT_COLORS[$type] || THEME.muted};
`;
const LogBody = styled.div`
  flex: 1;
  min-width: 0;
`;
const LogMsg = styled.div`
  font-size: 15px;
  font-weight: 500;
  color: ${THEME.text};
`;
const LogMeta = styled.div`
  font-size: 13px;
  color: ${THEME.muted};
  margin-top: 2px;
  ${pcOnly`font-size: 14px; color: ${PC.body};`}
`;

const ConditionRow = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 8px 0;
  border-bottom: 1px solid ${THEME.border};
  &:last-child { border-bottom: none; }
  /* PC — 라벨 칸(140) + 값 칸을 붙여서, 한 줄에 항목 2개 */
  .pc-mode && {
    grid-column: auto; display: grid; grid-template-columns: 140px minmax(0, 1fr); gap: 14px; align-items: start; justify-content: start;
    padding: 13px 0; border-bottom: none; border-top: 1px solid ${PC.line};
  }
  ${({ $wide }) => $wide && `.pc-mode && { grid-column: 1 / -1; }`}
`;

const ConditionLabel = styled.div`
  font-size: 15px;
  font-weight: 500;
  color: ${THEME.muted};
  ${pcOnly`font-weight: 700; color: ${PC.ink}; line-height: 24px;`}
`;

const ConditionValue = styled.div`
  font-size: 15px;
  font-weight: 500;
  color: ${THEME.text};
  text-align: right;
  ${pcOnly`text-align: left; font-size: 16px; line-height: 24px;`}
`;

const PhotoWrap = styled.div`
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  ${pcOnly`align-items: flex-start; gap: 12px;`}
`;

const PhotoNavRow = styled.div`
  display: flex;
  align-items: center;
  gap: 12px;
`;

const NavBtnInline = styled.button`
  background: ${THEME.background};
  border: 1px solid ${THEME.border};
  border-radius: 50%;
  width: 32px;
  height: 32px;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  &:active { opacity: 0.7; }
`;

const PhotoCounterInline = styled.div`
  font-size: 15px;
  color: ${THEME.muted};
  font-weight: 500;
`;

const MatchTag = styled.span`
  padding: 4px 10px;
  border-radius: 20px;
  font-size: 14px;
  font-weight: 500;
  background: ${THEME.background};
  color: ${THEME.textSecondary};
  ${pcOnly`padding: 7px 14px; border-radius: 0; border: 1px solid ${PC.line}; background: #fff; color: ${PC.ink}; font-size: 15px; font-weight: 700;`}
`;

const BottomSpacer = styled.div`
  height: 100px;
  ${pcOnly`display: none;`}
`;

const ActionRow = styled.div`
  display: flex;
  align-items: center;
  gap: 10px;
`;

const FixedBottom = styled.div`
  position: fixed;
  bottom: 0;
  left: 50%;
  transform: translateX(-50%);
  width: 100%;
  max-width: var(--app-max, 400px);
  background: ${THEME.surface};
  border-top: 1px solid ${THEME.border};
  padding: 12px 16px calc(12px + env(safe-area-inset-bottom, 0px));
  z-index: 900;
  box-sizing: border-box;
  /* PC — 바닥 고정 바가 아니라 오른쪽 고정(sticky) 패널. 버튼은 세로로 */
  ${pcOnly`
    position: sticky; top: 24px; bottom: auto; left: auto; transform: none; width: auto; max-width: none;
    border: 1px solid ${PC.line}; padding: 24px; z-index: 1;
    ${ActionRow} { flex-direction: column; align-items: stretch; gap: 10px; }
    ${ActionRow} + ${ActionRow} { margin-top: 10px; }
    ${ActionRow} > button { flex: none; width: 100%; min-width: 0; height: 50px; display: flex; align-items: center; justify-content: center; gap: 6px; }
  `}
`;

/* 지원 홈프로 상태 표기 (선정대기 / 미선정) */
const ApplyStatusLine = styled.div`
  font-size: 17px;
  color: ${(p) => (p.$muted ? THEME.muted : THEME.textSecondary)};
  margin-bottom: ${(p) => (p.$muted ? 0 : "10px")};
  text-align: center;
  b { color: ${(p) => (p.$muted ? THEME.muted : THEME.primary)}; font-weight: 700; }
  ${pcOnly`text-align: left; font-size: 16px; line-height: 1.5; color: ${PC.ink};`}
`;

const SmallBtn = styled.button`
  width: 48px;
  height: 48px;
  border-radius: 10px;
  border: 1.5px solid #D1D5DB;
  background: #fff;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  flex-shrink: 0;
  &:active {
    background: #F3F4F6;
  }
`;

const MainCTA = styled.button`
  flex: 1;
  height: 48px;
  border-radius: 10px;
  border: 1.5px solid #D1D5DB;
  background: #fff;
  color: #333;
  font-size: 18px;
  font-weight: 600;
  cursor: pointer;
  &:active {
    background: #F3F4F6;
  }
`;

const EmptyWrap = styled.div`
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 100px 20px;
`;

const EmptyText = styled.div`
  font-size: 17px;
  font-weight: 400;
  color: ${THEME.muted};
`;

const toastUp = keyframes`
  from { transform: translate(-50%, 10px); opacity: 0; }
  to { transform: translate(-50%, 0); opacity: 1; }
`;

const DetailToast = styled.div`
  position: fixed;
  bottom: 80px;
  left: 50%;
  transform: translateX(-50%);
  padding: 12px 24px;
  background: #333;
  color: #fff;
  font-size: 16px;
  font-weight: 400;
  border-radius: 10px;
  z-index: 9999;
  white-space: nowrap;
  animation: ${toastUp} 0.25s ease-out;
`;

/* ── 견적 목록 ── */
const QuoteSection = styled.div`
  margin: 12px 12px 0;
  background: ${THEME.surface};
  border-radius: 16px;
  padding: 20px 16px;
  box-shadow: ${THEME.cardShadow};
`;

const QuoteCard = styled.div`
  padding: 14px 0;
  border-bottom: 1px solid ${THEME.border};
  &:last-child { border-bottom: none; }
`;

const QuoteTop = styled.div`
  display: flex;
  align-items: center;
  gap: 10px;
`;

const QuoteAvatar = styled.img`
  width: 36px;
  height: 36px;
  border-radius: 50%;
  object-fit: cover;
  flex-shrink: 0;
`;

const QuoteAvatarPlaceholder = styled.div`
  width: 36px;
  height: 36px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
`;

const QuoteInfo = styled.div`
  flex: 1;
  min-width: 0;
`;

const QuoteNameRow = styled.div`
  display: flex;
  align-items: center;
  gap: 4px;
`;

const QuoteName = styled.div`
  font-size: 16px;
  font-weight: 600;
  color: ${THEME.text};
`;

const QuoteTime = styled.div`
  font-size: 13px;
  font-weight: 400;
  color: ${THEME.muted};
  margin-top: 2px;
`;

const QuotePrice = styled.div`
  font-size: 18px;
  font-weight: 700;
  color: ${THEME.primary};
  flex-shrink: 0;
`;

const QuoteMessage = styled.div`
  margin-top: 8px;
  font-size: 15px;
  font-weight: 400;
  color: ${THEME.textSecondary};
  line-height: 1.5;
`;

const QuoteBottom = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 10px;
`;

const QuoteAcceptBtn = styled.button`
  padding: 8px 20px;
  border: none;
  border-radius: 8px;
  background: ${THEME.button};
  color: #fff;
  font-size: 15px;
  font-weight: 600;
  font-family: inherit;
  cursor: pointer;
  &:active { opacity: 0.85; }
`;

const QuoteStatusBadge = styled.span`
  padding: 4px 10px;
  border-radius: 6px;
  font-size: 14px;
  font-weight: 500;
  background: ${({ $accepted }) => $accepted ? THEME.success : THEME.muted};
  color: #fff;
`;

/* ── 견적 바텀시트 ── */
const SheetOverlay = styled.div`
  position: fixed;
  top: 0;
  left: 50%;
  transform: translateX(-50%);
  width: 100%;
  max-width: var(--app-max, 400px);
  bottom: 0;
  background: rgba(0, 0, 0, 0.4);
  z-index: 9000;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  /* PC — 본문 단 전체를 덮고 가운데 대화상자로 */
  ${pcOnly`left: 0; transform: none; max-width: none; align-items: center;`}
`;

const SheetContent = styled.div`
  width: 100%;
  background: #fff;
  border-radius: 16px 16px 0 0;
  display: flex;
  flex-direction: column;
  animation: sheetUp 0.25s ease-out;
  @keyframes sheetUp {
    from { transform: translateY(100%); }
    to { transform: translateY(0); }
  }
  ${pcOnly`width: 540px; max-width: calc(100% - 48px); border-radius: 12px; animation: none; padding: 8px 10px 6px; box-sizing: border-box;`}
`;

const SheetHandle = styled.div`
  width: 40px;
  height: 4px;
  border-radius: 2px;
  background: ${THEME.border};
  margin: 10px auto 0;
  ${pcOnly`display: none;`}
`;

const SheetHeader = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 16px 10px;
`;

const SheetTitle = styled.div`
  font-size: 19px;
  font-weight: 600;
  color: ${THEME.text};
`;

const SheetCloseBtn = styled.button`
  background: none;
  border: none;
  padding: 4px;
  cursor: pointer;
  display: flex;
  align-items: center;
`;

const SheetBody = styled.div`
  padding: 0 16px 24px;
`;

const SheetLabel = styled.div`
  font-size: 16px;
  font-weight: 600;
  color: ${THEME.text};
  margin-bottom: 8px;
`;

const SheetInputRow = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
`;

const SheetInput = styled.input`
  flex: 1;
  padding: 12px 16px;
  border: 1.5px solid ${THEME.border};
  border-radius: 10px;
  font-size: 20px;
  font-weight: 600;
  font-family: inherit;
  color: ${THEME.text};
  outline: none;
  box-sizing: border-box;
  &:focus { border-color: ${THEME.primary}; }
  &::placeholder { color: ${THEME.muted}; font-weight: 400; }
`;

const SheetUnit = styled.span`
  font-size: 18px;
  font-weight: 400;
  color: ${THEME.text};
  flex-shrink: 0;
`;

const SheetHint = styled.div`
  font-size: 14px;
  font-weight: 400;
  color: ${THEME.muted};
  margin-top: 6px;
`;

const SheetTextarea = styled.textarea`
  width: 100%;
  padding: 12px 16px;
  border: 1.5px solid ${THEME.border};
  border-radius: 10px;
  font-size: 16px;
  font-family: inherit;
  color: ${THEME.text};
  outline: none;
  resize: none;
  box-sizing: border-box;
  &:focus { border-color: ${THEME.primary}; }
  &::placeholder { color: ${THEME.muted}; }
`;

const SheetCharCount = styled.div`
  text-align: right;
  font-size: 14px;
  font-weight: 400;
  color: ${THEME.muted};
  margin-top: 4px;
`;

const SheetSubmitBtn = styled.button`
  width: 100%;
  margin-top: 16px;
  padding: 14px;
  border: none;
  border-radius: 10px;
  background: ${THEME.button};
  color: #fff;
  font-size: 18px;
  font-weight: 600;
  font-family: inherit;
  cursor: pointer;
  &:active { opacity: 0.85; }
  &:disabled { opacity: 0.5; cursor: default; }
`;

/* ── 호출 유형별 CTA ── */
const PrimaryCTA = styled.button`
  flex: 1;
  height: 48px;
  border-radius: 10px;
  border: none;
  background: ${({ $locked }) => ($locked ? "#E5E7EB" : THEME.button)};
  color: ${({ $locked }) => ($locked ? THEME.muted : "#fff")};
  font-size: 18px;
  font-weight: 600;
  font-family: inherit;
  cursor: ${({ $locked }) => ($locked ? "not-allowed" : "pointer")};
  font-variant-numeric: tabular-nums;
  &:active { opacity: ${({ $locked }) => ($locked ? 1 : 0.85)}; }
  ${pcOnly`flex: 0 0 auto; min-width: 200px; padding: 0 26px; font-size: 16px; font-weight: 700;`}
`;

/* 차수 게이트 안내 (2차수 수락 대기) — 대표 지시 7/29 */
const TierGateNote = styled.div`
  font-size: 14px;
  color: ${THEME.textSecondary};
  text-align: center;
  margin-bottom: 8px;
`;

const ProfileHint = styled.div`
  font-size: 14px;
  color: ${THEME.primary};
  margin-top: 2px;
`;

const ContactRow = styled.div`
  display: flex;
  gap: 8px;
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid ${THEME.border};
  ${pcOnly`border-top: none; padding-top: 0; margin-top: 10px; padding-left: 46px;`}
`;

const ContactBtn = styled.button`
  flex: 1;
  height: 40px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border-radius: 10px;
  font-size: 16px;
  font-weight: 600;
  font-family: inherit;
  cursor: pointer;
  border: 1px solid ${({ $primary }) => ($primary ? THEME.button : THEME.border)};
  background: ${({ $primary }) => ($primary ? THEME.button : THEME.surface)};
  color: ${({ $primary }) => ($primary ? "#fff" : THEME.text)};
  &:active { opacity: 0.85; }
  ${pcOnly`flex: 0 0 140px; height: 42px; font-size: 15px; background: #fff; color: ${PC.ink}; border-color: ${PC.line};`}
`;

const AssignedNote = styled.div`
  flex: 1;
  height: 48px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 10px;
  background: ${THEME.background};
  color: ${THEME.muted};
  font-size: 16px;
  font-weight: 500;
`;

/* 돈 흐름 안내 문구 — 상태는 뱃지 없이 글씨 굵기·색으로만 */
const PayNote = styled.div`
  ${pcOnly`max-width: 760px;`}
  font-size: 15px;
  line-height: 1.55;
  color: ${({ $done, $warn }) => ($done ? "#15803d" : $warn ? THEME.danger : THEME.textSecondary)};
  font-weight: ${({ $done }) => ($done ? 700 : 400)};
  margin-top: 6px;
  word-break: keep-all;
`;
const ReceiptImg = styled.img`
  display: block;
  width: 120px;
  height: 120px;
  object-fit: cover;
  border: 1px solid #E5E7EB;
  border-radius: 10px;
  margin-top: 8px;
  cursor: pointer;
`;

/* 제목 · 이름 옆 [?] — 접수폼과 같은 모양 (대표 리뷰 11/22) */
const WithHelp = styled.span`
  display: inline-flex;
  align-items: center;
  gap: 6px;
`;
const HelpBtn = styled.button`
  width: 20px;
  height: 20px;
  flex-shrink: 0;
  border-radius: 50%;
  border: 1px solid ${THEME.primary};
  background: ${THEME.surface};
  color: ${THEME.primary};
  font-size: 14px;
  font-weight: 700;
  line-height: 1;
  padding: 0;
  cursor: pointer;
  font-family: inherit;
  &:active { background: ${THEME.primary}12; }
`;
const HelpOverlay = styled.div`
  position: fixed;
  inset: 0;
  background: rgba(0,0,0,0.45);
  z-index: 9100;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
`;
const HelpBox = styled.div`
  background: #fff;
  border-radius: 16px;
  width: 100%;
  max-width: 360px;
  max-height: 70vh;
  overflow-y: auto;
  padding: 20px;
`;
const HelpTitle = styled.div`
  font-size: 18px;
  font-weight: 700;
  color: ${THEME.text};
  margin-bottom: 14px;
`;
const HelpText = styled.div`
  font-size: 15px;
  color: ${THEME.text};
  line-height: 1.6;
  white-space: pre-line;
`;
const HelpItem = styled.div`
  padding: 10px 0;
  border-bottom: 1px solid ${THEME.border};
  &:last-of-type { border-bottom: none; }
`;
const HelpItemName = styled.div`
  font-size: 16px;
  font-weight: 700;
  color: ${THEME.primary};
  margin-bottom: 4px;
`;
const HelpItemDesc = styled.div`
  font-size: 15px;
  color: ${THEME.textSecondary};
  line-height: 1.55;
  white-space: pre-line;
`;
const HelpCloseBtn = styled.button`
  width: 100%;
  margin-top: 16px;
  padding: 12px;
  background: ${THEME.button};
  color: #fff;
  border: none;
  border-radius: 10px;
  font-size: 17px;
  font-weight: 600;
  cursor: pointer;
  font-family: inherit;
`;

/* 주소 + [주소 복사] — 주소는 줄바꿈으로 끝까지, 버튼은 그 아래 */
const AddrCopyWrap = styled.div`
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 6px;
  span { word-break: keep-all; overflow-wrap: anywhere; }
  ${pcOnly`align-items: flex-start;`}
`;
const AddrCopyBtn = styled.button`
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 36px;
  padding: 0 12px;
  border: 1px solid #D1D5DB;
  border-radius: 8px;
  background: #fff;
  color: ${THEME.text};
  font-size: 14px;
  font-weight: 500;
  font-family: inherit;
  cursor: pointer;
  white-space: nowrap;
  &:active { background: #F3F4F6; }
`;

/* 운영자 숨김 안내 — 글씨로만 */
const AdminHiddenNote = styled.div`
  margin-top: 8px;
  font-size: 15px;
  font-weight: 700;
  line-height: 1.5;
  color: ${THEME.danger};
  word-break: keep-all;
`;

/* 대기 확인 창 */
const WaitText = styled.div`
  padding: 4px 16px 18px;
  font-size: 16px;
  line-height: 1.6;
  color: ${THEME.text};
  white-space: pre-line;
  word-break: keep-all;
`;
const WaitBtnRow = styled.div`
  display: flex;
  gap: 10px;
  padding: 0 16px;
`;
const WaitCloseBtn = styled.button`
  flex: 1;
  padding: 14px;
  border: 1px solid #D1D5DB;
  border-radius: 10px;
  background: #fff;
  color: ${THEME.text};
  font-size: 17px;
  font-weight: 600;
  font-family: inherit;
  cursor: pointer;
  &:active { background: #F3F4F6; }
`;
const WaitOkBtn = styled.button`
  flex: 1;
  padding: 14px;
  border: none;
  border-radius: 10px;
  background: ${THEME.button};
  color: #fff;
  font-size: 17px;
  font-weight: 600;
  font-family: inherit;
  cursor: pointer;
  &:active { opacity: 0.85; }
`;

const OutlinedBtn = styled.button`
  flex: 1;
  height: 48px;
  border-radius: 10px;
  border: 1.5px solid ${({ $danger }) => $danger ? THEME.danger : "#D1D5DB"};
  background: #fff;
  color: ${({ $danger }) => $danger ? THEME.danger : "#333"};
  font-size: 17px;
  font-weight: 600;
  font-family: inherit;
  cursor: pointer;
  &:active { background: #F3F4F6; }
  ${pcOnly`flex: 0 0 auto; min-width: 160px; padding: 0 22px; font-size: 16px; border-width: 1px; color: ${PC.ink}; display: inline-flex; align-items: center; justify-content: center; gap: 6px;`}
  ${({ $danger }) => $danger && pcOnly`color: ${THEME.danger};`}
`;

/* ── 지원자 목록 ── */
const ApplicantCard = styled.div`
  padding: 14px 0;
  border-bottom: 1px solid ${THEME.border};
  &:last-child { border-bottom: none; }
  ${({ $pick }) => $pick === "on" ? `
    padding: 14px 12px; margin: 8px 0;
    border: 1.5px solid ${THEME.primary}; border-radius: 8px;
    &:last-child { border-bottom: 1.5px solid ${THEME.primary}; }
  ` : ""}
  ${({ $pick }) => $pick === "off" ? "opacity: 0.45;" : ""}
`;

const ApplicantTop = styled.div`
  display: flex;
  align-items: center;
  gap: 10px;
`;

const ApplicantInfo = styled.div`
  flex: 1;
  min-width: 0;
`;

const ApplicantName = styled.div`
  font-size: 16px;
  font-weight: 600;
  color: ${THEME.text};
`;

const ApplicantIntro = styled.div`
  font-size: 14px;
  font-weight: 400;
  color: ${THEME.muted};
  margin-top: 2px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  ${pcOnly`white-space: normal; overflow: visible; text-overflow: clip; font-size: 15px; color: ${PC.body}; line-height: 1.5;`}
`;

const SelectProBtn = styled.button`
  padding: 8px 16px;
  border: none;
  border-radius: 8px;
  background: ${THEME.logoPurple};
  color: #fff;
  font-size: 15px;
  font-weight: 600;
  font-family: inherit;
  cursor: pointer;
  flex-shrink: 0;
  &:active { opacity: 0.85; }
`;

/* ── 취소 사유 모달 ── */
const CancelSheet = styled.div`
  width: 100%;
  background: #fff;
  border-radius: 16px 16px 0 0;
  padding-bottom: calc(16px + env(safe-area-inset-bottom, 0px));
  animation: sheetUp 0.25s ease-out;
  @keyframes sheetUp {
    from { transform: translateY(100%); }
    to { transform: translateY(0); }
  }
  ${pcOnly`width: 500px; max-width: calc(100% - 48px); border-radius: 12px; animation: none; padding: 8px 10px 26px; box-sizing: border-box;`}
`;

const CancelOptions = styled.div`
  padding: 8px 16px 16px;
`;

const CancelOption = styled.div`
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px 0;
  cursor: pointer;
  border-bottom: 1px solid ${THEME.border};
  &:last-child { border-bottom: none; }
`;

const CancelRadio = styled.div`
  width: 20px;
  height: 20px;
  border-radius: 50%;
  border: 2px solid ${({ $selected }) => $selected ? THEME.button : "#D1D5DB"};
  background: ${({ $selected }) => $selected ? THEME.button : "#fff"};
  flex-shrink: 0;
  position: relative;
  &::after {
    content: "";
    display: ${({ $selected }) => $selected ? "block" : "none"};
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: #fff;
    position: absolute;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
  }
`;

const CancelLabel = styled.div`
  font-size: 17px;
  font-weight: 500;
  color: ${THEME.text};
`;

const CancelConfirmBtn = styled.button`
  width: calc(100% - 32px);
  margin: 0 16px;
  padding: 14px;
  border: none;
  border-radius: 10px;
  background: ${THEME.button};
  color: #fff;
  font-size: 18px;
  font-weight: 600;
  font-family: inherit;
  cursor: pointer;
  &:active { opacity: 0.85; }
  &:disabled { opacity: 0.5; cursor: default; }
`;
