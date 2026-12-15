/* eslint-disable */
import { KR_AREAS } from "./constants";
import { functionUrl } from "../api/config";

/**
 * 좌표 → 시/도, 구/군 변환 (우리 서버 reverseGeocode → 카카오 주소)
 * 12/15: 전에 쓰던 OpenStreetMap 은 서울 · 광역시 · 세종에서 시/도를 비워 줘서 지역이 빈 값으로 저장됐다.
 */
export async function reverseGeocode(latitude, longitude) {
    try {
        const res = await fetch(`${functionUrl("reverseGeocode")}?x=${longitude}&y=${latitude}`);
        if (!res.ok) return null;

        const data = await res.json();
        const docs = data?.documents || [];
        const d = docs.find((v) => v.region_type === "B") || docs[0]; // B = 법정동
        if (!d?.region_1depth_name) return null;

        return {
            sido: d.region_1depth_name,
            gu: d.region_2depth_name || "", // "서초구" · "수원시 팔달구" — KR_AREAS 표기와 같다
            dong: d.region_3depth_name || "",
            city: "",
        };
    } catch (e) {
        console.error("역지오코딩 실패:", e);
        return null;
    }
}

/**
 * 역지오코딩 결과를 KR_AREAS의 sido/gu 키로 매핑
 * "서울특별시" → "서울", "경기도" → "경기" 등
 */
const SIDO_MAP = {
    "서울특별시": "서울",
    "경기도": "경기",
    "인천광역시": "인천",
    "대구광역시": "대구",
    "대전광역시": "대전",
    "광주광역시": "광주",
    "울산광역시": "울산",
    "부산광역시": "부산",
    "세종특별자치시": "세종",
    "제주특별자치도": "제주",
    "강원특별자치도": "강원",
    "강원도": "강원",
    "충청북도": "충북",
    "충청남도": "충남",
    "경상북도": "경북",
    "경상남도": "경남",
    "전라북도": "전북",
    "전북특별자치도": "전북",
    "전라남도": "전남",
};

export function mapToKrArea(geocodeResult) {
    if (!geocodeResult?.sido) return null; // 시/도를 모르면 빈 지역을 저장하지 않는다

    const sidoKey = SIDO_MAP[geocodeResult.sido] || geocodeResult.sido.replace(/특별시|광역시|특별자치시|특별자치도|도$/, "");
    const area = KR_AREAS.find((a) => a.sido === sidoKey);
    if (!area) return { sido: sidoKey, gu: "전체" };

    // gu 매칭 (부분 매칭 지원: "수원시 장안구" ← "장안구")
    const rawGu = geocodeResult.gu || geocodeResult.city || "";
    // 똑같은 이름 먼저 — 안 그러면 "서구"가 "강서구"에 걸린다
    const matched = area.guList.find((g) => g === rawGu) || area.guList.find((g) => g.includes(rawGu) || rawGu.includes(g));

    return {
        sido: sidoKey,
        gu: matched || "전체",
    };
}

/**
 * 웹 Geolocation API로 현재 위치 가져오기 (RN이 아닌 웹 브라우저용)
 */
export function getWebLocation(timeoutMs = 10000) {
    return new Promise((resolve) => {
        if (!navigator?.geolocation) {
            resolve(null);
            return;
        }
        navigator.geolocation.getCurrentPosition(
            (pos) => resolve({ latitude: pos.coords.latitude, longitude: pos.coords.longitude }),
            () => resolve(null),
            { enableHighAccuracy: false, timeout: timeoutMs, maximumAge: 300000 }
        );
    });
}

// 광역/특별/특별자치시 — 이것만 "시" 표기 (도(道)는 그대로: 충남 → "충남")
const METRO_CITIES = new Set(["서울", "부산", "대구", "인천", "광주", "대전", "울산", "세종"]);

/**
 * region 객체를 표시용 문자열로 변환
 * { sido: "서울", gu: "강남구" } → "서울시 강남구"
 * { sido: "충남", gu: "논산시" } → "충남 논산시"  (도에는 '시' 안 붙임)
 */
export function regionToDisplayName({ sido, gu }) {
    if (!sido) return "";
    const sidoDisplay = (sido.endsWith("시") || sido.endsWith("도"))
        ? sido
        : (METRO_CITIES.has(sido) ? `${sido}시` : sido);
    if (!gu || gu === "전체") return `${sidoDisplay} 전체`;
    return `${sidoDisplay} ${gu}`;
}

/**
 * 표시용 문자열 → region 객체로 파싱
 * "서울시 강남구" → { sido: "서울", gu: "강남구" }
 */
export function parseDisplayName(str) {
    if (!str) return { sido: "서울", gu: "전체" };
    const parts = str.trim().split(" ");
    const rawSido = (parts[0] || "서울").replace(/시$|도$/, "");
    return {
        sido: rawSido,
        gu: parts.length >= 2 ? parts.slice(1).join(" ") : "전체",
    };
}

/**
 * 전문분야 활동 지역 (대표 10/14 — 광역시·도 여러 곳 + 전국)
 * 새 문서: regions: ["경기","서울"] 또는 ["전국"], region 은 첫 지역(옛 화면 · 쿼리 호환)
 * 옛 문서: region: { sido, gu } 만 있음
 */
export function proRegionList(p) {
    if (Array.isArray(p?.regions) && p.regions.length) return p.regions;
    if (p?.region?.sido) return [p.region.sido];
    return [];
}

export function proRegionText(p) {
    if (Array.isArray(p?.regions) && p.regions.length) {
        return p.regions.includes("전국") ? "전국" : p.regions.join(" · ");
    }
    const r = p?.region;
    return r?.sido ? `${r.sido} ${r.gu && r.gu !== "전체" ? r.gu : ""}`.trim() : "";
}

/** 이 프로가 { sido, gu } 지역에서 활동하는지 */
export function proCoversRegion(p, region) {
    if (!region?.sido) return true;
    if (Array.isArray(p?.regions) && p.regions.length) {
        return p.regions.includes("전국") || p.regions.includes(region.sido);
    }
    const r = p?.region;
    if (!r?.sido) return false;
    if (r.sido === "전국") return true;
    if (r.sido !== region.sido) return false;
    if (!region.gu || region.gu === "전체" || !r.gu || r.gu === "전체") return true;
    return r.gu === region.gu;
}
