/**
 * PG 결제·정산 수수료 (대표 리뷰 2026-11-28)
 *
 *  홈프로 결제(결제링크 · 소개수수료 카드 결제)로 받은 돈은 결제 수단과 상관없이 단일 요율 3.5%(VAT 포함)를 공제하고 정산한다.
 *  PG사 원가(카드 · 계좌이체 등 수단별로 다름)와의 차액은 홈프로 매출이고, 공제한 수수료 전액에 대해 홈프로 명의로
 *  세금계산서를 발행한다(매월). 그래서 화면 · 정산 내역의 이름을 'PG 결제·정산 수수료'로 통일한다.
 *
 *  원 단위 기준: 수수료 = 결제 금액 × 3.5% 를 원 단위 반올림, 정산 입금액 = 결제 금액 − 수수료.
 *               수수료의 공급가 = 수수료 ÷ 1.1 을 원 단위 반올림, 부가세 = 수수료 − 공급가. (10만원 → 3,500 = 3,182 + 318)
 *  서버 functions/payLink.js 의 FEE_RATE 와 같은 값으로 둔다.
 */
export const PG_FEE_RATE = 3.5;
export const PG_FEE_NAME = "PG 결제·정산 수수료";
export const PG_FEE_LABEL = `${PG_FEE_NAME} ${PG_FEE_RATE}%(VAT 포함)`;

/** 오더 등록 · 결제링크 화면 고지 문구 (대표가 준 글 그대로) */
export const PG_FEE_NOTICE = `오더 매칭 수수료는 0원이며, PG 안전결제·정산 이용 시 결제 금액의 ${PG_FEE_RATE}%(VAT 포함)가 결제·정산 수수료로 공제된 후 등록된 계좌로 정산 입금됩니다. (공제 수수료에 대해서는 매월 전자세금계산서가 발행됩니다.)`;

/** 결제 금액 → 수수료 · 정산 입금액 · 수수료의 공급가/부가세 */
export const pgSettle = (amount, rate = PG_FEE_RATE) => {
  const a = Math.round(Number(amount) || 0);
  const fee = Math.round((a * rate) / 100);
  const supply = Math.round(fee / 1.1);
  return { amount: a, fee, settle: a - fee, supply, vat: fee - supply, rate };
};

/**
 * 결제 요청 문서의 돈 — 문서에 적힌 수수료 값이 있으면 그 값(서버가 결제 승인 때 적는다), 없으면 지금 요율로 계산.
 * legacyNoFee: 수수료 규칙이 생기기 전에 결제된 작업대금 링크(값이 없다)는 수수료 없이 본다.
 */
export const pgMoneyOf = (r, { legacyNoFee = false } = {}) => {
  const amount = Math.round(Number(r?.amount) || 0);
  if (r?.feeAmount != null && r?.settleAmount != null) {
    const fee = Number(r.feeAmount) || 0;
    const supply = Math.round(fee / 1.1);
    return { amount, fee, settle: Number(r.settleAmount) || 0, supply, vat: fee - supply, rate: Number(r.feeRate) || PG_FEE_RATE };
  }
  if (legacyNoFee && r?.status === "paid" && r?.referralOrder !== true && r?.kind !== "referral") {
    return { amount, fee: null, settle: amount, supply: null, vat: null, rate: null };
  }
  return pgSettle(amount);
};

/** 정산 내역서 네 줄 — 총 결제 금액 / 매칭·중개 수수료 0원 / PG 결제·정산 수수료 / 최종 정산 입금액 */
export const pgSettleLines = (m) => [
  { k: "총 결제 금액", v: `${m.amount.toLocaleString()}원` },
  { k: "매칭·중개 수수료", v: "0원" },
  { k: `${PG_FEE_NAME} (${m.rate ?? PG_FEE_RATE}%, VAT 포함)`, v: m.fee == null ? "-" : `-${m.fee.toLocaleString()}원`, note: "홈프로 세금계산서 발행 대상" },
  { k: "최종 정산 입금액", v: `${m.settle.toLocaleString()}원`, strong: true },
];
