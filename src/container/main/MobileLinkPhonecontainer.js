/* eslint-disable */
import React, { useContext, useEffect, useMemo, useRef, useState } from "react";
import styled from "styled-components";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import { initUserDoc } from "../../service/UserProfileService";
import { getLastSocialProvider } from "../../service/AuthService";
import {
    toE164KR,
    requestPhoneCode,
    verifyPhoneCode,
    linkPhoneToAccount,
    phoneAuthErrorMessage,
} from "../../service/recoveryService";
import { UserContext } from "../../context/User";
import { THEME } from "../../config/homeproConfig";

const TEST_RANGE_START = "01062141000";
const TEST_RANGE_END = "01062142000";

const onlyDigits = (s = "") => (s || "").replace(/\D+/g, "");
const leftPad11 = (d = "") => String(d || "").padStart(11, "0");
const inTestRange = (rawDigits = "") => {
    const d = leftPad11(onlyDigits(rawDigits));
    return d >= TEST_RANGE_START && d <= TEST_RANGE_END;
};
const formatKRPhone = (raw) => {
    let d = onlyDigits(raw);
    if (d.startsWith("82")) d = "0" + d.slice(2);
    if (d.length >= 11) return `${d.slice(0, 3)}-${d.slice(3, 7)}-${d.slice(7, 11)}`;
    if (d.length >= 10)
        return d.startsWith("02")
            ? `${d.slice(0, 2)}-${d.slice(2, 6)}-${d.slice(6, 10)}`
            : `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6, 10)}`;
    if (d.length > 7) return `${d.slice(0, 3)}-${d.slice(3, 7)}-${d.slice(7)}`;
    if (d.length > 3) return `${d.slice(0, 3)}-${d.slice(3)}`;
    return d;
};

export default function MobileLinkPhonecontainer() {
    const nav = useNavigate();
    const { dispatch } = useContext(UserContext);
    const { currentUser, refreshUser, logout } = useAuth();

    const uid = currentUser?.uid || "";
    const [busy, setBusy] = useState(false);

    const [phone, setPhone] = useState("");
    const [codeInput, setCodeInput] = useState("");
    const [sentToE164, setSentToE164] = useState("");
    const [codeSent, setCodeSent] = useState(false);
    const [phoneVerified, setPhoneVerified] = useState(false);
    const [verificationToken, setVerificationToken] = useState(""); // 서버 인증 완료 증표
    const [secondsLeft, setSecondsLeft] = useState(0);
    const [otpBusy, setOtpBusy] = useState(false);

    const digits = useMemo(() => onlyDigits(phone), [phone]);

    useEffect(() => {
        if (!currentUser?.uid) {
            nav("/MobileLogin", { replace: true });
        }
    }, [currentUser, nav]);

    const resetOtpState = () => {
        setCodeInput("");
        setSentToE164("");
        setCodeSent(false);
        setPhoneVerified(false);
        setVerificationToken("");
        setSecondsLeft(0);
    };

    const handlePhoneChange = (v) => {
        const d = onlyDigits(v).slice(0, 11);
        setPhone(formatKRPhone(d));
        resetOtpState();
    };

    useEffect(() => {
        if (secondsLeft <= 0) return;
        const t = setTimeout(() => setSecondsLeft((s) => s - 1), 1000);
        return () => clearTimeout(t);
    }, [secondsLeft]);

    const canSendOtp = useMemo(() => {
        const d = onlyDigits(phone);
        return (d.length === 10 || d.length === 11) && !otpBusy && !busy && secondsLeft <= 0;
    }, [phone, otpBusy, busy, secondsLeft]);

    const canVerifyOtp = useMemo(() => {
        return codeSent && !phoneVerified && codeInput.trim().length === 6 && !otpBusy && !busy;
    }, [codeSent, phoneVerified, codeInput, otpBusy, busy]);

    // 인증번호 입력 다이얼로그 (대표 9/16 리뷰) — 전송하면 6칸 입력창이 바로 뜬다
    const [otpOpen, setOtpOpen] = useState(false);
    const otpRefs = useRef([]);
    const otpDigits = codeInput.padEnd(6, " ").slice(0, 6).split("");

    const setOtpDigit = (idx, ch) => {
        const cur = codeInput.padEnd(6, " ").slice(0, 6).split("");
        cur[idx] = ch || " ";
        setCodeInput(onlyDigits(cur.join("")).slice(0, 6));
        if (ch && idx < 5) otpRefs.current[idx + 1]?.focus();
    };

    const handleOtpKeyDown = (idx, e) => {
        if (e.key === "Backspace" && !otpDigits[idx].trim() && idx > 0) {
            otpRefs.current[idx - 1]?.focus();
        }
    };

    const handleOtpPaste = (e) => {
        const text = onlyDigits(e.clipboardData?.getData("text") || "").slice(0, 6);
        if (!text) return;
        e.preventDefault();
        setCodeInput(text);
        otpRefs.current[Math.min(text.length, 5)]?.focus();
    };

    // 6자리가 채워지면 바로 확인 (대표 9/16 리뷰)
    useEffect(() => {
        if (!otpOpen || codeInput.length !== 6 || otpBusy || phoneVerified) return;
        handleVerifyOtp();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [codeInput, otpOpen]);

    // 인증번호 요청 — 코드 생성·발송은 서버가 한다
    const handleSendOtp = async () => {
        if (!canSendOtp) return;
        setOtpBusy(true);
        try {
            const e164 = toE164KR(phone);
            const res = await requestPhoneCode(e164);
            setSentToE164(e164);
            setCodeSent(true);
            setPhoneVerified(false);
            setVerificationToken("");
            setCodeInput("");
            setSecondsLeft(res?.resendAfterSec || 30);
            setOtpOpen(true);
            setTimeout(() => otpRefs.current[0]?.focus(), 50);
        } catch (err) {
            window.alert(phoneAuthErrorMessage(err));
        } finally {
            setOtpBusy(false);
        }
    };

    // 인증번호 검증 — 대조도 서버가 한다. 성공 시 짧은 수명의 토큰을 받는다.
    const handleVerifyOtp = async () => {
        if (!canVerifyOtp) return;
        setOtpBusy(true);
        try {
            if (!sentToE164 || toE164KR(phone) !== sentToE164) {
                window.alert("인증번호를 다시 요청해주세요.");
                resetOtpState();
                return;
            }
            const res = await verifyPhoneCode(sentToE164, codeInput.trim());
            setVerificationToken(res?.verificationToken || "");
            setPhoneVerified(true);
            setOtpOpen(false);
        } catch (err) {
            window.alert(phoneAuthErrorMessage(err));
            setCodeInput("");
            setTimeout(() => otpRefs.current[0]?.focus(), 50);
        } finally {
            setOtpBusy(false);
        }
    };

    const handleComplete = async () => {
        if (!uid) return;

        // 인증을 통과해야만 진행. (이전엔 자릿수만 맞으면 통과해서
        //  남의 번호 입력만으로 그 계정에 붙는 경로가 있었다)
        if (!phoneVerified || !verificationToken) {
            window.alert("전화번호 인증을 먼저 완료해주세요.");
            return;
        }

        const phoneE164 = sentToE164 || toE164KR(phone);
        if (!phoneE164) return;

        if (busy) return;
        setBusy(true);
        try {
            const provider = getLastSocialProvider() || currentUser?.providerData?.[0]?.providerId || "";
            try {
                await initUserDoc({ uid, email: currentUser?.email || "", provider });
            } catch (e) { /* 이미 있으면 무시 */ }

            // 전화번호 연결 + 기존 계정 통합을 서버가 처리 (인증 토큰 검사 포함)
            const result = await linkPhoneToAccount({
                phone: phoneE164,
                verificationToken,
                provider: (provider || "").replace(".com", "").toLowerCase(),
            });

            const resolvedPrimaryUid = result?.primaryUid || uid;
            // 통합되면 소셜 uid 문서는 사라진다 — 이후 화면이 대표 uid 로 저장·조회하게 USERS_ID 도 대표 uid 로 (B7)
            dispatch({ primaryUid: resolvedPrimaryUid, USERS_ID: resolvedPrimaryUid });
            try { localStorage.setItem("__primaryUid", resolvedPrimaryUid); } catch (e) {}

            // 가입 환영 포인트 1,000P (누구나 최초 1회 — 대표 확정 2026-07-30)
            // 리뷰 7/31: 닉네임 단계 지급을 이 시점으로 이동 — 전화번호 인증으로
            // 대표 uid 가 확정된 뒤 대표 uid 기준으로만 지급한다. 기존 계정으로
            // 통합된 재가입은 grantSignupBonus 의 signupBonusAt + 원장 이중 가드에
            // 걸려 중복 지급되지 않는다.
            try {
                const { grantSignupBonus } = await import("../../service/PointService");
                await grantSignupBonus(resolvedPrimaryUid);
            } catch (e) {
                console.warn("가입 환영 포인트 지급 실패:", e?.message);
            }

            // 탈퇴했던 계정으로 통합되면 서버가 탈퇴 표시를 거두고 rejoined 를 돌려준다 (대표 10/26)
            await refreshUser();
            // 번호 인증이 먼저다 (대표 제보 12/14): 기존 계정과 합쳐지면 업체명을 다시 묻지 않고 바로 들어가고,
            //  처음인 사람만 유형 · 업체명(대화명) 화면으로 간다. 그 화면에 추천인 칸이 있고 끝나면 가입 완료 안내로.
            if (result?.merged) {
                if (result?.rejoined) {
                    window.alert("탈퇴했던 계정을 다시 연결했습니다. 이전 정보 그대로 이용하실 수 있습니다.");
                }
                nav("/MobileSplash", { replace: true });
            } else {
                nav("/MobileSetNickname", { replace: true });
            }
        } catch (e) {
            console.error("[LinkPhone] 전화번호 연결 실패:", e?.code, e?.message, e);
            window.alert(phoneAuthErrorMessage(e));
        } finally {
            setBusy(false);
        }
    };

    return (
        <Wrap>
            <Title>전화번호 입력</Title>

            <WhyBox>
                전화번호는 카카오·구글 로그인과 아이디 로그인을 한 계정으로 묶는 기준입니다.
                오더 연락에도 쓰입니다.
            </WhyBox>

            <Card>
                <Field>
                    <LabelRow>
                        <Label htmlFor="phone">전화번호</Label>
                        <RequiredMark>*</RequiredMark>
                    </LabelRow>

                    <InlineRow>
                        <Input
                            id="phone"
                            type="tel"
                            inputMode="numeric"
                            autoComplete="tel"
                            placeholder="010-1234-5678"
                            value={phone}
                            onChange={(e) => handlePhoneChange(e.target.value)}
                            disabled={busy || phoneVerified}
                        />
                        <SmallBtn type="button" onClick={handleSendOtp} disabled={!canSendOtp || phoneVerified}>
                            {otpBusy && !codeSent ? "전송중..."
                                : secondsLeft > 0 ? `재전송 (${secondsLeft}s)`
                                : codeSent ? "재전송" : "인증번호 전송"}
                        </SmallBtn>
                    </InlineRow>
                    <HelperText>본인의 휴대폰 번호를 입력해주세요.</HelperText>
                </Field>

                {/* 인증번호는 다이얼로그에서 받는다 (대표 9/16 리뷰) */}
                {codeSent && !phoneVerified && (
                    <Field>
                        <HelperText>문자로 받은 인증번호 6자리를 입력해 주세요. (3분 이내)</HelperText>
                        <SmallBtn type="button" onClick={() => { setOtpOpen(true); setTimeout(() => otpRefs.current[0]?.focus(), 50); }} disabled={busy || otpBusy}>
                            인증번호 입력하기
                        </SmallBtn>
                    </Field>
                )}

                {phoneVerified && (
                    <VerifiedPill>전화번호 인증이 완료되었습니다.</VerifiedPill>
                )}

                {otpOpen && !phoneVerified && (
                    <OtpOverlay onClick={() => setOtpOpen(false)}>
                        <OtpSheet onClick={(e) => e.stopPropagation()}>
                            <OtpTitle>인증번호 입력</OtpTitle>
                            <OtpDesc>{phone}로 보낸 6자리 숫자를 입력해 주세요.</OtpDesc>
                            <OtpBoxRow onPaste={handleOtpPaste}>
                                {[0, 1, 2, 3, 4, 5].map((i) => (
                                    <OtpBox
                                        key={i}
                                        ref={(el) => { otpRefs.current[i] = el; }}
                                        type="tel"
                                        inputMode="numeric"
                                        maxLength={1}
                                        value={otpDigits[i].trim()}
                                        onChange={(e) => setOtpDigit(i, onlyDigits(e.target.value).slice(-1))}
                                        onKeyDown={(e) => handleOtpKeyDown(i, e)}
                                        disabled={otpBusy}
                                    />
                                ))}
                            </OtpBoxRow>
                            <OtpStatus>{otpBusy ? "확인 중입니다..." : secondsLeft > 0 ? `재전송은 ${secondsLeft}초 뒤에 할 수 있어요` : "번호가 오지 않으면 재전송해 주세요"}</OtpStatus>
                            <OtpBtnRow>
                                <OtpGhostBtn type="button" onClick={() => setOtpOpen(false)} disabled={otpBusy}>닫기</OtpGhostBtn>
                                <OtpGhostBtn type="button" onClick={handleSendOtp} disabled={otpBusy || secondsLeft > 0}>재전송</OtpGhostBtn>
                                <OtpPrimaryBtn type="button" onClick={handleVerifyOtp} disabled={!canVerifyOtp}>확인</OtpPrimaryBtn>
                            </OtpBtnRow>
                        </OtpSheet>
                    </OtpOverlay>
                )}

                <BtnRow>
                    <PrimaryBtn type="button" onClick={handleComplete} disabled={busy || !phoneVerified}>
                        {busy ? "처리중..." : "확인 완료"}
                    </PrimaryBtn>

                    {/* (검수 7/28 제거) "나중에 하기" — RequirePhone 가드가 /MobileMain 진입을
                        다시 이 화면으로 돌려보내 아무 일도 안 하는 죽은 버튼이었음.
                        전화번호는 계정 통합 기준키라 건너뛰기 자체를 허용하지 않는다. */}

                    {/* 탈출 수단 (리뷰 7/31) — 인증 필수 게이트는 유지하되, 이 화면에
                        갇히지 않도록 로그아웃 후 로그인 화면으로 돌아갈 길만 열어둔다. */}
                    <EscapeLink
                        type="button"
                        disabled={busy || otpBusy}
                        onClick={async () => {
                            // FCM 토큰 · 대표 uid 기억까지 지우는 공용 로그아웃 (B11)
                            try {
                                await logout();
                            } catch (e) { /* 로그아웃 실패해도 로그인 화면으로 이동 */ }
                            nav("/MobileLogin", { replace: true });
                        }}
                    >
                        다른 계정으로 로그인
                    </EscapeLink>
                </BtnRow>
            </Card>
        </Wrap>
    );
}

/* ===================== styles ===================== */

const Wrap = styled.div`
  min-height: 100vh;
  background: ${THEME.background};
  padding: 26px 20px;
  box-sizing: border-box;
`;

/* 번호가 왜 필요한지 먼저 알려 주는 안내 (대표 9/17 시안 2번) */
const WhyBox = styled.div`
  margin-top: 16px;
  width: 100%;
  max-width: 420px;
  box-sizing: border-box;
  background: ${THEME.surface};
  border: 1px solid ${THEME.border};
  border-radius: 12px;
  padding: 16px;
  font-size: 15px;
  line-height: 1.6;
  color: #2b2f36;
`;

const Card = styled.div`
  margin-top: 16px;
  width: 100%;
  max-width: 420px;
  box-sizing: border-box;
  background: ${THEME.surface};
  border-radius: 16px;
  padding: 20px;
  box-shadow: ${THEME.cardShadow};
`;

const Title = styled.div`
  font-size: 24px !important;
  font-weight: 400;
  letter-spacing: -0.04em;
  color: rgba(17, 24, 39, 0.92);
`;

const Desc = styled.div`
  margin-top: 6px;
  font-size: 15px !important;
  font-weight: 400;
  letter-spacing: -0.02em;
  color: rgba(17, 24, 39, 0.55);
`;

const Field = styled.div`
  display: flex;
  flex-direction: column;
  gap: 8px;
`;

const LabelRow = styled.div`
  display: flex;
  align-items: center;
  gap: 4px;
`;

const Label = styled.label`
  font-size: 16px !important;
  color: rgba(17, 24, 39, 0.92);
  font-weight: 400;
`;

const RequiredMark = styled.span`
  color: #ff4b4b;
  font-size: 16px !important;
  font-weight: 400;
`;

const Input = styled.input`
  width: 100%;
  border: none;
  border-bottom: 1px solid rgba(15, 23, 42, 0.12);
  padding: 10px 0;
  font-size: 18px !important;
  outline: none;
  background: transparent;
  box-sizing: border-box;

  &::placeholder { color: rgba(17, 24, 39, 0.38); }
  &:focus { border-bottom-color: ${THEME.primary}b3; }
`;

const InlineRow = styled.div`
  display: flex;
  align-items: flex-end;
  gap: 10px;
`;

const SmallBtn = styled.button`
  border: 1px solid ${THEME.border};
  background: ${THEME.surface};
  border-radius: 10px;
  padding: 12px 12px;
  font-size: 16px !important;
  cursor: pointer;
  color: ${THEME.text};
  font-weight: 400;
  flex-shrink: 0;

  &:disabled { opacity: 0.6; cursor: not-allowed; }
  &:active { transform: translateY(1px); }
`;

const HelperText = styled.p`
  margin: 0;
  font-size: 15px !important;
  color: rgba(17, 24, 39, 0.48);
  font-weight: 400;
`;

const CodeBox = styled.div`
  margin-top: 10px;
  padding: 12px 14px;
  border: 1px dashed ${THEME.border};
  border-radius: 10px;
  background: ${THEME.background};
  font-size: 15px !important;
  color: rgba(17, 24, 39, 0.92);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
`;

const CodeLabel = styled.div`
  color: rgba(17, 24, 39, 0.5);
  font-size: 14px !important;
  font-weight: 400;
`;

const CodeValue = styled.div`
  font-size: 17px !important;
  letter-spacing: 1px;
  font-weight: 400;
`;

const VerifiedPill = styled.div`
  margin-top: 10px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 8px 12px;
  border-radius: 999px;
  background: rgba(16, 185, 129, 0.12);
  color: #059669;
  font-size: 15px !important;
  font-weight: 400;
`;

const WarnPill = styled.div`
  margin-top: 10px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 8px 12px;
  border-radius: 999px;
  background: rgba(245, 158, 11, 0.14);
  color: #b45309;
  font-size: 15px !important;
  font-weight: 400;
`;

/* 인증번호 입력 다이얼로그 (대표 9/16 리뷰) */
const OtpOverlay = styled.div`
  position: fixed;
  inset: 0;
  z-index: 120;
  background: rgba(17, 24, 39, 0.45);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
`;

const OtpSheet = styled.div`
  width: 100%;
  max-width: 380px;
  background: #ffffff;
  border-radius: 14px;
  padding: 24px 20px 20px;
  box-sizing: border-box;
`;

const OtpTitle = styled.div`
  font-size: 19px;
  font-weight: 700;
  color: ${THEME.text};
`;

const OtpDesc = styled.div`
  margin-top: 8px;
  font-size: 15px;
  line-height: 1.5;
  color: #2b2f36;
`;

const OtpBoxRow = styled.div`
  display: flex;
  gap: 8px;
  margin: 22px 0 14px;
`;

const OtpBox = styled.input`
  flex: 1;
  min-width: 0;
  height: 56px;
  border: 1px solid #d9dde3;
  border-radius: 10px;
  background: #ffffff;
  text-align: center;
  font-size: 24px;
  font-weight: 700;
  color: ${THEME.text};
  font-family: inherit;
  box-sizing: border-box;
  &:focus { outline: none; border-color: ${THEME.primary}; }
  &:disabled { background: #f3f5f8; }
`;

const OtpStatus = styled.div`
  font-size: 14px;
  color: #2b2f36;
  min-height: 20px;
`;

const OtpBtnRow = styled.div`
  display: flex;
  gap: 8px;
  margin-top: 18px;
`;

const OtpGhostBtn = styled.button`
  flex: 1;
  height: 48px;
  border: 1px solid #d9dde3;
  border-radius: 10px;
  background: #ffffff;
  color: ${THEME.text};
  font-size: 15px;
  font-family: inherit;
  cursor: pointer;
  &:disabled { opacity: 0.5; cursor: default; }
`;

const OtpPrimaryBtn = styled.button`
  flex: 1.2;
  height: 48px;
  border: none;
  border-radius: 10px;
  background: ${THEME.button};
  color: #ffffff;
  font-size: 16px;
  font-weight: 700;
  font-family: inherit;
  cursor: pointer;
  &:disabled { opacity: 0.5; cursor: default; }
`;

const BtnRow = styled.div`
  margin-top: 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
`;

const BaseWideBtn = styled.button`
  width: 100%;
  max-width: 360px;
  margin: 0 auto;
  border-radius: 10px;
  padding: 13px 14px;
  font-size: 18px !important;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;

  &:disabled { opacity: 0.6; cursor: not-allowed; }
  &:active { transform: translateY(1px); }
`;

const PrimaryBtn = styled(BaseWideBtn)`
  border: none;
  background: ${THEME.button};
  color: #ffffff;
  font-weight: 400;
`;

const SecondaryBtn = styled(BaseWideBtn)`
  border: 1px solid ${THEME.border};
  background: ${THEME.surface};
  color: ${THEME.text};
  font-weight: 400;
`;

const EscapeLink = styled.button`
  margin: 4px auto 0;
  padding: 8px 4px;
  border: none;
  background: transparent;
  color: rgba(17, 24, 39, 0.55);
  font-size: 15px !important;
  font-weight: 400;
  text-decoration: underline;
  text-underline-offset: 3px;
  cursor: pointer;
  font-family: inherit;

  &:disabled { opacity: 0.6; cursor: not-allowed; }
  &:active { color: rgba(17, 24, 39, 0.8); }
`;
