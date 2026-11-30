/**
 * 전자세금계산서 받을 정보 (대표 리뷰 2026-11-30)
 *
 *  PG 결제·정산 수수료(3.5%)에 대해 홈프로 명의로 매월 전자세금계산서를 발행하려면 받는 쪽(작업자 사업자)의
 *  사업자등록번호 · 상호 · 대표자 · 세금계산서 이메일 · 주소 · 업태가 있어야 한다.
 *  회원 문서 users/{uid}.taxInvoice 에 한 묶음으로 둔다.
 *  받는 곳 두 군데: 비즈프로필 '정산계좌 등록' 아래 칸(기본) · 결제링크 보내기 처음 들어갈 때 비어 있으면 입력창(누락 보완).
 */
export const TAX_FIELDS = [
  { key: "bizNo", label: "사업자등록번호", placeholder: "000-00-00000", inputMode: "numeric" },
  { key: "company", label: "상호", placeholder: "사업자등록증의 상호" },
  { key: "ceo", label: "대표자", placeholder: "대표자 이름" },
  { key: "email", label: "세금계산서 이메일", placeholder: "example@company.com", inputMode: "email", type: "email" },
  { key: "address", label: "사업장 주소", placeholder: "사업자등록증의 사업장 주소", wide: true },
  { key: "bizType", label: "업태", placeholder: "예: 건설업, 서비스업" },
];

export const TAX_INVOICE_NOTICE =
  "PG 안전결제·정산 이용 시 공제되는 결제·정산 수수료(3.5%, VAT 포함)에 대해 매월 합산 전자세금계산서가 발행됩니다. 등록하신 이메일 주소로 매월 초(익월 10일 이내) 홈프로 명의 전자세금계산서가 자동 발송되오니, 실제 세무 처리에 사용하시는 이메일을 정확히 입력해 주세요.";

/** 사업자등록번호 숫자 10자리 → 000-00-00000 */
export const fmtBizNo = (v) => {
  const d = String(v || "").replace(/\D/g, "").slice(0, 10);
  if (d.length <= 3) return d;
  if (d.length <= 5) return `${d.slice(0, 3)}-${d.slice(3)}`;
  return `${d.slice(0, 3)}-${d.slice(3, 5)}-${d.slice(5)}`;
};

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** 회원 문서에서 입력칸 처음 값 — 저장된 값이 없으면 상호는 업체명에서 가져온다 */
export const taxInvoiceOf = (u) => {
  const t = u?.taxInvoice || {};
  return {
    bizNo: t.bizNo || "",
    company: t.company || u?.bizName || u?.companyName || "",
    ceo: t.ceo || "",
    email: t.email || "",
    address: t.address || "",
    bizType: t.bizType || "",
  };
};

/** 빠진 칸 이름들 (다 찼으면 빈 배열) */
export const taxInvoiceMissing = (t) => {
  const out = [];
  for (const f of TAX_FIELDS) if (!String(t?.[f.key] || "").trim()) out.push(f.label);
  if (t?.bizNo && String(t.bizNo).replace(/\D/g, "").length !== 10 && !out.includes("사업자등록번호")) out.push("사업자등록번호(10자리)");
  if (t?.email && !EMAIL_RE.test(String(t.email).trim()) && !out.includes("세금계산서 이메일")) out.push("세금계산서 이메일(형식)");
  return out;
};
