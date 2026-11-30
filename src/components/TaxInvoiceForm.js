/**
 * 전자세금계산서 받을 정보 입력 묶음 (대표 리뷰 2026-11-30)
 *  비즈프로필 '정산계좌 등록' 아래 칸과 결제링크 보내기의 입력창에서 같이 쓴다.
 *  저장: users/{uid}.taxInvoice = { bizNo, company, ceo, email, address, bizType, updatedAt }
 */
import React, { useState } from "react";
import styled from "styled-components";
import { THEME } from "../config/homeproConfig";
import { TAX_FIELDS, TAX_INVOICE_NOTICE, fmtBizNo, taxInvoiceOf, taxInvoiceMissing } from "../config/taxInvoice";
import { upsertUserProfile } from "../service/UserProfileService";

const TaxInvoiceForm = ({ uid, profile, onSaved, saveLabel = "세금계산서 정보 저장", showNotice = true }) => {
  const [t, setT] = useState(() => taxInvoiceOf(profile));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const set = (k, v) => setT((x) => ({ ...x, [k]: k === "bizNo" ? fmtBizNo(v) : v }));

  const save = async () => {
    if (!uid || busy) return;
    const clean = Object.fromEntries(Object.entries(t).map(([k, v]) => [k, String(v || "").trim()]));
    const missing = taxInvoiceMissing(clean);
    if (missing.length) { setErr(`${missing.join(", ")}을(를) 확인해 주세요`); return; }
    setErr("");
    setBusy(true);
    try {
      const taxInvoice = { ...clean, updatedAt: new Date().toISOString() };
      await upsertUserProfile(uid, { taxInvoice });
      onSaved && onSaved(taxInvoice);
    } catch (e) {
      setErr("저장하지 못했습니다: " + (e.message || e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      {showNotice && <Notice>{TAX_INVOICE_NOTICE}</Notice>}
      <Grid>
        {TAX_FIELDS.map((f) => (
          <Field key={f.key} $wide={f.wide}>
            <Label>{f.label}</Label>
            <Input
              type={f.type || "text"}
              inputMode={f.inputMode}
              value={t[f.key]}
              placeholder={f.placeholder}
              onChange={(e) => set(f.key, e.target.value)}
            />
          </Field>
        ))}
      </Grid>
      {err && <Err>{err}</Err>}
      <SaveBtn type="button" onClick={save} disabled={busy}>{busy ? "저장 중..." : saveLabel}</SaveBtn>
    </div>
  );
};

export default TaxInvoiceForm;

const Notice = styled.div`
  font-size: 14px; line-height: 1.6; color: ${THEME.textSecondary};
  background: ${THEME.background}; border: 1px solid #d9dde3; border-radius: 10px;
  padding: 12px 14px; margin-bottom: 16px; word-break: keep-all;
`;
const Grid = styled.div`
  display: grid; grid-template-columns: 1fr; gap: 14px;
  @media (min-width: 900px) { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 20px 22px; }
`;
const Field = styled.div`
  min-width: 0;
  @media (min-width: 900px) { ${({ $wide }) => ($wide ? "grid-column: span 2;" : "")} }
`;
const Label = styled.div` font-size: 14px; font-weight: 600; color: ${THEME.text}; margin-bottom: 8px; `;
const Input = styled.input`
  width: 100%; box-sizing: border-box; height: 48px; padding: 0 12px;
  border: 1px solid #d9dde3; border-radius: 10px; font-size: 16px; font-family: inherit;
  color: ${THEME.text}; background: #fff; outline: none;
  &:focus { border-color: ${THEME.primary}; }
`;
const Err = styled.div` font-size: 14px; color: ${THEME.danger}; margin-top: 12px; `;
const SaveBtn = styled.button`
  width: 100%; height: 50px; margin-top: 16px; border: none; border-radius: 10px;
  background: ${THEME.primary}; color: #fff; font-size: 16px; font-weight: 600; font-family: inherit; cursor: pointer;
  &:disabled { opacity: 0.6; cursor: default; }
`;
