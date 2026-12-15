/**
 * 기능 켜고 끄기 — 값 하나로 앱 전체에서 그 기능을 감춘다.
 *
 * INSURANCE_ENABLED (대표 리뷰 2026-11-27 "보험 삭제합니다(초기에는)")
 *   false 면 보험(안심케어)을 앱에서 전부 감춘다 — 하단 탭 · PC 메뉴 · 보험 화면 주소 · 오더 접수/상세/카드의 보험 칸 ·
 *   체크인 전 보험 확인 · 마이 메뉴 · 채팅 분류 · 프로필의 보험 줄.
 *   코드와 데이터(가입 내역 · 관리자 · 보험대리점 관리자)는 그대로 둔다. 다시 열 때는 true 로 바꾸고 배포하면 된다.
 *   PG 심사 계정(users.pgReview)은 이 값과 상관없이 늘 보험을 감춘다(형 2026-10-07).
 *   → 대표 리뷰 2026-11-28 "오더상세 목록에서만 삭제합니다 다른곳은 원복 합니다" — 다시 true.
 *     11/27 글의 핀은 오더 상세 '요청 방식' 목록의 [보험] 줄에 찍혀 있었다. 그 줄만 아래 값으로 감춘다.
 *
 * ORDER_DETAIL_INSURANCE_ROW
 *   오더 상세 '요청 방식' 목록의 [보험 · 가입필수/미선택] 줄. false 면 그 줄만 안 보인다(초기 운영 동안).
 *   보험 적용 칸 · 접수 폼 · 나의오더현황 카드의 보험 줄은 이 값과 상관없다.
 */
export const INSURANCE_ENABLED = true;
export const ORDER_DETAIL_INSURANCE_ROW = false;

/**
 * PAYLINK_SEND_ENABLED (대표 리뷰 2026-12-11 "결제링크 보내기/조회 비활성화 — 버튼 숨김 또는 준비중 처리. 다른 기능은 그대로",
 *   카톡 같은 날 "결제링크는 사업초기 보류")
 *   false 면 사업자도구 '결제링크 보내기 / 조회'를 닫는다 — 마이페이지 메뉴(폰 · PC)를 감추고, 주소(/mypage/pg)로 들어오면 '준비 중' 안내만 보인다.
 *   이미 고객에게 나간 링크의 결제 화면(/pg/<번호>) · 채팅방의 [결제 화면 열기] · 관리자 정산 화면 · 서버 함수는 건드리지 않는다(형 12/12 "이미 나간 거는 신경 쓰지 마").
 *   다시 열 때는 true 로 바꾸고 배포하면 된다.
 */
export const PAYLINK_SEND_ENABLED = false;

/** 이 회원에게 보험을 감춰야 하나 */
export const insuranceHidden = (userData) => !INSURANCE_ENABLED || userData?.pgReview === true;

/**
 * 앱(RN 껍데기) 안 카카오 로그인 버튼 (대표 · 형 12/15)
 *   스토어 앱이 쓰던 카카오 앱(1578968)에 들어갈 계정이 없어 키 해시를 못 넣는다 → 대표 명의 homepro3364@kakao.com 에
 *   카카오 앱을 새로 만들고 새 네이티브 키로 앱 업데이트를 낸다. 그 업데이트가 깔리기 전까지 앱에서는 카카오 버튼을 감춘다.
 *   새 앱 껍데기는 User-Agent 끝에 'HomeProKakao/2' 를 붙인다 — 이 표시가 있는 앱에서만 카카오 버튼이 다시 보인다.
 *   웹(브라우저)은 그대로 보인다.
 */
export const appKakaoLoginReady = () => {
    try {
        if (typeof window === "undefined" || !window?.ReactNativeWebView?.postMessage) return true; // 웹은 늘 보임
        return /HomeProKakao\/2/.test(navigator.userAgent || "");
    } catch {
        return true;
    }
};
