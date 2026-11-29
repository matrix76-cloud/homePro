/* eslint-disable */
/**
 * 고객용 결제링크 화면 /pg/:id — 로그인 없이 연다 (대표 리뷰 9/17)
 *  사업자가 보낸 결제 요청을 보여 주고, [카드로 결제하기]로 토스페이먼츠 카드 결제창을 연다 (2026-10-14 연결).
 *  결제가 끝나면 토스가 이 화면으로 paymentKey·orderId·amount 를 붙여 돌려보내고, 여기서 서버 승인(payLinkConfirm)을 한 번 요청한다.
 *  서버가 승인한 뒤 요청 문서를 paid 로 바꾼다. 분배(홈프로 정산계좌 → 사업자)는 아직 없다.
 *
 *  오더 소개수수료 카드 결제도 이 화면을 쓴다 (대표 리뷰 2026-11-27) — 요청 문서에 referralOrder:true 가 있으면
 *  글을 소개수수료에 맞게 바꾸고, 결제가 끝나면(또는 그만두려면) 오더 상세로 돌아가는 버튼을 둔다.
 *  이 경우 서버가 승인과 함께 그 오더의 소개수수료를 입금 확인 완료로 바꾼다.
 *
 *  사업자도구 '결제링크 보내기 / 조회' 개편 (대표 리뷰 2026-11-28) — 받는 분 안내 글 · 결제 항목명 · 취소·환불 안내 ·
 *  유효기간 · 문의처(사업자 번호) · 결제 뒤 영수증 버튼. 유효기간이 지난 링크는 결제 버튼 대신 안내를 보여 준다(서버도 막는다).
 */
import React, { useEffect, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import styled from "styled-components";
import { THEME } from "../../config/homeproConfig";
import { getPgRequest, PG_KIND, isPgExpired, pgLocalPhone } from "../../service/PgPaymentService";
import { requestPayLinkPayment, confirmPayLinkPayment } from "../../service/payService";
import { TOSS_LINK_CLIENT_KEY, TOSS_FAIL_REASON } from "../../utility/tossConfig";

const PgLinkPage = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const [r, setR] = useState(undefined);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [params, setParams] = useSearchParams();
  const once = useRef(false);

  const load = () => getPgRequest(id).then(setR).catch(() => setR(null));

  useEffect(() => {
    const paymentKey = params.get("paymentKey");
    const orderId = params.get("orderId");
    const amount = params.get("amount");
    // 토스 결제창에서 돌아온 경우 — 승인을 한 번만 요청하고 주소의 결제 값은 지운다(새로고침으로 다시 부르지 않게)
    if (paymentKey && orderId && amount) {
      if (once.current) return;
      once.current = true;
      setBusy(true);
      setNotice("결제를 확인하고 있습니다. 이 화면을 닫지 마세요.");
      confirmPayLinkPayment({ paymentKey, orderId, amount })
        .then(() => setNotice(""))
        .catch((e) => setNotice(e?.message || "결제를 마치지 못했습니다."))
        .finally(() => { setBusy(false); setParams({}, { replace: true }); load(); });
      return;
    }
    if (params.get("fail")) {
      const code = params.get("code");
      setNotice(TOSS_FAIL_REASON[code] || params.get("message") || "결제를 마치지 못했습니다. 다시 시도해 주세요.");
      setParams({}, { replace: true });
    }
    load();
    // eslint-disable-next-line
  }, [id]);

  const pay = async () => {
    if (busy) return;
    setBusy(true); setNotice("");
    try { await requestPayLinkPayment(id); }
    catch (e) {
      // 결제창을 닫은 것은 오류로 보이지 않게
      if (e?.code !== "USER_CANCEL" && e?.code !== "PAY_PROCESS_CANCELED") setNotice(e?.message || "결제창을 열지 못했습니다. 잠시 후 다시 시도해 주세요.");
    } finally { setBusy(false); }
  };

  const body = () => {
    if (r === undefined) return <Msg>불러오는 중...</Msg>;
    if (!r || r.status === "requested") return <Msg>결제 요청을 찾을 수 없습니다. 링크를 다시 확인해 주세요.</Msg>;
    // 오더 소개수수료 카드 결제 — 수락자가 접수자에게 내는 돈 (대표 리뷰 11/27)
    const isReferralOrder = r.referralOrder === true && !!r.orderId;
    const backToOrder = () => navigate(`/order/detail/${r.orderId}`, { replace: true });
    if (r.status === "canceled") {
      return isReferralOrder ? (
        <>
          <Msg>취소된 결제 요청입니다. 오더 화면에서 다시 시도해 주세요.</Msg>
          <BackBtn type="button" onClick={backToOrder}>오더로 돌아가기</BackBtn>
        </>
      ) : <Msg>사업자가 취소한 결제 요청입니다.</Msg>;
    }
    const done = r.status === "paid";
    const expired = isPgExpired(r);
    const expireAt = r.expiresAt?.toDate ? r.expiresAt.toDate() : null;
    const tel = pgLocalPhone(r.sellerPhone);
    const telText = tel.length === 11 ? `${tel.slice(0, 3)}-${tel.slice(3, 7)}-${tel.slice(7)}` : tel;
    return (
      <>
        <Seller>{isReferralOrder ? "소개수수료 결제" : (r.sellerName || "홈프로 사업자")}</Seller>
        <Sub>{isReferralOrder ? `${r.sellerName || "접수자"}님에게 보내는 소개수수료입니다` : "결제를 요청했습니다"}</Sub>
        <Box>
          <Row><K>{isReferralOrder ? "결제 내용" : "결제 항목"}</K><V>{r.itemName || r.memo || r.orderTitle || PG_KIND[r.kind]?.label}</V></Row>
          {!isReferralOrder && r.itemName && r.memo ? <Row><K>메모</K><V>{r.memo}</V></Row> : null}
          {isReferralOrder ? (
            <>
              <Row><K>받는 분</K><V>{r.sellerName || "접수자"}</V></Row>
              <Row><K>결제하는 분</K><V>{r.customerName}</V></Row>
            </>
          ) : (
            <Row><K>결제하실 분</K><V>{r.customerName}</V></Row>
          )}
          {r.workDate && <Row><K>작업 날짜</K><V>{r.workDate}</V></Row>}
          {!isReferralOrder && !done && expireAt && <Row><K>유효기간</K><V>{expireAt.getMonth() + 1}월 {expireAt.getDate()}일까지</V></Row>}
          {!isReferralOrder && telText && <Row><K>문의</K><V><a href={`tel:${tel}`} style={{ color: "inherit" }}>{r.sellerName || "담당 사업자"} {telText}</a></V></Row>}
          <Row $last><K>결제 금액</K><Amount>{Number(r.amount).toLocaleString()}원</Amount></Row>
        </Box>
        {!isReferralOrder && r.refundNote && (
          <Guide>
            <GuideTitle>취소 · 환불 안내</GuideTitle>
            <GuideText>{r.refundNote}</GuideText>
          </Guide>
        )}
        {done ? (
          <>
            {r.settleStatus === "refunded"
              ? <DoneText style={{ color: THEME.text }}>결제가 취소되었습니다. 카드사에 따라 반영까지 며칠 걸릴 수 있습니다.</DoneText>
              : <DoneText>{isReferralOrder ? "결제가 완료되었습니다. 소개수수료 입금 확인까지 끝났습니다." : "결제가 완료되었습니다."}</DoneText>}
            {r.receiptUrl && <BackBtn type="button" onClick={() => window.open(r.receiptUrl, "_blank")}>영수증(매출전표) 보기</BackBtn>}
          </>
        ) : expired ? (
          <Msg style={{ padding: "28px 0 8px" }}>유효기간이 지난 결제 링크입니다. 보내신 분께 새 링크를 요청해 주세요.</Msg>
        ) : (
          <PayBtn type="button" onClick={pay} disabled={busy}>
            {busy ? "잠시만 기다려 주세요" : "카드로 결제하기"}
          </PayBtn>
        )}
        {notice && <Notice>{notice}</Notice>}
        {!done && !expired && String(TOSS_LINK_CLIENT_KEY).startsWith("test_") && <Notice>지금은 테스트 결제입니다. 실제로 돈이 빠지지 않습니다.</Notice>}
        {/* 소개수수료 결제는 오더에서 들어온 화면이라 돌아갈 길을 둔다 — 결제 뒤에는 주 버튼, 결제 전에는 테두리 버튼 */}
        {isReferralOrder && !busy && (
          done
            ? <PayBtn type="button" onClick={backToOrder}>오더로 돌아가기</PayBtn>
            : <BackBtn type="button" onClick={backToOrder}>오더로 돌아가기</BackBtn>
        )}
        {/* 결제 링크는 어디서 만들었든 PG → 홈프로 정산계좌 → 사업자에게 분배 (형 확정 2026-10-13) */}
        {isReferralOrder ? (
          <Foot>결제된 소개수수료는 홈프로를 거쳐 접수자의 정산계좌로 정산됩니다. 결제가 끝나면 접수자 확인 없이 입금 확인까지 자동으로 처리됩니다.</Foot>
        ) : (
          /* 받는 분 안내 — 대표가 준 글 그대로 (리뷰 11/28) */
          <Guide style={{ marginTop: 24 }}>
            <GuideTitle>작업대금 결제 링크 안내</GuideTitle>
            <GuideText>본 결제 링크는 홈프로(HomePro) 결제 시스템을 통해 발송된 작업대금 결제 페이지로 연결됩니다.</GuideText>
            <GuideText>링크 접속 후 신용·체크카드 및 간편결제로 결제하실 수 있으며, 결제 완료 시 영수증(매출전표) 확인이 가능합니다.</GuideText>
            <GuideText>작업 내역이나 결제 금액에 문의가 있으신 경우 안내된 작업 항목을 확인하신 뒤 담당 사업자에 문의해 주세요.</GuideText>
          </Guide>
        )}
      </>
    );
  };

  return (
    <Page>
      <Inner>
        <Brand>홈프로 결제</Brand>
        {body()}
      </Inner>
    </Page>
  );
};

export default PgLinkPage;

const Page = styled.div` min-height: 100vh; background: ${THEME.background}; `;
const Inner = styled.div` max-width: var(--app-max, 400px); margin: 0 auto; padding: 28px 20px 48px; box-sizing: border-box; `;
const Brand = styled.div` font-size: 16px; font-weight: 700; color: ${THEME.primary}; margin-bottom: 28px; `;
const Seller = styled.div` font-size: 23px; font-weight: 700; color: ${THEME.text}; word-break: keep-all; `;
const Sub = styled.div` font-size: 16px; color: ${THEME.textSecondary}; margin: 4px 0 20px; `;
const Box = styled.div` background: #fff; border: 1px solid #d9dde3; border-radius: 12px; padding: 4px 16px; `;
const Row = styled.div` display: flex; justify-content: space-between; gap: 12px; padding: 14px 0; border-bottom: ${({ $last }) => ($last ? "none" : "1px solid #eceef2")}; `;
const K = styled.div` font-size: 15px; color: ${THEME.textSecondary}; flex-shrink: 0; `;
const V = styled.div` font-size: 15px; font-weight: 600; color: ${THEME.text}; text-align: right; word-break: keep-all; `;
const Amount = styled.div` font-size: 20px; font-weight: 700; color: ${THEME.text}; `;
const PayBtn = styled.button`
  width: 100%; min-height: 56px; margin-top: 20px; border: none; border-radius: 10px; background: ${THEME.button}; color: #fff;
  font-size: 17px; font-weight: 700; font-family: inherit; cursor: pointer;
  &:disabled { opacity: 0.6; cursor: default; }
`;
const BackBtn = styled.button`
  width: 100%; min-height: 52px; margin-top: 12px; border: 1px solid #d9dde3; border-radius: 10px; background: #fff; color: ${THEME.text};
  font-size: 16px; font-weight: 500; font-family: inherit; cursor: pointer;
`;
const Notice = styled.div` margin-top: 12px; font-size: 15px; color: ${THEME.text}; line-height: 1.5; text-align: center; word-break: keep-all; `;
const DoneText = styled.div` margin-top: 20px; font-size: 17px; font-weight: 700; color: #15803d; text-align: center; `;
const Msg = styled.div` padding: 60px 0; font-size: 16px; color: ${THEME.text}; text-align: center; word-break: keep-all; `;
const Guide = styled.div` margin-top: 16px; padding: 14px 16px; background: #fff; border: 1px solid #d9dde3; border-radius: 12px; `;
const GuideTitle = styled.div` font-size: 15px; font-weight: 700; color: ${THEME.text}; margin-bottom: 6px; `;
const GuideText = styled.div` font-size: 14px; line-height: 1.6; color: ${THEME.textSecondary}; word-break: keep-all; white-space: pre-wrap; & + & { margin-top: 6px; } `;
const Foot = styled.div` margin-top: 24px; font-size: 13px; line-height: 1.55; color: ${THEME.textSecondary}; word-break: keep-all; `;
