/* eslint-disable */
import React, { useState, useContext, useRef, useEffect, useCallback } from "react";
import { insuranceHidden } from "../../config/featureFlags";
import { useNavigate, useParams, useLocation } from "react-router-dom";
import styled, { keyframes } from "styled-components";
import { ref, uploadBytesResumable, getDownloadURL } from "firebase/storage";
import { storage } from "../../api/config";
import { UserContext } from "../../context/User";
import { useAuth } from "../../context/AuthContext";
import { assertHpointBalanceForCreate, formatWagePay, getUserAccount } from "../../service/PayFlowService";
import { serverTimestamp } from "firebase/firestore";
import {
  CATEGORIES,
  CATEGORY_GROUPS,
  THEME,
  SPACE_TYPES,
  STORAGE_PATH_PREFIX,
} from "../../config/homeproConfig";
import { createOrder, updateOrder } from "../../service/OrderService";
import ORDER_FORM_CONFIG, { COMMON_B2B_FIELDS, infoIncentiveText } from "../../config/orderFormConfig";
import SimpleBackLayout from "../../screen/Layout/Layout/SimpleBackLayout";
import { IoCloseCircle, IoShieldCheckmarkOutline, IoChevronForward } from "react-icons/io5";
import { CATEGORY_ICONS } from "../../utility/CategoryIcons";
import { KR_AREAS } from "../../utility/constants";
import usePcWide from "../../hooks/usePcWide";
import { pcOnly, PC } from "../../pc/pcKit";
import { REFERRAL_RECEIVE_OPTIONS, referralReceiveLabel } from "../../config/referralReceive";
import { PG_FEE_NOTICE } from "../../config/pgFee";
import { RECRUIT_MAX_NEED, buildRecruitSlots, createRecruitOrders } from "../../service/RecruitService";

/* 예약날짜는 오늘부터 1개월 안쪽만 — PG 신청서의 서비스 제공 기간(1개월)에 맞춤 (PG사 보완 요청 2026-10-14) */
const ymdLocal = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const reserveMaxDate = () => { const d = new Date(); d.setMonth(d.getMonth() + 1); return ymdLocal(d); };

const MAX_PHOTOS = 4;
// 금액을 입력받는 단가유형 (도급·매매는 금액 입력 없음 — 대표 10/7)
const AMOUNT_PRICE_TYPES = ["fixed", "balance", "hpoint"];
const INSURANCE_PREFER_TEXT = "안심 시공을 위해 도급배상책임보험 가입 업체(또는 가입 희망자)의 매칭을 선호합니다";
const RESIZE_PX = 350;
const JPEG_QUALITY = 0.7;

// 금액 입력 콤마 표기 헬퍼 (330000 → "330,000")
const onlyDigits = (s) => String(s ?? "").replace(/[^0-9]/g, "");
const withComma = (s) => { const d = onlyDigits(s); return d ? Number(d).toLocaleString() : ""; };

// 읽을 수 없는 파일(HEIC 미지원 브라우저 · 깨진 파일)이나 캔버스 변환 실패는 reject — "압축 중"에 멈추지 않게
function resizeAndCompress(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const src = URL.createObjectURL(file);
    img.onload = () => {
      try {
        const scale = Math.min(RESIZE_PX / img.width, RESIZE_PX / img.height, 1);
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        canvas.getContext("2d").drawImage(img, 0, 0, w, h);
        canvas.toBlob((blob) => {
          URL.revokeObjectURL(src);
          if (blob) resolve(blob);
          else reject(new Error("image/compress-failed"));
        }, "image/jpeg", JPEG_QUALITY);
      } catch (e) {
        URL.revokeObjectURL(src);
        reject(e);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(src);
      reject(new Error("image/load-failed"));
    };
    img.src = src;
  });
}

const Section = styled.div`
  margin: 16px 16px 0;
  padding: 0;
  /* PC — 흰 면 + 얇은 테두리 섹션 카드. $half 면 한 줄에 두 장 */
  ${pcOnly`
    margin: 0; padding: 24px 26px; background: #fff; border: 1px solid ${PC.line}; box-sizing: border-box; min-width: 0;
    grid-column: ${({ $half }) => ($half ? "span 1" : "1 / -1")};
  `}
`;

const CatCellGrid = styled.div`
  display: grid;
  grid-template-columns: 1fr 1fr 1fr;
  gap: 10px;
  ${pcOnly`grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 12px;`}
`;

const CatCell = styled.button`
  min-height: 62px;
  padding: 14px 6px;
  display: flex;
  align-items: center;
  justify-content: center;
  text-align: center;
  word-break: keep-all;
  line-height: 1.35;
  border-radius: 10px;
  border: 1px solid ${THEME.border};
  background: ${THEME.surface};
  color: ${THEME.text};
  font-size: 15px;
  font-weight: 500;
  font-family: inherit;
  cursor: pointer;
  &:active { opacity: 0.8; }
  &:focus { outline: none; }
`;

const PickedRow = styled.button`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  width: calc(100% - 32px);
  margin: 16px 16px 0;
  padding: 13px 14px;
  background: ${THEME.surface};
  border: 1px solid ${THEME.border};
  border-radius: 10px;
  font-family: inherit;
  text-align: left;
  cursor: pointer;
  &:focus { outline: none; }
  ${pcOnly`display: none;`} /* PC 는 왼쪽 요약 단이 대신한다 */
`;

const PickedText = styled.span`
  font-size: 15px;
  font-weight: 700;
  color: ${THEME.text};
`;

const PickedEdit = styled.span`
  font-size: 14px;
  color: ${THEME.primary};
  flex-shrink: 0;
`;

const WageLabel = styled.div`
  font-size: 15px;
  font-weight: 500;
  color: ${THEME.text};
  margin-top: 16px;
`;

const Label = styled.div`
  font-size: 17px;
  font-weight: 700;
  color: ${THEME.text};
  margin-bottom: 12px;
  ${pcOnly`font-size: 18px; font-weight: 800; color: ${PC.ink}; margin-bottom: 16px;`}
`;

const SubLabel = styled.div`
  font-size: 15px;
  color: ${THEME.muted};
  margin-bottom: 8px;
`;

const ChipGrid = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  /* PC — 선택 칸을 고른 폭의 그리드로 (넓은 카드에서 5~6칸) */
  ${pcOnly`
    display: grid; grid-template-columns: repeat(auto-fill, minmax(${({ $min }) => $min || 128}px, 1fr)); gap: 10px; align-items: stretch;
    & > div { grid-column: 1 / -1; }
  `}
`;

const Chip = styled.button`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 48px;
  padding: 12px 16px;
  border-radius: 8px;
  font-size: 15px;
  line-height: 1.35;
  word-break: keep-all;
  font-family: inherit;
  cursor: pointer;
  border: 1px solid ${({ $selected }) => ($selected ? THEME.primary : THEME.border)};
  background: ${({ $selected }) => ($selected ? `${THEME.primary}15` : THEME.surface)};
  color: ${({ $selected }) => ($selected ? THEME.primary : THEME.text)};
  font-weight: ${({ $selected }) => ($selected ? 700 : 500)};
  &:active { opacity: 0.8; }
  &:focus { outline: none; }
  ${pcOnly`min-height: 56px; padding: 10px 12px; text-align: center; &:hover { border-color: ${THEME.primary}; }`}
`;

const TextArea = styled.textarea`
  ${pcOnly`min-height: 220px; padding: 16px; line-height: 1.6;`}
  width: 100%;
  box-sizing: border-box;
  min-height: 100px;
  padding: 12px;
  border: 1px solid ${THEME.border};
  border-radius: 10px;
  font-size: 16px;
  font-family: inherit;
  resize: vertical;
  outline: none;
  &:focus {
    border-color: ${THEME.primary};
  }
`;

const Input = styled.input`
  ${pcOnly`max-width: 420px; height: 48px;`}
  width: 100%;
  box-sizing: border-box;
  padding: 12px;
  border: 1px solid ${THEME.border};
  border-radius: 10px;
  font-size: 16px;
  font-family: inherit;
  outline: none;
  &:focus {
    border-color: ${THEME.primary};
  }
`;

const RadioGroup = styled.div`
  display: flex;
  gap: 12px;
`;

const RadioButton = styled.button`
  flex: 1;
  padding: 14px;
  border-radius: 10px;
  font-size: 16px;
  font-weight: 400;
  font-family: inherit;
  cursor: pointer;
  border: 2px solid ${({ $selected }) => ($selected ? THEME.primary : THEME.border)};
  background: ${({ $selected }) => ($selected ? `${THEME.primary}10` : THEME.surface)};
  color: ${({ $selected }) => ($selected ? THEME.primary : THEME.text)};
`;

const CheckRow = styled.label`
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 0;
  font-size: 16px;
  color: ${THEME.text};
  cursor: pointer;
`;

/* 짧은 체크 문구 여러 개를 한 줄에 이어 놓는다 (구인 조건 — 초보X · 대타X …). 좁으면 다음 줄로 넘어간다 */
const CheckWrap = styled.div`
  display: flex;
  flex-wrap: wrap;
  column-gap: 22px;
  row-gap: 0;
`;

/* 주소 단계 — 현장도착을 고르면 그 주소지를 글로 보여 준다 */
const ArrivalText = styled.div`
  flex: 1;
  min-width: 0;
  font-size: 16px;
  line-height: 1.5;
  color: ${THEME.text};
  word-break: keep-all;
  overflow-wrap: anywhere;
`;

const SubmitButton = styled.button`
  width: 100%;
  padding: 16px;
  margin-top: 12px;
  background: ${THEME.button};
  color: #fff;
  border: none;
  border-radius: 10px;
  font-size: 19px;
  font-weight: 400;
  cursor: pointer;
  font-family: inherit;
  &:active {
    background: ${THEME.buttonDark};
  }
  &:disabled {
    background: #ccc;
  }
  ${pcOnly`width: auto; min-width: 240px; margin-top: 0; padding: 14px 28px; font-size: 17px; font-weight: 700; &:hover { background: ${THEME.buttonDark}; }`}
`;

/* 다음(입력 확인) 버튼 줄 — PC 는 카드 없이 내용 끝 오른쪽 */
const SubmitSection = styled(Section)`
  ${pcOnly`background: none; border: none; padding: 8px 0 0; display: flex; justify-content: flex-end;`}
`;

const PreviewHeader = styled.div`
  margin: 16px 12px 4px;
  padding: 14px 16px;
  background: ${THEME.surface};
  border-radius: 16px;
  box-shadow: ${THEME.cardShadow};
  font-size: 19px;
  font-weight: 700;
  color: ${THEME.text};
  ${pcOnly`display: none;`} /* PC 는 왼쪽 단에 단계 이름이 있다 */
`;
const PreviewHint = styled.div`
  margin: 0 12px 8px;
  padding: 10px 14px;
  background: ${THEME.purpleLight};
  color: ${THEME.textSecondary};
  font-size: 12.5px;
  border-radius: 12px;
  line-height: 1.5;
  ${pcOnly`grid-column: 1 / -1; margin: 0; padding: 14px 18px; border-radius: 0; font-size: 15px; color: ${PC.ink};`}
`;
const PreviewSection = styled.div`
  background: ${THEME.surface};
  margin: 8px 12px 0;
  padding: 16px 20px;
  border-radius: 16px;
  box-shadow: ${THEME.cardShadow};
  ${pcOnly`
    grid-column: 1 / -1; margin: 0; padding: 20px 26px; border-radius: 0; box-shadow: none; border: 1px solid ${PC.line};
    ${({ $rows }) => ($rows ? "display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); column-gap: 40px;" : "")}
  `}
`;
const PreviewNotice = styled.div`
  margin: 12px 12px 0;
  padding: 16px;
  background: ${THEME.background};
  border-radius: 12px;
  font-size: 15px;
  color: ${THEME.textSecondary};
  line-height: 1.6;
  ${pcOnly`grid-column: 1 / -1; margin: 0; padding: 16px 18px; border-radius: 0; background: #fff; border: 1px solid ${PC.line}; color: ${PC.body};`}
`;
const PreviewSectionLabel = styled.div`
  font-size: 15px;
  font-weight: 700;
  color: ${THEME.textSecondary};
  margin-bottom: 10px;
`;
const PreviewPhotoRow = styled.div`
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
`;
const PreviewThumbWrap = styled.div`
  position: relative;
  display: inline-block;
`;
const PreviewPhotoThumb = styled.img`
  width: 72px;
  height: 72px;
  border-radius: 10px;
  object-fit: cover;
  border: 1px solid ${THEME.border};
`;
const PreviewRow = styled.div`
  display: flex;
  align-items: flex-start;
  padding: 10px 0;
  border-bottom: 1px solid ${THEME.border};
  &:last-child { border-bottom: none; }
  ${pcOnly`padding: 13px 0; &:last-child { border-bottom: 1px solid ${THEME.border}; } grid-column: ${({ $wide }) => ($wide ? "1 / -1" : "auto")};`}
`;
const PreviewKey = styled.div`
  flex: 0 0 96px;
  font-size: 15px;
  font-weight: 600;
  color: ${THEME.textSecondary};
  ${pcOnly`flex: 0 0 132px; font-weight: 700; color: ${PC.ink};`}
`;
const PreviewVal = styled.div`
  flex: 1;
  font-size: 16px;
  color: ${THEME.text};
  word-break: break-word;
  white-space: pre-wrap;
  line-height: 1.5;
`;
const PreviewActions = styled.div`
  display: flex;
  gap: 8px;
  margin: 16px 12px 32px;
  /* PC — 전폭 버튼 대신 내용 끝 오른쪽에 내용 폭 버튼 */
  ${pcOnly`
    grid-column: 1 / -1; margin: 8px 0 0; justify-content: flex-end; gap: 10px;
    & > button { flex: 0 0 auto !important; min-width: 150px; margin-top: 0 !important; padding: 14px 26px; font-size: 17px; font-weight: 700; }
  `}
`;
const PreviewSecondaryBtn = styled.button`
  flex: 1;
  padding: 16px;
  margin-top: 12px;
  background: ${THEME.surface};
  color: ${THEME.text};
  border: 1px solid ${THEME.border};
  border-radius: 10px;
  font-size: 19px;
  font-weight: 400;
  cursor: pointer;
  font-family: inherit;
  &:active { background: ${THEME.background}; }
  &:disabled { color: #555; }
`;

const PhotoGrid = styled.div`
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 8px;
  ${pcOnly`grid-template-columns: repeat(4, minmax(0, 96px)); gap: 10px;`}
`;

const PhotoBox = styled.div`
  aspect-ratio: 1;
  border: 1px dashed ${THEME.border};
  border-radius: 12px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 26px;
  color: ${THEME.muted};
  cursor: pointer;
  background: ${THEME.surface};
  overflow: hidden;
  position: relative;
`;

/* 아직 채우지 않은 자리 — 클릭 불가, 자리만 잡아주는 박스 */
const PhotoBoxEmpty = styled.div`
  aspect-ratio: 1;
  border: 1px solid ${THEME.border};
  border-radius: 12px;
  background: ${THEME.background};
`;

const PhotoBoxHint = styled.span`
  font-size: 14px;
  color: ${THEME.textSecondary};
`;

const PhotoPreview = styled.img`
  width: 100%;
  height: 100%;
  object-fit: cover;
`;

/* 업로드 진행률 오버레이 */
const PhotoUploadOverlay = styled.div`
  position: absolute;
  inset: 0;
  background: rgba(0, 0, 0, 0.5);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 0 10px;
`;

const PhotoUploadPct = styled.span`
  font-size: 15px;
  font-weight: 700;
  color: #fff;
`;

const PhotoUploadTrack = styled.div`
  width: 100%;
  height: 4px;
  border-radius: 2px;
  background: rgba(255, 255, 255, 0.35);
  overflow: hidden;
`;

const PhotoUploadFill = styled.div`
  height: 100%;
  background: #fff;
  transition: width 0.2s ease;
`;

const PhotoHint = styled.div`
  margin-top: 10px;
  font-size: 14px;
  color: ${THEME.textSecondary};
  ${pcOnly`color: ${PC.body}; line-height: 1.5;`}
`;

const RemoveBtn = styled.button`
  position: absolute;
  top: 4px;
  right: 4px;
  background: rgba(0,0,0,0.5);
  border: none;
  border-radius: 50%;
  width: 24px;
  height: 24px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  cursor: pointer;
`;

const AddressRow = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px;
  border: 1px solid ${THEME.border};
  border-radius: 10px;
  cursor: pointer;
  background: ${THEME.surface};
  &:active { background: ${THEME.background}; }
`;

const AddressText = styled.div`
  flex: 1;
  font-size: 16px;
  color: ${({ $hasValue }) => ($hasValue ? THEME.text : THEME.muted)};
`;

const AddressBtn = styled.button`
  flex-shrink: 0;
  padding: 6px 14px;
  border: 1px solid ${THEME.primary};
  border-radius: 10px;
  background: ${THEME.surface};
  color: ${THEME.primary};
  font-size: 15px;
  font-weight: 400;
  font-family: inherit;
  cursor: pointer;
`;

const CatAccordion = styled.div`
  margin-bottom: 4px;
`;

const CatAccordionHeader = styled.div`
  display: flex;
  align-items: center;
  padding: 12px 14px;
  background: ${({ $active }) => $active ? `${THEME.primary}10` : THEME.background};
  border-radius: 8px;
  cursor: pointer;
  &:active { opacity: 0.8; }
`;

const CatAccordionLabel = styled.div`
  flex: 1;
  font-size: 16px;
  font-weight: 600;
  color: ${THEME.text};
`;

const CatAccordionSelected = styled.span`
  font-size: 14px;
  color: ${THEME.primary};
  margin-right: 8px;
`;

const CatAccordionArrow = styled.span`
  font-size: 13px;
  color: ${THEME.muted};
`;

const CatChipIcon = styled.span`
  width: 54px;
  height: 54px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  svg { width: 54px; height: 54px; }
`;

const CatChipBtn = styled.button`
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 10px;
  white-space: nowrap;
  justify-content: flex-start;
  border-radius: 6px;
  border: 1px solid ${({ $selected }) => $selected ? THEME.primary : THEME.border};
  background: ${({ $selected }) => $selected ? `${THEME.primary}15` : THEME.surface};
  color: ${({ $selected }) => $selected ? THEME.primary : THEME.text};
  font-size: 13px;
  font-weight: ${({ $selected }) => $selected ? 600 : 400};
  cursor: pointer;
  &:active { opacity: 0.7; }
`;

const CatGroupLabel = styled.div`
  font-size: 17px;
  font-weight: 700;
  color: ${THEME.textSecondary};
  background: ${THEME.background};
  padding: 8px 10px;
  border-radius: 8px;
  margin: 14px 0 8px;
`;

const CatGrid = styled.div`
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
  padding: 10px 0;
`;

const CatGridItem = styled.div`
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 12px 4px 10px;
  border-radius: 12px;
  cursor: pointer;
  border: 1.5px solid ${({ $selected }) => ($selected ? THEME.primary : "transparent")};
  background: ${({ $selected }) => ($selected ? `${THEME.primary}0D` : "transparent")};
  &:active { background: ${THEME.background}; }
`;

const CatGridIcon = styled.div`
  width: 44px;
  height: 44px;
  border-radius: 12px;
  background: ${THEME.background};
  display: flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 6px;
  svg { width: 54px; height: 54px; }
`;

const CatGridName = styled.div`
  font-size: 14px;
  font-weight: ${({ $selected }) => ($selected ? 600 : 400)};
  color: ${({ $selected }) => ($selected ? THEME.primary : THEME.text)};
  text-align: center;
  line-height: 1.3;
  word-break: keep-all;
`;

/* 탭 내장용 콘텐츠 컴포넌트 */
export const OrderCreateContent = ({ backRef } = {}) => {
  const navigate = useNavigate();
  const { categoryId } = useParams();
  const { state: navState } = useLocation();
  const editOrder = navState?.order || null; // 수정 모드: 기존 오더
  const isEdit = !!editOrder;
  // AI 견적 → [실제 견적 요청하기] 로 넘어온 값 (AIEstimatePage handleRealEstimate 와 키 이름을 맞춘다)
  const aiPrefill = !editOrder && navState?.fromAI && CATEGORIES.some((c) => c.id === navState.categoryId && !c.proOnly) ? navState : null;
  const { user } = useContext(UserContext);
  const { userData } = useAuth();
  const pcShellRef = useRef(null);
  const pcWide = usePcWide(); // PC — 왼쪽 요약 단 + 오른쪽 단계 내용 (배치만 다르고 상태·핸들러는 같다)

  const [selectedCategory, setSelectedCategory] = useState(categoryId || aiPrefill?.categoryId || "");
  const [expandedGroup, setExpandedGroup] = useState(null);
  const [selectedSub, setSelectedSub] = useState([]);
  const [selectedService, setSelectedService] = useState(""); // 서비스(subGroup 라벨) 드릴다운
  const [selectedServices, setSelectedServices] = useState([]); // multiService 카테고리 — 동시에 고른 서비스들 (대표 지시 9/10)
  const [selectedOptions, setSelectedOptions] = useState([]);
  const [attrValues, setAttrValues] = useState({}); // 카테고리별 추가 속성 선택값 {key: [값]}
  const [inputValues, setInputValues] = useState({}); // 직접 입력값 {섹션키: {필드키: 값}}
  const [itemQty, setItemQty] = useState({});         // 선택 종목별 수량 {종목키: 수량}
  const [buildingType, setBuildingType] = useState("");
  const [areaValue, setAreaValue] = useState("");
  const [areaUnit, setAreaUnit] = useState("평");
  const [spaceFields, setSpaceFields] = useState({});
  const [detail, setDetail] = useState("");
  const [callFirst, setCallFirst] = useState(false);
  // 구인 조건 체크 문구(초보X · 대타X …) — config 의 checkTags 가 있는 카테고리(팀원.기술자 구인)만 (대표 리뷰 11/21)
  const [workerTags, setWorkerTags] = useState([]);
  // 주소 단계의 도착 방식 — "site"(현장도착) / "pickup"(픽업위치) + 픽업 장소. config 의 arrivalChoice 묶음이 있는 카테고리만 (대표 리뷰 11/21)
  const [arrivalMode, setArrivalMode] = useState("");
  const [pickupPlace, setPickupPlace] = useState("");
  const [insurancePreferred, setInsurancePreferred] = useState(false); // 보험 가입 업체 매칭 선호 (대표 10/2) — 강제가 아니라 요청 문구
  const [schedule, setSchedule] = useState("");
  const [address, setAddress] = useState("");
  const [priceType, setPriceType] = useState("");
  const [directPrice, setDirectPrice] = useState("");
  const [spaceType, setSpaceType] = useState("");
  const [submitting, setSubmitting] = useState(false);
  // 중복 접수 잠금 — state 는 다음 렌더에야 바뀌어 빠른 두 번 누름을 못 막는다. 성공하면 화면을 떠날 때까지 풀지 않는다
  const submittingRef = useRef(false);
  const [toast, setToast] = useState("");
  const showToast = useCallback((msg) => { setToast(msg); setTimeout(() => setToast(""), 2000); }, []);
  const [photos, setPhotos] = useState([]);
  const [compressing, setCompressing] = useState(false);      // 선택 직후 압축 중
  const [uploadProgress, setUploadProgress] = useState([]);   // 장별 업로드 진행률(%)
  const totalPhotoSizeText = (() => {
    const total = photos.reduce((sum, p) => sum + (p.size || 0), 0);
    if (!total) return "";
    return total >= 1024 * 1024 ? `${(total / 1024 / 1024).toFixed(1)}MB` : `${Math.round(total / 1024)}KB`;
  })();
  const fileInputRef = useRef(null);
  const [addressDetail, setAddressDetail] = useState("");
  // 주소를 시·군·구까지만 적는 방식 (장비야와 같은 꼴 · 대표 리뷰 11/30) — address 에 "서울 강남구" 처럼 들어간다
  const [regionOnly, setRegionOnly] = useState(false);
  const [regionSido, setRegionSido] = useState("");
  const [regionGu, setRegionGu] = useState("");
  const pickRegion = (sido, gu) => {
    setRegionSido(sido); setRegionGu(gu);
    setAddress(sido ? (gu ? `${sido} ${gu}` : sido) : "");
    setAddressDetail("");
  };
  const switchAddrMode = (only) => {
    if (only === regionOnly) return;
    setRegionOnly(only);
    setAddress(""); setAddressDetail(""); setRegionSido(""); setRegionGu("");
  };
  const [customInput, setCustomInput] = useState("");
  const [optionEtc, setOptionEtc] = useState(""); // 옵션 "기타(입력)" 텍스트
  const [showAddressSearch, setShowAddressSearch] = useState(false);
  const addressEmbedRef = useRef(null);

  // B2B 공통 필드
  const [workDate, setWorkDate] = useState("");
  const [workDatePicker, setWorkDatePicker] = useState("");
  const [workTimeMode, setWorkTimeMode] = useState("");
  const [workTimeStart, setWorkTimeStart] = useState("");
  const [workTimeEnd, setWorkTimeEnd] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("");   // 구 오더 표시용
  // 결제방식 — 선결제(prepay) / 후불(later). 형·대표님 확정 9/11. 금액 없는 유형은 선결제 불가.
  const [payMode, setPayMode] = useState("");
  // 정보공유 유형 보상 두 칸 (대표 지시 8/20)
  const [infoReward, setInfoReward] = useState("");
  const [contractBonus, setContractBonus] = useState("");
  // 정보공유 소개비(인센티브) — 정액/정률 (대표 9/15 리뷰)
  const [infoIncType, setInfoIncType] = useState("fixed");
  const [infoIncFixed, setInfoIncFixed] = useState(String(COMMON_B2B_FIELDS.infoIncentive.fixed.default));
  const [infoIncRate, setInfoIncRate] = useState(String(COMMON_B2B_FIELDS.infoIncentive.rate.default));
  const [b2bPriceType, setB2bPriceType] = useState("");
  const [b2bPriceAmount, setB2bPriceAmount] = useState("");
  // 팀원.기술자 구인 — 단가유형 대신 지급금액(금액 · 방식 · 시점), 소개수수료 없음 (대표 10/14)
  const [wageAmount, setWageAmount] = useState("");
  const [wageMethod, setWageMethod] = useState("");
  const [wageTiming, setWageTiming] = useState("");
  const [referralFeeType, setReferralFeeType] = useState("none");
  const [referralFeeFixed, setReferralFeeFixed] = useState("");
  const [referralFeeFixedCustom, setReferralFeeFixedCustom] = useState("");
  const [referralFeeRate, setReferralFeeRate] = useState("");
  const [referralFeeTimes, setReferralFeeTimes] = useState(""); // 배수 (정기청소 전용)
  // H-포인트 지급액 (대표 지시 8/6: 지급방법 블록을 없애고 유형에 H-포인트를 넣음)
  const [referralFeeHpoint, setReferralFeeHpoint] = useState("");
  const [referralFeeHpointCustom, setReferralFeeHpointCustom] = useState("");
  // 소개수수료 수령 수단 — 정률 · 정액으로 걸었을 때 꼭 고른다: any(상관없음) · transfer(일반계좌이체 받기) · pg(PG안전결제 받기) (대표 리뷰 11/27, config/referralReceive.js)
  const [referralReceive, setReferralReceive] = useState("");
  const [myAccount, setMyAccount] = useState(undefined); // 내 정산계좌 — undefined: 아직 안 읽음 · null: 없음
  // 구인 모집 인원 — "작업 총 인원 N명 중 모집 인원 M명" (대표 리뷰 11/21 · 11/24). 모집 인원은 숙련도별 인원 합계, 숙련도별 인원이 없을 때만 직접 적는다
  const [recruitTotal, setRecruitTotal] = useState("");
  const [recruitNeedManual, setRecruitNeedManual] = useState("");
  const [matchType, setMatchType] = useState("");
  // 보험 조건 — 기본 선택(홈프로 자유). 필수로 고르면 배정 뒤 홈프로가 건당·월·년 중 가입해야 체크인 (대표 9/15 카톡 8번)
  const [insuranceRequired, setInsuranceRequired] = useState(false);
  // 셀프 등록 오더 — 앱 밖에서 수주한 일을 본인이 등록해 보험·현장기록만 쓰는 오더 (대표 8/20). 소개수수료·매칭 없음
  // 대표 9/15 리뷰: 예약접수의 '등록 방식' 칸 삭제 → 안심케어 [셀프보장등록] 버튼이 /order/create?self=1 로 연다
  const [selfOrder, setSelfOrder] = useState(() => {
    try { return new URLSearchParams(window.location.search).get("self") === "1"; } catch { return false; }
  });
  // 셀프 등록은 보험 적용용 항목만(대표 9/12): 단가유형은 시공(공사)단가 하나
  useEffect(() => { if (selfOrder && b2bPriceType !== "fixed") setB2bPriceType("fixed"); }, [selfOrder, b2bPriceType]);
  const [directPhone, setDirectPhone] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  // 연락처 기본값 = 접수자(본인) 전화 자동셋팅
  useEffect(() => {
    if (userData?.phoneE164 && !contactPhone) setContactPhone(userData.phoneE164);
  }, [userData?.phoneE164]);

  const [step, setStep] = useState("form"); // "form" | "preview"
  const [helpPopup, setHelpPopup] = useState(null); // { title, items:[{name,desc}] | text }

  // ── 수정 모드: 기존 오더 내용 프리필 (한 번만) ──
  useEffect(() => {
    if (!editOrder) return;
    // 카테고리 개편으로 삭제된 카테고리(자재.장비, 기업보험 등)의 구 오더 —
    // 편집 폼이 빈 껍데기가 되므로 안내 후 돌려보낸다 (검수 7/28)
    if (editOrder.categoryId && !CATEGORIES.some((c) => c.id === editOrder.categoryId)) {
      window.alert("이 오더의 카테고리는 개편으로 삭제되어 수정할 수 없습니다.\n새 카테고리로 다시 접수해 주세요.");
      navigate(-1);
      return;
    }
    setSelectedCategory(editOrder.categoryId || "");
    const cfg = ORDER_FORM_CONFIG[editOrder.categoryId];
    const subs = editOrder.subcategories && editOrder.subcategories.length
      ? editOrder.subcategories
      : (editOrder.subcategory ? String(editOrder.subcategory).split(", ").filter(Boolean) : []);
    if (cfg?.subGroups && cfg.multiService && subs.length) {
      // 중복 서비스 카테고리 — 종목이 속한 서비스를 전부 복원
      //  저장 꼴은 "서비스 종목"(띄어쓰기) — 서비스 이름에도 띄어쓰기가 있어(창호 소수리) 가장 긴 이름부터 맞춘다 (대표 리뷰 11/02 중복선택 확대)
      const byLen = [...cfg.subGroups].sort((a, b) => b.label.length - a.label.length);
      const groupOf = (s) => byLen.find((g) => s === g.label || s.startsWith(g.label + " "));
      const labels = [];
      const keys = subs.map((s) => {
        const g = groupOf(s);
        if (!g) return s;
        if (!labels.includes(g.label)) labels.push(g.label);
        return s === g.label ? s : `${g.label}:${s.slice(g.label.length + 1)}`;
      });
      setSelectedServices(labels);
      setSelectedSub(keys);
    } else if (cfg?.subGroups && cfg.flatItems && subs.length) {
      // 한 층 카테고리(입주청소) — 종목 이름 그대로. 옛 "홈클리닝 이사청소" 꼴은 서비스 이름을 떼고 읽는다 (대표 리뷰 11/04)
      const byLen = [...cfg.subGroups].sort((a, b) => b.label.length - a.label.length);
      setSelectedSub(subs.map((s) => {
        const g = byLen.find((x) => s.startsWith(x.label + " "));
        return g ? s.slice(g.label.length + 1) : s;
      }).map((s) => (s === "입력" ? "기타" : s)));
    } else if (cfg?.subGroups && subs.length) {
      const grp = cfg.subGroups.find((g) => subs.some((s) => s === g.label || s.startsWith(g.label + " ")));
      if (grp) {
        setSelectedService(grp.label);
        setSelectedSub(subs.map((s) => s.startsWith(grp.label + " ") ? `${grp.label}:${s.slice(grp.label.length + 1)}` : s));
      } else {
        // 서비스 라벨 개편으로 구 오더의 그룹을 못 찾는 경우 — 옛 종목을 state 에 남기면
        // 새로 고른 종목과 섞여 저장되므로 비운다. 기존 값은 상세 요청내용에 힌트로 보존.
        setSelectedSub([]);
        setDetail((prev) => prev || `(기존 선택: ${subs.join(", ")})\n${editOrder.description || ""}`);
      }
    } else {
      setSelectedSub(subs);
    }
    setSelectedOptions(editOrder.options || []);
    setOptionEtc(editOrder.optionEtc || "");
    setBuildingType(editOrder.buildingType || "");
    if (editOrder.areaValue) {
      const m = /^(\d+(?:\.\d+)?)(.*)$/.exec(String(editOrder.areaValue));
      if (m) { setAreaValue(m[1]); if (m[2]) setAreaUnit(m[2]); }
    }
    setSpaceFields(editOrder.spaceFields || {});
    setSpaceType(editOrder.spaceType || "");
    setCustomInput(editOrder.customInput || "");
    // 검수 7/28: 수정 진입 시 복원 누락 → 저장할 때 null 로 덮어써 기존 값이 소멸하던 버그
    setAttrValues(editOrder.attrs || {});
    setInputValues(editOrder.inputs || {});
    // 도착 방식(현장도착 / 픽업위치) — 주소 단계에서 고르는 묶음. 옛 오더(체크 · 픽업장소 칸)도 같은 꼴이라 그대로 되살린다
    {
      const arrSec = (cfg?.inputSections || []).find((s) => s.arrivalChoice);
      const saved = arrSec ? editOrder.inputs?.[arrSec.key] : null;
      if (saved?.direct === "예") { setArrivalMode("site"); setPickupPlace(""); }
      else if (String(saved?.pickup ?? "").trim()) { setArrivalMode("pickup"); setPickupPlace(String(saved.pickup)); }
      else { setArrivalMode(""); setPickupPlace(""); }
    }
    // 구인 조건 체크 문구 — 지금 설정에 있는 것만 되살린다
    setWorkerTags(Array.isArray(editOrder.workerTags) ? editOrder.workerTags.filter((t) => (cfg?.checkTags || []).includes(t)) : []);
    setItemQty(editOrder.itemQty || {});
    setDetail(editOrder.description || "");
    // 주소 — 구버전 location 은 {sido, gu} 객체일 수 있어 문자열로 바꿔 쓴다.
    // 상세주소는 따로 저장된 addressDetail 이 있으면 그것, 없으면 location("주소 상세")에서 주소를 뺀 나머지 (수정 저장 때 상세주소가 지워지던 문제)
    const locStr = typeof editOrder.location === "string"
      ? editOrder.location
      : (editOrder.location && typeof editOrder.location === "object" ? [editOrder.location.sido, editOrder.location.gu].filter(Boolean).join(" ") : "");
    const baseAddr = typeof editOrder.address === "string" && editOrder.address ? editOrder.address : locStr;
    setAddress(baseAddr || "");
    if (editOrder.regionOnly) {
      const [sd, ...rest] = String(baseAddr || "").split(" ");
      setRegionOnly(true); setRegionSido(sd || ""); setRegionGu(rest.join(" "));
    }
    if (typeof editOrder.addressDetail === "string") setAddressDetail(editOrder.addressDetail);
    else setAddressDetail(baseAddr && locStr.startsWith(baseAddr) ? locStr.slice(baseAddr.length).trim() : "");
    // 기존 사진 — URL 그대로 칸에 보여 주고, 저장 때 남은 것 + 새로 올린 것을 합친다
    setPhotos((Array.isArray(editOrder.photos) ? editOrder.photos : [])
      .filter((u) => typeof u === "string" && u)
      .map((url) => ({ preview: url, url, existing: true, size: 0 })));
    setWorkDate(editOrder.workDate || "");
    setWorkDatePicker(editOrder.workDatePicker || "");
    if (typeof editOrder.workTime === "string" && editOrder.workTime) {
      if (editOrder.workTime.includes("시작")) {
        setWorkTimeMode("작업시작 설정");
        setWorkTimeStart(editOrder.workTime.replace("시작", "").trim());
      } else {
        setWorkTimeMode(editOrder.workTime);
      }
    }
    setContactPhone(editOrder.contactPhone || "");
    setCustomerPhone(editOrder.customerPhone || "");
    setB2bPriceType(editOrder.b2bPriceType || "");
    if (editOrder.wagePay) {
      setWageAmount(editOrder.wagePay.amount ? String(editOrder.wagePay.amount) : "");
      setWageMethod(editOrder.wagePay.method || "");
      setWageTiming(editOrder.wagePay.timing || "");
    }
    setB2bPriceAmount(editOrder.b2bPriceAmount ? String(editOrder.b2bPriceAmount) : "");
    setPayMode(editOrder.payMode || (editOrder.paymentMethod === "선결제" ? "prepay" : editOrder.paymentMethod ? "later" : ""));
    setInfoReward(editOrder.infoReward ? String(editOrder.infoReward) : "");
    if (editOrder.infoIncentive?.type === "rate") { setInfoIncType("rate"); setInfoIncRate(String(editOrder.infoIncentive.rate || "")); }
    else if (editOrder.infoIncentive?.type === "fixed") { setInfoIncType("fixed"); setInfoIncFixed(String(editOrder.infoIncentive.amount || "")); }
    else if (["none", "propose"].includes(editOrder.infoIncentive?.type)) setInfoIncType(editOrder.infoIncentive.type);
    setContractBonus(editOrder.contractBonus ? String(editOrder.contractBonus) : "");
    if (editOrder.referralFee && editOrder.referralFee.type) {
      setReferralFeeType(editOrder.referralFee.type);
      if (editOrder.referralFee.type === "fixed") {
        const amt = Number(editOrder.referralFee.amount) || 0;
        if (COMMON_B2B_FIELDS.referralFee.fixedAmounts.includes(amt)) setReferralFeeFixed(String(amt));
        else { setReferralFeeFixed("custom"); setReferralFeeFixedCustom(String(amt)); }
      } else if (editOrder.referralFee.type === "rate") {
        setReferralFeeRate(String(editOrder.referralFee.rate));
      } else if (editOrder.referralFee.type === "multiple") {
        setReferralFeeTimes(String(editOrder.referralFee.times || ""));
      } else if (editOrder.referralFee.type === "hpoint") {
        const amt = Number(editOrder.referralFee.point) || 0;
        if (COMMON_B2B_FIELDS.referralFee.hpointAmounts.includes(amt)) setReferralFeeHpoint(String(amt));
        else { setReferralFeeHpoint("custom"); setReferralFeeHpointCustom(String(amt)); }
      }
    }
    // 수령 수단이 없는 예전 오더는 계좌이체로 본다 (config/referralReceive.js)
    setReferralReceive(editOrder.referralReceiveMethod || (["rate", "fixed"].includes(editOrder.referralFee?.type) ? "transfer" : ""));
    setMatchType(editOrder.matchType || "");
    setSelfOrder(!!editOrder.selfOrder);
    setInsuranceRequired(editOrder.insuranceRequired === true);
    setInsurancePreferred(editOrder.insurancePreferred === true);
    setDirectPhone(editOrder.directPhone || "");
  }, [editOrder]);

  // ── AI 견적에서 넘어온 경우: 카테고리 · 서비스/종목 · 공간 · 면적 · 설명을 미리 채운다 (한 번만) ──
  //  AI 견적의 세부 항목은 대부분 접수 폼의 '서비스'(subGroups 라벨), 일부는 '종목'과 이름이 같다.
  //  자리를 못 찾은 값은 버리지 않고 상세 요청내용 끝에 한 줄로 남긴다.
  const aiPrefilledRef = useRef(false);
  const aiAreaRef = useRef(null); // 면적은 카테고리 기본 면적 effect 가 덮지 않게 그쪽에서 꺼내 쓴다
  useEffect(() => {
    if (!aiPrefill || aiPrefilledRef.current) return;
    aiPrefilledRef.current = true;
    const catId = aiPrefill.categoryId;
    const cat = CATEGORIES.find((c) => c.id === catId);
    const cfg = ORDER_FORM_CONFIG[catId];
    const subs = (Array.isArray(aiPrefill.subcategories) ? aiPrefill.subcategories : []).filter(Boolean);
    const norm = (v) => String(v || "").replace(/\s+/g, "");
    const leftover = [];
    setSelectedCategory(catId);
    if (cfg?.subGroups) {
      const groups = cfg.subGroups;
      const pickedGroups = [];
      const pickedItems = [];
      subs.forEach((sv) => {
        const g = groups.find((x) => norm(x.label) === norm(sv));
        if (g) { if (!pickedGroups.includes(g.label)) pickedGroups.push(g.label); return; }
        const gi = groups.find((x) => (x.items || []).some((it) => norm(it) === norm(sv)));
        if (gi) {
          const item = gi.items.find((it) => norm(it) === norm(sv));
          if (!pickedGroups.includes(gi.label)) pickedGroups.push(gi.label);
          pickedItems.push(`${gi.label}:${item}`);
          return;
        }
        leftover.push(sv);
      });
      if (cfg.flatItems) {
        // 한 층 카테고리 — 종목 이름만 담는다. 묶음 이름(홈클리닝)만 맞은 값은 자리가 없으니 상세 요청내용에 남긴다
        setSelectedSub(pickedItems.map((k) => k.split(":")[1]));
        if (!pickedItems.length) pickedGroups.forEach((l) => leftover.push(l));
      } else if (cfg.multiService) {
        setSelectedServices(pickedGroups);
        setSelectedSub(pickedItems);
      } else if (pickedGroups.length) {
        // 한 번에 서비스 하나만 고를 수 있다 — 첫 서비스만 잡고 나머지는 상세 요청내용에 남긴다
        const first = pickedGroups[0];
        setSelectedService(first);
        setSelectedSub(first === "기타" ? ["기타:기타"] : pickedItems.filter((k) => k.startsWith(`${first}:`)));
        pickedGroups.slice(1).forEach((l) => leftover.push(l));
        pickedItems.filter((k) => !k.startsWith(`${first}:`)).forEach((k) => leftover.push(k.split(":")[1]));
      }
    } else if (cat?.subcategories?.length) {
      const ok = subs.filter((sv) => cat.subcategories.includes(sv));
      setSelectedSub(ok);
      subs.filter((sv) => !ok.includes(sv)).forEach((sv) => leftover.push(sv));
    }
    // 공간 — 접수 폼에 건물유형 칩이 있으면 그쪽, 없으면 공간유형
    const sp = aiPrefill.spaceType || "";
    if (sp && !cfg?.noBuildingType) {
      if (cfg?.buildingTypes) { if (cfg.buildingTypes.includes(sp)) setBuildingType(sp); else leftover.push(`공간 ${sp}`); }
      else if (SPACE_TYPES.includes(sp)) setSpaceType(sp);
    }
    // 면적 — "30평" · "100m²" 같은 자유 입력
    const areaText = String(aiPrefill.area || "").trim();
    if (areaText) {
      const m = /(\d+(?:\.\d+)?)\s*(평|m2|m²|㎡|제곱미터)?/i.exec(areaText);
      const units = cfg?.areaInput ? (Array.isArray(cfg.areaInput) ? cfg.areaInput : ["평", "m2"]) : null;
      if (m && units) {
        const u = m[2] ? (m[2] === "평" ? "평" : "m2") : "";
        aiAreaRef.current = { cat: catId, value: m[1], unit: u && units.includes(u) ? u : "" };
      } else {
        leftover.push(`면적 ${areaText}`);
      }
    }
    const desc = String(aiPrefill.description || "").trim();
    const extra = leftover.length ? `AI 견적에서 고른 항목: ${leftover.join(", ")}` : "";
    const text = [desc, extra].filter(Boolean).join("\n");
    if (text) setDetail(text);
  }, [aiPrefill]);

  const category = CATEGORIES.find((c) => c.id === selectedCategory);
  const formConfig = ORDER_FORM_CONFIG[selectedCategory];
  // (검수 7/28 제거) 구 SERVICE_FORM_MAP — 서비스 라벨로 옛 config(move_cleaning 등)에
  // 우회하던 매핑. 라벨 개편으로 매핑이 어긋나 새 사양(attrSections)이 가려지거나
  // 무관한 섹션이 노출되던 원인. 이제 카테고리 자신의 config 하나만 쓴다.
  const detailConfig = formConfig;
  // 중복 서비스 카테고리(가전분해청소)는 여러 서비스를 동시에 고른다 — activeServices 가 지금 고른 서비스 전부
  const multiService = !!formConfig?.multiService;
  // 한 층 카테고리(입주청소) — 서비스 층 없이 종목이 곧 '서비스 선택'(중복선택). 키는 서비스 이름 없이 종목 이름 그대로 (대표 리뷰 11/04)
  //  activeServices 는 묶음 라벨 하나로 채워 showDetail · services 조건이 그대로 돌게 한다
  const flatItems = !!formConfig?.flatItems && !!formConfig?.subGroups?.length;
  const flatGroup = flatItems ? formConfig.subGroups[0] : null;
  const activeServices = multiService ? selectedServices
    : flatItems ? (selectedSub.length ? [flatGroup.label] : [])
    : (selectedService ? [selectedService] : []);
  // subGroups(서비스 선택) 카테고리는 서비스 고른 뒤에 상세필드 노출
  const showDetail = !formConfig?.subGroups || activeServices.length > 0;
  // 종목(item) 단위 조건 (대표 리뷰 11/02 — 정리수납)
  //  items            : 그 종목 중 하나를 골랐을 때만
  //  hideWhenOnlyItems: 고른 종목이 전부 이 목록 안이면 숨김 (정리수납만 골랐을 때 옵션선택 숨김)
  const pickedItemNames = selectedSub.map((k) => (k.includes(":") ? k.split(":")[1] : k));
  const passItemCond = (sec) => {
    if (Array.isArray(sec.items) && !pickedItemNames.some((n) => sec.items.includes(n))) return false;
    if (Array.isArray(sec.hideWhenOnlyItems) && pickedItemNames.length > 0 && pickedItemNames.every((n) => sec.hideWhenOnlyItems.includes(n))) return false;
    return true;
  };
  // attrSections 에 services 배열이 있으면 해당 서비스 선택 시에만 표시
  const visibleAttrSections = (detailConfig?.attrSections || []).filter(
    (sec) => (!sec.services || sec.services.some((sv) => activeServices.includes(sv))) && passItemCond(sec)
  );
  // 구인 모집 인원 설정 (orderFormConfig worker_call.recruit). 모집 묶음으로 접수된 오더를 수정할 때는
  // 인원 · 숙련도를 잠근다 — 오더 한 건이 자리 하나라 숫자를 바꾸면 묶음(recruit)과 어긋난다
  const recruitCfg = detailConfig?.recruit || null;
  const recruitEditLock = isEdit && !!editOrder?.recruit && !!recruitCfg;
  // 속성 칩 섹션 — afterQty 가 붙은 섹션(제조사 등)은 선택 품목 수량 아래에 그린다 (대표 9/15 리뷰)
  const renderAttrSection = (sec) => {
    const picked = attrValues[sec.key] || [];
    const locked = recruitEditLock && recruitCfg.skillAttr === sec.key;
    return (
      <Section key={sec.key}>
        {sec.descs ? (
          <LabelRow>
            <Label style={{ marginBottom: 0 }}>{sec.label}{sec.multi ? " (중복선택 가능)" : ""}</Label>
            <HelpBtn
              type="button"
              onClick={() => setHelpPopup({ title: `${sec.label} 안내`, items: sec.options.filter((o) => sec.descs[o]).map((o) => ({ name: o, desc: sec.descs[o] })) })}
            >?</HelpBtn>
          </LabelRow>
        ) : (
          <Label>{sec.label}{sec.multi ? " (중복선택 가능)" : ""}</Label>
        )}
        <ChipGrid style={sec.descs ? { marginTop: 12 } : undefined}>
          {sec.options.map((opt) => {
            const on = picked.includes(opt);
            return (
              <Chip
                key={opt}
                $selected={on}
                disabled={locked}
                style={locked ? { opacity: on ? 1 : 0.45, cursor: "default" } : undefined}
                onClick={() => setAttrValues((prev) => {
                  const cur = prev[sec.key] || [];
                  if (sec.multi) {
                    return { ...prev, [sec.key]: cur.includes(opt) ? cur.filter((v) => v !== opt) : [...cur, opt] };
                  }
                  return { ...prev, [sec.key]: cur.includes(opt) ? [] : [opt] };
                })}
              >
                {opt}
              </Chip>
            );
          })}
        </ChipGrid>
      </Section>
    );
  };
  // inputSections 조건부 표시 (대표 지시 8/5)
  //  whenItems: 특정 종목(부분청소 등)을 골랐을 때만  ·  whenAttr: 특정 속성값(옵션 '기타')을 골랐을 때만
  // 도착 방식(현장도착 / 픽업위치) 묶음 — 다른 입력 묶음처럼 그리지 않고 주소 단계에서 따로 고른다 (구인, 대표 리뷰 11/21)
  const arrivalSec = (Array.isArray(detailConfig?.inputSections) ? detailConfig.inputSections : []).find((sec) => sec.arrivalChoice) || null;
  const fullAddress = addressDetail.trim() ? `${address} ${addressDetail.trim()}` : address;
  const visibleInputSections = (Array.isArray(detailConfig?.inputSections) ? detailConfig.inputSections : []).filter((sec) => {
    if (sec.arrivalChoice) return false;
    if (sec.services && !sec.services.some((sv) => activeServices.includes(sv))) return false;
    if (!passItemCond(sec)) return false;
    if (sec.whenItems) {
      const picked = selectedSub.some((k) => sec.whenItems.includes(k.includes(":") ? k.split(":")[1] : k));
      if (!picked) return false;
    }
    if (sec.whenAttr) {
      const vals = attrValues[sec.whenAttr.key] || [];
      if (!vals.includes(sec.whenAttr.value)) return false;
    }
    return true;
  });
  // 건물유형 섹션을 아예 쓰지 않는 카테고리 — 대체 노출되는 공간유형까지 함께 끈다 (대표 지시 8/6)
  //  단 buildingTypeItems 종목(정리수납)을 골랐으면 건물유형 칩을 연다 (대표 리뷰 11/02)
  const buildingByItem = Array.isArray(detailConfig?.buildingTypeItems) && pickedItemNames.some((n) => detailConfig.buildingTypeItems.includes(n));
  const hideBuildingType = !!detailConfig?.noBuildingType && !buildingByItem;
  // 지금 화면에 떠 있는 속성 칩 섹션 키 — 숨은 섹션에 남은 선택값이 저장 · 미리보기에 새지 않게 (대표 리뷰 11/02)
  const visibleAttrKeys = new Set(showDetail ? visibleAttrSections.map((sec) => sec.key) : []);
  // 수량 — 지금 고른 종목 것만 (종목을 뺐는데 전에 넣은 수량이 남아 저장되던 문제)
  const pickedItemQty = selectedSub
    .filter((k) => Number(itemQty[k]) > 0)
    .map((k) => [k, itemQty[k]]);
  // 수량 줄 이름 — 여러 서비스에서 같은 종목 이름(기타 · 줄눈 보수 등)이 겹치면 서비스 이름을 붙인다
  const qtyNameOf = (key) => {
    const name = key.includes(":") ? key.split(":")[1] : key;
    const dup = selectedSub.filter((k) => (k.includes(":") ? k.split(":")[1] : k) === name).length > 1;
    return dup && key.includes(":") ? `${key.split(":")[0]} ${name}` : name;
  };
  // 지금 화면에 실제로 떠 있는 입력 필드 (숨은 필드의 잔여값이 저장·미리보기에 새지 않게)
  // inputSections 한 묶음 렌더 — afterItems 묶음(부분청소 개소)은 종목 선택 바로 아래, 나머지는 옵션·건물유형 뒤
  const renderInputSection = (sec) => {
            // 필드 단위 조건 (대표 지시 8/7)
            //  whenAttr       : 위 속성에서 그 값을 골랐을 때만 (숙련도별 인원)
            //  hideWhenChecked: 같은 섹션의 체크 필드가 켜져 있으면 숨김 (현장 직행 시 픽업장소)
            const fields = sec.fields.filter((f) => {
              if (f.whenAttr && !(attrValues[f.whenAttr.key] || []).includes(f.whenAttr.value)) return false;
              if (f.hideWhenChecked && inputValues[sec.key]?.[f.hideWhenChecked] === "예") return false;
              return true;
            });
            if (!fields.length) return null;
            const locked = recruitEditLock && recruitCfg.crewSection === sec.key; // 모집 묶음 오더 수정 — 인원은 못 바꾼다
            return (
            <Section key={sec.key}>
              <Label>{sec.label}</Label>
              <FieldsGrid>
              {fields.map((f) => {
                const val = inputValues[sec.key]?.[f.key] ?? "";
                const setVal = (v) => setInputValues((prev) => ({
                  ...prev,
                  [sec.key]: { ...(prev[sec.key] || {}), [f.key]: v },
                }));
                if (f.type === "check") {
                  return (
                    <CheckRow key={f.key} style={{ marginBottom: 12 }}>
                      <input type="checkbox" checked={val === "예"} onChange={(e) => setVal(e.target.checked ? "예" : "")} />
                      {f.label}
                    </CheckRow>
                  );
                }
                return (
                  <FieldRow key={f.key} $wide={f.type === "select"} $span2={!["number", "date", "time", "select"].includes(f.type)}>
                    <InputFieldLabel>{f.label}</InputFieldLabel>
                    {f.type === "select" ? (
                      <ChipGrid style={{ flex: 1 }}>
                        {f.options.map((opt) => (
                          <Chip key={opt} $selected={val === opt} onClick={() => setVal(val === opt ? "" : opt)}>{opt}</Chip>
                        ))}
                      </ChipGrid>
                    ) : (
                      <Input
                        type={f.type === "number" ? "number" : f.type === "date" ? "date" : f.type === "time" ? "time" : "text"}
                        min={f.type === "number" ? "0" : undefined}
                        inputMode={f.type === "number" ? "numeric" : undefined}
                        placeholder={f.placeholder || ""}
                        value={val}
                        disabled={locked}
                        onChange={(e) => setVal(e.target.value)}
                        style={locked ? { flex: 1, background: "#f3f5f7", color: THEME.text } : { flex: 1 }}
                      />
                    )}
                    {f.unit && f.type !== "select" ? <FieldUnit>{f.unit}</FieldUnit> : null}
                  </FieldRow>
                );
              })}
              </FieldsGrid>
            </Section>
            );
  };

  const visibleFieldsOf = (sec) => sec.fields.filter((f) => {
    if (f.whenAttr && !(attrValues[f.whenAttr.key] || []).includes(f.whenAttr.value)) return false;
    if (f.hideWhenChecked && inputValues[sec.key]?.[f.hideWhenChecked] === "예") return false;
    return true;
  });

  // ── 구인 모집 인원 (대표 리뷰 11/21 · 11/24) — "작업 총 인원 N명 중 모집 인원 M명"
  //  모집 인원 = 지금 화면에 떠 있는 숙련도별 인원 합계. 숙련도별 인원을 안 적었으면 직접 적은 숫자.
  //  접수하면 모집 인원만큼 같은 내용의 오더가 올라간다(RecruitService.createRecruitOrders).
  const crewCounts = (() => {
    if (!recruitCfg) return [];
    const sec = visibleInputSections.find((s) => s.key === recruitCfg.crewSection);
    if (!sec) return [];
    return visibleFieldsOf(sec)
      .map((f) => [f.key, Math.max(0, Math.floor(Number(inputValues[sec.key]?.[f.key]) || 0))])
      .filter(([, n]) => n > 0);
  })();
  const crewSum = crewCounts.reduce((a, [, n]) => a + n, 0);
  const recruitNeed = crewSum > 0 ? crewSum : Math.floor(Number(recruitNeedManual) || 0);
  const recruitTotalNum = Math.floor(Number(recruitTotal) || 0);
  const recruitMax = Math.min(Number(recruitCfg?.maxNeed) || RECRUIT_MAX_NEED, RECRUIT_MAX_NEED);
  // 새로 접수할 때는 입력 칸, 모집 묶음 오더를 수정할 때는 읽기만. 예전 구인 오더(recruit 없음) 수정에는 안 나온다
  const showRecruit = !!recruitCfg && !selfOrder && showDetail && (!isEdit || !!editOrder?.recruit);

  // 면적 기본값 — config 의 areaDefault (전문청소 20평, 대표 지시 8/5)
  // 수정 모드에서는 기존 입력값을 덮지 않는다.
  useEffect(() => {
    if (isEdit) return;
    // AI 견적에서 면적을 들고 왔으면 그 값을 먼저 쓴다 (같은 카테고리일 때 한 번만)
    const ai = aiAreaRef.current;
    if (ai && ai.cat === selectedCategory) {
      aiAreaRef.current = null;
      setAreaValue(ai.value);
      if (ai.unit) setAreaUnit(ai.unit);
      return;
    }
    const def = ORDER_FORM_CONFIG[selectedCategory]?.areaDefault;
    setAreaValue(def ? String(def) : "");
  }, [selectedCategory, isEdit]);

  // Daum 주소 API 스크립트 로드
  useEffect(() => {
    if (document.getElementById("daum-postcode-script")) return;
    const script = document.createElement("script");
    script.id = "daum-postcode-script";
    script.src = "//t1.daumcdn.net/mapjsapi/bundle/postcode/prod/postcode.v2.js";
    script.async = true;
    document.head.appendChild(script);
  }, []);

  const openDaumPostcode = () => {
    if (!window.daum?.Postcode) {
      alert("주소 검색 서비스를 불러오는 중입니다. 잠시 후 다시 시도해주세요.");
      return;
    }
    setShowAddressSearch(true);
  };

  useEffect(() => {
    if (!showAddressSearch || !addressEmbedRef.current) return;
    if (!window.daum?.Postcode) return;
    new window.daum.Postcode({
      oncomplete: (data) => {
        const addr = data.userSelectedType === "R" ? data.roadAddress : data.jibunAddress;
        setAddress(addr);
        setAddressDetail("");
        setShowAddressSearch(false);
      },
      width: "100%",
      height: "100%",
    }).embed(addressEmbedRef.current);
  }, [showAddressSearch]);

  const handlePhotoAdd = async (e) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    const remaining = Math.max(0, MAX_PHOTOS - photos.length); // 기존 사진이 한도를 넘는 옛 오더면 0
    const toProcess = files.slice(0, remaining);
    e.target.value = "";
    if (toProcess.length === 0) return;
    setCompressing(true);
    try {
      // 한 장이 실패해도 나머지는 넣는다 — 실패한 장 수만 알린다
      const results = await Promise.allSettled(
        toProcess.map(async (f) => {
          const blob = await resizeAndCompress(f);
          return { preview: URL.createObjectURL(blob), blob, originalSize: f.size, size: blob.size };
        })
      );
      const newPhotos = results.filter((r) => r.status === "fulfilled").map((r) => r.value);
      const failed = results.length - newPhotos.length;
      if (newPhotos.length) setPhotos((prev) => [...prev, ...newPhotos]);
      if (failed) showToast(`사진 ${failed}장을 불러오지 못했어요. 다른 사진으로 다시 골라 주세요`);
    } catch (err) {
      console.error("사진 압축 실패:", err);
      showToast("사진을 불러오지 못했어요. 다시 골라 주세요");
    } finally {
      setCompressing(false);
    }
  };

  const handlePhotoRemove = (idx) => {
    setPhotos((prev) => {
      const p = prev[idx];
      if (p && !p.existing && p.preview) URL.revokeObjectURL(p.preview); // 기존 사진(URL)은 되돌릴 게 없다
      return prev.filter((_, i) => i !== idx);
    });
    setUploadProgress([]);
  };

  const handleSubToggle = (sub) => {
    setSelectedSub((prev) =>
      prev.includes(sub) ? prev.filter((s) => s !== sub) : [...prev, sub]
    );
  };

  const handleOptionToggle = (opt) => {
    setSelectedOptions((prev) =>
      prev.includes(opt) ? prev.filter((o) => o !== opt) : [...prev, opt]
    );
  };

  // 구인 조건 체크 문구 — 고른 것을 상세 요청내용에 "[초보X] [대타X]" 한 줄로 붙이고, 풀면 그 줄에서도 뺀다 ('전화먼저 주세요!'와 같은 결)
  const workerTagLine = (tags) => tags.map((t) => `[${t}]`).join(" ");
  const toggleWorkerTag = (tag) => {
    const all = Array.isArray(detailConfig?.checkTags) ? detailConfig.checkTags : [];
    const next = workerTags.includes(tag)
      ? workerTags.filter((t) => t !== tag)
      : all.filter((t) => workerTags.includes(t) || t === tag); // 설정에 적힌 순서대로
    const oldLine = workerTagLine(workerTags);
    const newLine = workerTagLine(next);
    setWorkerTags(next);
    setDetail((prev) => {
      let base = prev || "";
      if (oldLine) base = base.includes("\n" + oldLine) ? base.replace("\n" + oldLine, "") : base.replace(oldLine, "");
      if (!newLine) return base;
      return base ? `${base}\n${newLine}` : newLine;
    });
  };

  // 카테고리 변경 시 폼 상태 초기화
  const resetForm = () => {
    setSelectedSub([]);
    setSelectedOptions([]);
    setBuildingType("");
    setAreaValue("");
    setSpaceFields({});
    setDetail("");
    setCallFirst(false);
    setWorkerTags([]);
    setArrivalMode("");
    setPickupPlace("");
    setSchedule("");
    setSpaceType("");
    setCustomInput("");
    setOptionEtc("");
    setAttrValues({});
    setInputValues({});
    setItemQty({});
    setSelectedService("");
    setSelectedServices([]);
    setRecruitTotal("");
    setRecruitNeedManual("");
  };

  // 금액이 정해진 유형(시공금액·잔금)만 선결제 가능 — H-포인트 유형은 대금이 H-포인트라 결제방식 칸 자체가 없다 (형 확정 9/12)
  const isPricedType = COMMON_B2B_FIELDS.priceType.pricedTypes.includes(b2bPriceType);
  const isInfoType = b2bPriceType === "info";
  const isWorkerCall = selectedCategory === "worker_call";
  // 카테고리 한정 선택지(정기청소 전용 도급·매매·배수) 거르기
  const forThisCategory = (o) => !o.onlyCategories || o.onlyCategories.includes(selectedCategory);
  useEffect(() => {
    if (selectedCategory === "regular_cleaning") return;
    if (b2bPriceType === "contract" || b2bPriceType === "sale") setB2bPriceType("");
    if (referralFeeType === "multiple") setReferralFeeType("none");
  }, [selectedCategory, b2bPriceType, referralFeeType]);
  // 잔금 유형은 소개수수료 없음 — 접수자가 선수금으로 몫을 이미 챙긴 셈 (대표 확정 9/13)
  const isBalanceType = b2bPriceType === "balance";
  // 소개수수료 수령 수단을 골라야 하나 — 돈으로 받는 소개수수료(정률 · 정액)를 걸었을 때만 (대표 리뷰 11/27).
  //  H-포인트 소개수수료 · 배수 · 미설정 · 정보공유 · 잔금 · 구인 · 셀프등록에는 없다
  const needsReferralReceive = !isInfoType && !isBalanceType && !isWorkerCall && !selfOrder && (referralFeeType === "rate" || referralFeeType === "fixed");
  // PG안전결제(또는 상관없음)로 받으면 카드로 결제된 돈을 내 정산계좌로 정산받는다 → 계좌가 없으면 그 자리에서 알려 준다
  const myUidForAccount = user?.uid || userData?.uid || "";
  useEffect(() => {
    if (!needsReferralReceive || myAccount !== undefined || !myUidForAccount) return;
    if (referralReceive !== "pg" && referralReceive !== "any") return;
    let alive = true;
    getUserAccount(myUidForAccount).then((acc) => { if (alive) setMyAccount(acc || null); }).catch(() => {});
    return () => { alive = false; };
  }, [needsReferralReceive, referralReceive, myAccount, myUidForAccount]);
  // 소개수수료 정률 상한 — 선결제 30% · 후불 15% (결제방식 안 골랐으면 후불 기준)
  // 소개수수료 상한 없음 — 대표 9/12 회신 "소개비 상한 수치 해당 없습니다". rateCap 은 구 오더 호환용으로만 남김
  const referralRateCap = Infinity;
  const referralRates = COMMON_B2B_FIELDS.referralFee.rates.filter((r) => r <= referralRateCap);
  // 유형이 바뀌어 선결제가 불가능해지면 결제방식 초기화, 상한 넘는 정률은 지운다
  useEffect(() => { if (payMode === "prepay" && !isPricedType) setPayMode(""); }, [isPricedType, payMode]);
  // 단가유형 H-포인트 = 대금을 H-포인트로 받는 오더: 소개수수료도 H-포인트로 고정, 결제방식(선결제/후불)은 없음. 다른 유형으로 바꾸면 H-포인트 소개수수료는 해제 (형 확정 9/12)
  useEffect(() => {
    // 10/26 대표: H-포인트 유형도 소개수수료를 미설정 · 정률 · 정액 · H-포인트 중에서 고른다 (자동 고정 해제)
    if (b2bPriceType === "hpoint") { if (payMode) setPayMode(""); }
    else if (referralFeeType === "hpoint") setReferralFeeType("none");
  }, [b2bPriceType, referralFeeType, payMode]);
  useEffect(() => { if (referralFeeRate && Number(referralFeeRate) > referralRateCap) setReferralFeeRate(""); }, [referralRateCap, referralFeeRate]);
  useEffect(() => { if ((isInfoType || isBalanceType || isWorkerCall) && referralFeeType !== "none") setReferralFeeType("none"); }, [isInfoType, isBalanceType, isWorkerCall, referralFeeType]);
  useEffect(() => { if (isWorkerCall && b2bPriceType) setB2bPriceType(""); }, [isWorkerCall, b2bPriceType]);

  // "일급 200,000원 · 당일 지급" / "협의 · 월 단위 지급"
  // 목록 화면(PayFlowService.formatPriceType)과 같은 문구가 되도록 같은 함수를 쓴다
  const wageText = () => formatWagePay({ amount: wageAmount, method: wageMethod, timing: wageTiming });

  const validateForm = () => {
    if (!selectedCategory) { showToast("카테고리를 선택해주세요"); return false; }
    if (selectedSub.length === 0 && formConfig?.subGroups) { showToast(flatItems ? "서비스를 선택해주세요" : "세부 항목을 선택해주세요"); return false; }
    // 고른 종목마다 수량을 넣어야 접수 (침대·소파·카페트, 대표 리뷰 11/02)
    if (formConfig?.qtyPerSelected?.required) {
      const missing = selectedSub.find((k) => !(Number(itemQty[k]) > 0));
      if (missing) { showToast(`${qtyNameOf(missing)} 수량을 입력해주세요`); return false; }
    }
    if (!workDate) { showToast("작업날짜를 선택해주세요"); return false; }
    if (workDate === "예약날짜" && !workDatePicker) { showToast("예약날짜(달력)를 선택해주세요"); return false; }
    if (workDate === "예약날짜" && workDatePicker > reserveMaxDate()) { showToast("예약날짜는 오늘부터 1개월 안에서 골라주세요"); return false; }
    if (!address.trim()) { showToast(regionOnly ? "시/도를 선택해주세요" : "주소를 입력해주세요"); return false; }
    // 구인 — 주소 아래에서 현장도착 / 픽업위치 중 하나를 고르고, 픽업위치면 장소를 적어야 한다 (대표 리뷰 11/21)
    if (arrivalSec) {
      if (!arrivalMode) { showToast("현장도착 · 픽업위치 중 하나를 골라주세요"); return false; }
      if (arrivalMode === "pickup" && !pickupPlace.trim()) { showToast("픽업위치를 입력해주세요"); return false; }
    }
    if (!detail.trim()) { showToast("요청 내용을 입력해주세요"); return false; }
    if (priceType === "direct" && !directPrice) { showToast("금액을 입력해주세요"); return false; }
    if (isWorkerCall) {
      if (!wageMethod) { showToast("지급 방식을 선택해주세요"); return false; }
      if (wageMethod !== "협의" && !(Number(wageAmount) > 0)) { showToast("지급 금액을 입력해주세요"); return false; }
      if (!wageTiming) { showToast("지급 시점을 선택해주세요"); return false; }
    }
    // 구인 모집 인원 — 새로 접수할 때만 (수정은 숫자를 못 바꾼다)
    if (recruitCfg && !isEdit && !selfOrder) {
      if (!(recruitNeed >= 1)) { showToast("모집 인원을 입력해주세요"); return false; }
      if (recruitNeed > recruitMax) { showToast(`모집 인원은 한 번에 ${recruitMax}명까지 접수할 수 있어요`); return false; }
      if (!(recruitTotalNum >= 1)) { showToast("작업 총 인원을 입력해주세요"); return false; }
      if (recruitTotalNum < recruitNeed) { showToast(`작업 총 인원(${recruitTotalNum}명)이 모집 인원(${recruitNeed}명)보다 적어요`); return false; }
    }
    // 단가유형 · 금액 — 구인(worker_call)은 이 칸이 없고 위 지급금액 검사만 한다
    if (!isWorkerCall) {
      const ptOpt = COMMON_B2B_FIELDS.priceType.options.find((o) => o.value === b2bPriceType);
      if (!b2bPriceType) { showToast("단가유형을 선택해주세요"); return false; }
      if (AMOUNT_PRICE_TYPES.includes(b2bPriceType) && !(Number(b2bPriceAmount) > 0)) {
        showToast(`${ptOpt?.label || "단가"} 금액을 입력해주세요`); return false;
      }
    }
    // 소개수수료 — 칸이 보일 때(정보공유 · 잔금 · 셀프 · 구인 제외)만. 정액 · 정률 · H-포인트를 골랐으면 액수가 있어야 한다
    if (!isWorkerCall && !isInfoType && !isBalanceType && !selfOrder) {
      if (referralFeeType === "fixed") {
        const amt = referralFeeFixed === "custom" ? Number(referralFeeFixedCustom) : Number(referralFeeFixed);
        if (!(amt > 0)) { showToast("소개수수료 정액 금액을 선택하거나 입력해주세요"); return false; }
      } else if (referralFeeType === "rate") {
        if (!(Number(referralFeeRate) > 0)) { showToast("소개수수료 정률(%)을 선택해주세요"); return false; }
      } else if (referralFeeType === "hpoint") {
        const pt = referralFeeHpoint === "custom" ? Number(referralFeeHpointCustom) : Number(referralFeeHpoint);
        if (!(pt > 0)) { showToast("소개수수료 H-포인트를 선택하거나 입력해주세요"); return false; }
      }
    }
    if (referralFeeType === "multiple" && !(Number(referralFeeTimes) > 0)) { showToast("소개수수료 배수를 숫자로 입력해주세요"); return false; }
    // 소개수수료를 정률 · 정액으로 걸었으면 수령 수단은 필수 (대표 리뷰 11/27)
    if (needsReferralReceive && !REFERRAL_RECEIVE_OPTIONS.some((o) => o.value === referralReceive)) { showToast("소개수수료 수령 수단을 선택해주세요"); return false; }
    // 홈프로 선택(매칭방식) — 셀프보장등록은 칸이 없다
    if (!selfOrder) {
      if (!matchType) { showToast("홈프로 선택(빠른배정 · 비교선정 · 지정배정)을 골라주세요"); return false; }
      if (matchType === "direct") {
        const raw = String(directPhone || "").trim();
        if (!raw) { showToast("지정할 홈프로 전화번호를 입력해주세요"); return false; }
        const digits = raw.replace(/[\s-]/g, "").replace(/^\+82/, "0");
        if (!/^010\d{7,8}$/.test(digits)) { showToast("지정할 홈프로 전화번호를 010으로 시작하는 번호로 정확히 입력해주세요"); return false; }
      }
    }
    if (b2bPriceType === "info") {
      const inc = COMMON_B2B_FIELDS.infoIncentive;
      if (infoIncType === "fixed") {
        const v = Number(infoIncFixed);
        if (!(v >= inc.fixed.min && v <= inc.fixed.max)) { showToast(`정액 소개비는 ${inc.fixed.min.toLocaleString()}원 ~ ${inc.fixed.max.toLocaleString()}원 사이로 입력해주세요`); return false; }
      } else if (infoIncType === "rate") {
        const v = Number(infoIncRate);
        if (!(v >= inc.rate.min && v <= inc.rate.max)) { showToast(`정률 소개비는 ${inc.rate.min}% ~ ${inc.rate.max}% 사이로 입력해주세요`); return false; }
      }
    }
    // 시공금액 · 잔금 300만원 상한은 없앴다 — 시공대금 카드 결제 링크를 빼면서 같이 (대표 리뷰 11/27. 10/15 PG 심사 때 넣었던 것)
    if (payMode === "prepay" && !(isPricedType && Number(b2bPriceAmount) > 0)) { showToast("선결제는 금액이 정해진 단가유형에서만 고를 수 있어요"); return false; }
    return true;
  };

  // ── 뒤로가기 = 화면 안 단계 되돌리기 (대표 리뷰 11/02 "뒤로 돌아가기 터치하면 메인화면으로 이동됩니다. 카테고리 선택 화면으로 이동 되어야 합니다.")
  //  화면 안에서 카테고리를 고르거나 확인 단계로 넘어갈 때 history 에 한 칸씩 넣고(pushState),
  //  머리 [<] · 브라우저/안드로이드 뒤로가기는 그 칸을 빼면서(popstate) 단계만 되돌린다.
  //  메인 탭에 끼워 쓰는 경우(backRef 없음)는 history 를 건드리지 않는다.
  const stepStackRef = useRef([]); // ["cat" | "preview", ...]
  const pushStep = (kind) => {
    if (!backRef) return;
    try {
      window.history.pushState({ ...(window.history.state || {}), ocStep: kind }, "");
      stepStackRef.current.push(kind);
    } catch (e) { /* history 를 못 쓰면 버튼 동작만 */ }
  };
  const undoStepState = (kind) => {
    if (kind === "preview") { setStep("form"); return; }
    setStep("form");
    setSelectedCategory("");
    resetForm();
    window.scrollTo(0, 0);
  };
  // 버튼(수정 · 수정하기)으로 되돌릴 때 — 맨 위 칸이 그 단계면 history 도 같이 뺀다(popstate 가 상태를 되돌린다)
  const undoStep = (kind) => {
    const st = stepStackRef.current;
    if (backRef && st[st.length - 1] === kind) { window.history.back(); return; }
    undoStepState(kind);
  };
  const undoStepStateRef = useRef(undoStepState);
  undoStepStateRef.current = undoStepState;
  useEffect(() => {
    if (!backRef) return undefined;
    const onPop = () => {
      const kind = stepStackRef.current.pop();
      if (kind) undoStepStateRef.current(kind);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [backRef]);
  // 머리 [<] — 되돌릴 단계가 있으면 history.back(), 없으면 원래대로(navigate(-1)). 처리했으면 true
  useEffect(() => {
    if (!backRef) return undefined;
    backRef.current = () => {
      if (stepStackRef.current.length > 0) { window.history.back(); return true; }
      // history 칸 없이 바뀐 단계(확인 화면)도 화면 안에서 되돌린다
      if (step === "preview") { setStep("form"); return true; }
      return false;
    };
    return () => { backRef.current = null; };
  });
  const pickCategory = (id) => {
    setSelectedCategory(id);
    resetForm();
    pushStep("cat");
  };

  const handleGoPreview = () => {
    if (!validateForm()) return;
    setStep("preview");
    pushStep("preview");
    window.scrollTo(0, 0);
  };

  const handleSubmit = async (asWaiting = false) => {
    // 첫 줄에서 잠근다 — H-포인트 잔액 확인(await) · 확인창 사이에 다시 눌려도 두 번 접수되지 않게
    if (submittingRef.current) return;
    submittingRef.current = true;
    let keepLock = false; // 성공하면 화면을 떠날 때까지 잠금 유지
    try {
      // 블랙리스트 확정 사용자 — 관리자가 차단한 계정은 오더 작성 불가 (형 지시 7/31)
      if (userData?.orderBlocked) {
        alert("블랙리스트 신고 확인 결과, 관리자에 의해 오더 작성 권한이 차단된 계정입니다.\n문의는 고객센터를 이용해주세요.");
        return;
      }
      if (!validateForm()) return;
      // H-포인트 오더: 접수자 잔액이 대금보다 적으면 접수 불가 (대표 확정 9/13)
      if (b2bPriceType === "hpoint" && !isEdit) {
        try { await assertHpointBalanceForCreate(user?.uid || userData?.uid, Number(b2bPriceAmount) || 0); }
        catch (e) { showToast(e.message || "H-포인트가 부족합니다"); return; }
      }
      // 구인 모집 — 모집 인원이 2명 이상이면 오더가 그만큼 올라간다는 것을 접수 전에 알린다
      const recruitMany = !!recruitCfg && !isEdit && !selfOrder && recruitNeed > 1;
      const recruitNote = recruitMany ? `모집 인원 ${recruitNeed}명 — 같은 내용의 오더 ${recruitNeed}건이 올라가고, 한 건에 한 분씩 배정됩니다.\n\n` : "";
      const confirmMsg = isEdit
        ? "수정한 내용을 저장하시겠습니까?"
        : `${recruitNote}${asWaiting ? "대기 상태로 저장하시겠습니까?\n(메인에 노출되지 않고, 나중에 재접수 가능)" : "해당 오더를 접수 하시겠습니까?"}`;
      if (!window.confirm(confirmMsg)) return;
      setSubmitting(true);
      try {
        // 사진 업로드 — 장별 진행률 표시 (형 지시 7/28). 업로드 전 이미 압축된 blob 사용.
        // 수정 모드의 기존 사진(existing)은 올리지 않고 URL 그대로 — 순서를 지켜 남은 기존 사진 + 새 사진을 합친다
        if (photos.length) setUploadProgress(photos.map((p) => (p.existing ? 100 : 0)));
        const uploaded = await Promise.all(
          photos.map((p, i) => p.existing ? Promise.resolve(p.url) : new Promise((resolve, reject) => {
            const path = `${STORAGE_PATH_PREFIX}/orders/${user?.uid || "anon"}/${Date.now()}_${i}.jpg`;
            const task = uploadBytesResumable(ref(storage, path), p.blob, { contentType: "image/jpeg" });
            task.on(
              "state_changed",
              (snap) => {
                const pct = snap.totalBytes ? Math.round((snap.bytesTransferred / snap.totalBytes) * 100) : 0;
                setUploadProgress((prev) => { const next = [...prev]; next[i] = pct; return next; });
              },
              reject,
              async () => {
                setUploadProgress((prev) => { const next = [...prev]; next[i] = 100; return next; });
                resolve(await getDownloadURL(task.snapshot.ref));
              },
            );
          }))
        );
        const photoURLs = uploaded.filter(Boolean);

        const nickname = userData?.nickname || userData?.name || user?.USERINFO?.nickname || "익명";
        const writerPhoto = userData?.profileImage || userData?.photoURL || user?.USERINFO?.userimg || "";
        // 소개수수료 값 계산
        let referralFeeValue = null;
        if (referralFeeType === "fixed") {
          referralFeeValue = { type: "fixed", amount: referralFeeFixed === "custom" ? Number(referralFeeFixedCustom) : Number(referralFeeFixed) };
        } else if (referralFeeType === "rate") {
          referralFeeValue = { type: "rate", rate: Number(referralFeeRate) };
        } else if (referralFeeType === "multiple") {
          referralFeeValue = { type: "multiple", times: Number(referralFeeTimes) };
        } else if (referralFeeType === "hpoint") {
          referralFeeValue = { type: "hpoint", point: referralFeeHpoint === "custom" ? Number(referralFeeHpointCustom) : Number(referralFeeHpoint) };
        }

        const orderPayload = {
          categoryId: selectedCategory,
          categoryName: category?.shortName || "",
          subcategories: selectedSub.map((s) => s.includes(":") ? `${s.split(":")[0]} ${s.split(":")[1]}` : s),
          subcategory: selectedSub.map((s) => s.includes(":") ? `${s.split(":")[0]} ${s.split(":")[1]}` : s).join(", "),
          title: `${category?.shortName || ""} ${(() => { const first = selectedSub[0] || "요청"; return first.includes(":") ? first.split(":")[1] : first; })()}`,
          description: detail,
          spaceType,
          buildingType: hideBuildingType ? "" : buildingType,
          options: selectedOptions,
          optionEtc: (optionEtc && selectedOptions.some((o) => o.includes("기타"))) ? optionEtc : null,
          areaValue: areaValue ? `${areaValue}${areaUnit}` : "",
          spaceFields: Object.keys(spaceFields).length > 0 ? spaceFields : null,
          // 카테고리별 추가 속성 (오염유형·발생시점·설치유형 등) — 빈 값은 제외하고 저장
          attrs: (() => {
            const picked = Object.entries(attrValues).filter(([k, v]) => visibleAttrKeys.has(k) && Array.isArray(v) && v.length > 0);
            return picked.length ? Object.fromEntries(picked) : null;
          })(),
          // 직접 입력값 (주소·수량·치수·차량정보 등)
          // 화면에 안 뜨는 필드는 저장하지 않는다 — 숙련도를 골랐다 해제하거나 서비스를 바꾸면
          // 이전에 친 값이 state 에 남아 유령 데이터로 저장되던 문제 (조건부 필드 도입 8/7)
          inputs: (() => {
            const out = {};
            visibleInputSections.forEach((sec) => {
              const filled = visibleFieldsOf(sec)
                .map((f) => [f.key, inputValues[sec.key]?.[f.key]])
                .filter(([, v]) => String(v ?? "").trim() !== "");
              if (filled.length) out[sec.key] = Object.fromEntries(filled);
            });
            // 도착 방식 — 주소 단계에서 고른 값. 꼴은 예전 그대로(현장도착 = direct "예" / 픽업위치 = pickup 장소)
            if (arrivalSec) {
              if (arrivalMode === "site") out[arrivalSec.key] = { direct: "예" };
              else if (arrivalMode === "pickup" && pickupPlace.trim()) out[arrivalSec.key] = { pickup: pickupPlace.trim() };
            }
            return Object.keys(out).length ? out : null;
          })(),
          // 구인 조건 체크 문구 (초보X · 대타X …) — 글(description)에도 한 줄로 들어가 있고, 여기엔 값으로 따로 남긴다
          workerTags: (() => {
            const all = Array.isArray(detailConfig?.checkTags) ? detailConfig.checkTags : [];
            const picked = all.filter((t) => workerTags.includes(t));
            return picked.length ? picked : null;
          })(),
          // 종목별 수량
          itemQty: pickedItemQty.length ? Object.fromEntries(pickedItemQty) : null,
          customInput: customInput || null,
          schedule: workDate === "예약날짜" ? (workDatePicker || "예약날짜") : workDate, // 예약날짜는 날짜만 표기
          address,
          priceType,
          directPrice: priceType === "direct" ? directPrice : "",
          // 금액 표기 = 단가유형 기준 (예: "시공금액 330,000원" / "현장견적" / "견적요청")
          price: (() => {
            if (isWorkerCall) return wageText();
            const map = { fixed: "시공금액", balance: "잔금", hpoint: "H-포인트", onsite: "현장견적", estimate: "견적요청", info: "정보공유", contract: "도급", sale: "매매" };
            const label = map[b2bPriceType] || "견적요청";
            if (AMOUNT_PRICE_TYPES.includes(b2bPriceType) && b2bPriceAmount) {
              return `${label} ${Number(b2bPriceAmount).toLocaleString()}${b2bPriceType === "hpoint" ? "P" : "원"}`;
            }
            return label;
          })(),
          createdBy: user?.uid || userData?.uid || "",
          writer: nickname,
          writerPhoto,
          location: addressDetail.trim() ? `${address} ${addressDetail.trim()}` : address,
          addressDetail: addressDetail.trim() || null, // 수정 때 상세주소를 되살리려고 따로 저장
          regionOnly, // 시·군·구까지만 적은 주소 (상세 위치는 배정 뒤 채팅으로)
          photos: photoURLs,
          // B2B 공통 필드
          workDate: workDate || null,
          workDatePicker: workDate === "예약날짜" ? workDatePicker : null,
          workTime: workTimeMode === "작업시작 설정" ? (workTimeStart ? `${workTimeStart} 시작` : "작업시작 설정") : (workTimeMode || null),
          contactPhone: contactPhone || null,
          customerPhone: customerPhone || null,
          // 결제방식 — payMode 가 진실, paymentMethod 는 화면 표기용 문자열 (구 오더 호환)
          payMode: payMode || null,
          paymentMethod: payMode === "prepay" ? "선결제" : payMode === "later" ? "후불 (당사자 정산)" : (paymentMethod || null),
          // 정보공유 보상 (정보공유 유형일 때만)
          infoReward: null,
          contractBonus: null,
          infoIncentive: isInfoType
            ? (infoIncType === "rate" ? { type: "rate", rate: Number(infoIncRate) } : infoIncType === "fixed" ? { type: "fixed", amount: Number(infoIncFixed) } : { type: infoIncType })
            : null,
          wagePay: isWorkerCall ? { amount: Number(wageAmount) || null, method: wageMethod, timing: wageTiming } : null,
          b2bPriceType: b2bPriceType || null,
          b2bPriceAmount: AMOUNT_PRICE_TYPES.includes(b2bPriceType) ? Number(b2bPriceAmount) || null : null,
          referralFee: referralFeeType === "none" || isInfoType || isWorkerCall ? null : referralFeeValue,
          // 지급방법 선택칸은 없앴다 — H-포인트 유형이면 포인트, 그 외는 현금 지급 (대표 지시 8/6)
          referralPayMethod: referralFeeType === "none" ? null : (referralFeeType === "hpoint" ? "H-포인트" : "현금(계좌이체)"),
          // 소개수수료 수령 수단 — any · transfer · pg. 정률 · 정액 소개수수료가 아니면 null (대표 리뷰 11/27)
          referralReceiveMethod: needsReferralReceive ? (referralReceive || null) : null,
          matchType: selfOrder ? null : (matchType || null),
          insuranceRequired: !selfOrder && !isInfoType && insuranceRequired,
          insurancePreferred: !selfOrder && !isInfoType && insurancePreferred,
          directPhone: !selfOrder && matchType === "direct" ? directPhone : null,
          orderStatus: asWaiting ? "대기" : "접수",
        };
        // 셀프 등록 오더: 등록자 본인이 홈프로. 바로 배정 상태로 두고 메인 목록(접수)에는 안 나온다. 소개수수료 없음.
        if (selfOrder) {
          const me = user?.uid || userData?.uid || "";
          Object.assign(orderPayload, { selfOrder: true, matchedProUid: me, orderStatus: "배정", assignedAt: serverTimestamp(), referralFee: null, referralPayMethod: null, referralReceiveMethod: null, matchType: null, directPhone: null });
        }
        let createdCount = 1;
        if (isEdit) {
          // 모집 묶음 오더는 그 한 건만 바뀐다 — recruit(묶음 · 인원)은 payload 에 없어 그대로 남는다
          await updateOrder(editOrder.id, orderPayload); // 상태값은 유지, 내용만 갱신
        } else if (recruitCfg && !selfOrder) {
          // 구인 — 모집 인원만큼 같은 내용의 오더를 한꺼번에 올린다(1명이어도 recruit 를 남긴다). 자리마다 그 자리 숙련도 한 명 몫
          const pickedSkills = visibleAttrKeys.has(recruitCfg.skillAttr) ? (attrValues[recruitCfg.skillAttr] || []) : [];
          const slotSource = crewSum > 0 ? crewCounts : (pickedSkills.length === 1 ? [[pickedSkills[0], recruitNeed]] : []);
          const ids = await createRecruitOrders(orderPayload, {
            total: recruitTotalNum,
            slots: buildRecruitSlots(slotSource, recruitNeed),
            crewSection: recruitCfg.crewSection,
            skillAttr: recruitCfg.skillAttr,
          });
          createdCount = ids.length;
        } else {
          await createOrder(orderPayload);
        }
        keepLock = true;
        showToast(isEdit ? "수정되었습니다" : (asWaiting ? "대기 상태로 저장되었습니다" : (createdCount > 1 ? `오더 ${createdCount}건이 등록되었습니다!` : "오더가 등록되었습니다!")));
        // 접수 → 자동으로 나의오더현황으로 이동
        // PC 폭에서 /MobileMain 은 전체 오더목록(PcOrdersPage)이 떠서 나의 오더 화면으로 바로 보낸다. 폰은 메인의 나의오더현황 탭
        try { sessionStorage.setItem("homepro.main.activeTab", "my_orders"); } catch (e) {}
        setTimeout(() => navigate(pcWide ? "/order/my-orders" : "/MobileMain"), 1000);
      } catch (err) {
        console.error(isEdit ? "오더 수정 실패:" : "오더 등록 실패:", err);
        alert((isEdit ? "수정" : "등록") + "에 실패했습니다. 다시 시도해주세요.");
      }
    } finally {
      if (!keepLock) { submittingRef.current = false; setSubmitting(false); }
    }
  };

  // 미리보기 라벨 매핑 헬퍼
  const labelOf = (options, value) => {
    if (!value) return "";
    const found = options.find((o) => (typeof o === "string" ? o === value : o.value === value));
    return found ? (typeof found === "string" ? found : found.label) : value;
  };
  const previewItems = (() => {
    const items = [];
    items.push({ k: "카테고리", v: category?.shortName || "" });
    if (selectedSub.length) items.push({ k: "서비스명", v: selectedSub.map((s) => s.includes(":") ? s.split(":")[1] : s).join(", ") });
    if (buildingType && !hideBuildingType) items.push({ k: "건물 유형", v: buildingType });
    if (spaceType) items.push({ k: "공간 유형", v: spaceType });
    if (areaValue) items.push({ k: "면적", v: `${areaValue}${areaUnit}` });
    if (selectedOptions.length) items.push({ k: "옵션", v: selectedOptions.join(", ") });
    if (optionEtc && selectedOptions.some((o) => o.includes("기타"))) items.push({ k: "옵션 기타", v: optionEtc });
    if (Object.keys(spaceFields).length) {
      const fmt = Object.entries(spaceFields).filter(([_, v]) => v).map(([k, v]) => `${k} ${v}`).join(" / ");
      if (fmt) items.push({ k: "공간 상세", v: fmt });
    }
    if (customInput) items.push({ k: "기타 입력", v: customInput });
    // 카테고리별 속성·입력값·수량 (검수 7/28: 미리보기 누락 → 입력한 값을 확인 못 하던 문제)
    Object.entries(attrValues).forEach(([key, vals]) => {
      if (!visibleAttrKeys.has(key) || !Array.isArray(vals) || !vals.length) return;
      const sec = (detailConfig?.attrSections || []).find((s) => s.key === key);
      items.push({ k: sec?.label || key, v: vals.join(", ") });
    });
    // 저장되는 것과 같은 기준(화면에 떠 있는 필드)으로만 미리보기에 싣는다
    visibleInputSections.forEach((sec) => {
      visibleFieldsOf(sec).forEach((f) => {
        const fv = inputValues[sec.key]?.[f.key];
        if (String(fv ?? "").trim() === "") return;
        items.push({ k: `${sec.label} ${f.label}`, v: `${fv}${f.unit || ""}` });
      });
    });
    // 구인 모집 인원 — 새 접수는 적은 숫자, 모집 묶음 오더 수정은 접수 때 숫자 그대로
    if (showRecruit && isEdit) {
      items.push({ k: "모집 인원", v: `작업 총 인원 ${editOrder.recruit.total}명 중 모집 인원 ${editOrder.recruit.need}명` });
    } else if (showRecruit && recruitNeed >= 1 && recruitTotalNum >= 1) {
      items.push({ k: "모집 인원", v: `작업 총 인원 ${recruitTotalNum}명 중 모집 인원 ${recruitNeed}명${recruitNeed > 1 ? ` · 오더 ${recruitNeed}건으로 접수` : ""}` });
    }
    pickedItemQty.forEach(([key, qty]) => {
      items.push({ k: `${qtyNameOf(key)} 수량`, v: `${qty}${detailConfig?.qtyPerSelected?.unit || "개"}` });
    });
    items.push({ k: "주소", v: addressDetail ? `${address} ${addressDetail}` : address });
    // 구인 — 현장도착이면 주소지를, 픽업위치면 적은 장소를 그 이름으로 한 줄 (대표 리뷰 11/21)
    if (arrivalSec && arrivalMode === "site") items.push({ k: "현장도착", v: fullAddress });
    if (arrivalSec && arrivalMode === "pickup") items.push({ k: "픽업위치", v: pickupPlace.trim() });
    items.push({ k: "요청 내용", v: detail });
    if (callFirst) items.push({ k: "선통화 요청", v: "예" });
    if (Array.isArray(detailConfig?.checkTags) && workerTags.length) items.push({ k: "구인 조건", v: detailConfig.checkTags.filter((t) => workerTags.includes(t)).join(" · ") });
    // 연락처는 확인화면에서 표기하지 않는다 (대표 지시 8/6) — 저장·전달은 그대로
    if (priceType === "direct") items.push({ k: "단가(직접)", v: `${Number(directPrice).toLocaleString()}원` });
    if (workDate) items.push({ k: "작업 날짜", v: workDate === "예약날짜" ? (workDatePicker || "예약날짜") : workDate });
    if (workTimeMode) items.push({ k: "작업 시간", v: workTimeMode === "작업시작 설정" ? (workTimeStart ? `${workTimeStart} 시작` : "작업시작 설정") : workTimeMode });
    if (isWorkerCall && wageMethod) items.push({ k: "지급금액", v: wageText() });
    if (b2bPriceType) {
      const ptLabel = labelOf(COMMON_B2B_FIELDS.priceType.options, b2bPriceType);
      const opt = COMMON_B2B_FIELDS.priceType.options.find((o) => o.value === b2bPriceType);
      const amt = (opt?.hasInput && b2bPriceAmount) ? ` ${Number(b2bPriceAmount).toLocaleString()}${opt?.unit || ""}` : "";
      items.push({ k: "단가유형", v: `${ptLabel}${amt}` });
    }
    if (isInfoType) {
      items.push({ k: "소개비", v: infoIncentiveText(infoIncType === "rate" ? { type: "rate", rate: infoIncRate } : infoIncType === "fixed" ? { type: "fixed", amount: infoIncFixed } : { type: infoIncType }) });
    }
    if (payMode) items.push({ k: "결제방식", v: labelOf(COMMON_B2B_FIELDS.payMode.options, payMode) });
    if (referralFeeType && referralFeeType !== "none") {
      let v = "";
      if (referralFeeType === "fixed") {
        const amt = referralFeeFixed === "custom" ? referralFeeFixedCustom : referralFeeFixed;
        v = `정액 ${Number(amt || 0).toLocaleString()}원`;
      } else if (referralFeeType === "rate") {
        v = `정률 ${referralFeeRate}%`;
      } else if (referralFeeType === "multiple") {
        v = `${referralFeeTimes}배수`;
      } else if (referralFeeType === "hpoint") {
        const pt = referralFeeHpoint === "custom" ? referralFeeHpointCustom : referralFeeHpoint;
        v = `H-포인트 ${Number(pt || 0).toLocaleString()}P`;
      }
      items.push({ k: "소개수수료", v });
    }
    if (needsReferralReceive && referralReceive) items.push({ k: "소개수수료 수령 수단", v: referralReceiveLabel(referralReceive) });
    if (selfOrder) items.push({ k: "등록 방식", v: "셀프보장등록 (내가 직접 수주한 일)" });
    if (!insuranceHidden(userData) && !selfOrder && !isInfoType && insuranceRequired) items.push({ k: "도급배상책임보험", v: "보험가입 필수" });
    if (!insuranceHidden(userData) && insurancePreferred) items.push({ k: "보험 가입 업체 선호", v: "예" });
    if (matchType && !selfOrder) {
      const mt = labelOf(COMMON_B2B_FIELDS.matchType.options, matchType);
      items.push({ k: "홈프로 선택", v: matchType === "direct" && directPhone ? `${mt} → ${directPhone}` : mt });
    }
    return items;
  })();

  // PC 왼쪽 단 — 지금까지 고른 것 한 줄 요약 + 수정. 폰의 접힌 줄(PickedRow)·다시 선택과 같은 동작을 부른다
  const pcStepName = step === "preview" ? "입력 내용 확인"
    : !category ? "카테고리 선택"
    : (formConfig?.subGroups && activeServices.length === 0) ? "서비스 선택"
    : (formConfig?.subGroups && !flatItems && selectedSub.length === 0) ? "종목 선택"
    : "상세 입력";
  const pcPickedItems = selectedSub.map((k) => (k.includes(":") ? k.split(":")[1] : k)).join(", ");
  const pcPriceText = (() => {
    if (isWorkerCall) return wageMethod ? wageText() : "";
    if (!b2bPriceType) return "";
    const opt = COMMON_B2B_FIELDS.priceType.options.find((o) => o.value === b2bPriceType);
    return `${opt?.label || ""}${(opt?.hasInput && b2bPriceAmount) ? ` ${Number(b2bPriceAmount).toLocaleString()}${opt?.unit || ""}` : ""}`;
  })();
  // PC 는 본문 단 안쪽이 스크롤된다 — 단계가 바뀌면 그 단을 맨 위로 (폰의 window.scrollTo 와 같은 역할)
  useEffect(() => {
    if (!pcWide) return;
    let el = pcShellRef.current?.parentElement;
    while (el && !(el.scrollHeight > el.clientHeight + 4 && /(auto|scroll)/.test(getComputedStyle(el).overflowY))) el = el.parentElement;
    if (el) el.scrollTop = 0;
  }, [pcWide, step, selectedCategory]);
  const pcFrame = (body) => {
    if (!pcWide) return body;
    const locked = step === "preview";
    return (
      <PcShell ref={pcShellRef}>
        <PcAside>
          <PcAsideTitle>{isEdit ? "오더 수정" : selfOrder ? "셀프보장등록" : "오더 접수"}</PcAsideTitle>
          <PcAsideStep>지금 단계 <b>{pcStepName}</b></PcAsideStep>
          <PcAsideHead>지금까지 고른 것</PcAsideHead>
          {!category && <PcAsideEmpty>오른쪽에서 카테고리를 고르면 다음 단계로 넘어갑니다.</PcAsideEmpty>}
          {category && (
            <PcAsideRow>
              <span>카테고리</span><b>{category.name}</b>
              {!categoryId && !locked ? <button type="button" onClick={() => undoStep("cat")}>수정</button> : <i />}
            </PcAsideRow>
          )}
          {category && activeServices.length > 0 && !flatItems && (
            <PcAsideRow>
              <span>서비스</span><b>{activeServices.join(", ")}</b>
              {!multiService && !locked ? <button type="button" onClick={() => { setSelectedService(""); setSelectedSub([]); setCustomInput(""); }}>수정</button> : <i />}
            </PcAsideRow>
          )}
          {category && pcPickedItems && (
            <PcAsideRow>
              <span>{flatItems ? "서비스" : "종목"}</span><b>{pcPickedItems}</b>
              {flatItems && !locked
                ? <button type="button" onClick={() => { setSelectedSub([]); setCustomInput(""); }}>수정</button>
                : !multiService && selectedService && !locked
                ? <button type="button" onClick={() => { setSelectedSub(selectedSub.filter((k) => !k.startsWith(`${selectedService}:`))); setCustomInput(""); }}>수정</button> : <i />}
            </PcAsideRow>
          )}
          {category && workDate && <PcAsideRow><span>작업날짜</span><b>{workDate === "예약날짜" ? (workDatePicker || "예약날짜") : workDate}</b><i /></PcAsideRow>}
          {category && workTimeMode && <PcAsideRow><span>작업시간</span><b>{workTimeMode === "작업시작 설정" ? (workTimeStart ? `${workTimeStart} 시작` : "작업시작 설정") : workTimeMode}</b><i /></PcAsideRow>}
          {category && address && <PcAsideRow><span>주소</span><b>{addressDetail ? `${address} ${addressDetail}` : address}</b><i /></PcAsideRow>}
          {category && arrivalSec && arrivalMode === "site" && <PcAsideRow><span>현장도착</span><b>{fullAddress || "주소 입력 전"}</b><i /></PcAsideRow>}
          {category && arrivalSec && arrivalMode === "pickup" && <PcAsideRow><span>픽업위치</span><b>{pickupPlace.trim() || "입력 전"}</b><i /></PcAsideRow>}
          {category && pcPriceText && <PcAsideRow><span>단가유형</span><b>{pcPriceText}</b><i /></PcAsideRow>}
        </PcAside>
        <PcMain>{body}</PcMain>
      </PcShell>
    );
  };

  if (step === "preview") {
    return pcFrame(
      <>
        <PreviewHeader>{isEdit ? "수정 내용 확인" : "등록 전 입력 내용 확인"}</PreviewHeader>
        <PreviewHint>{isEdit ? "아래 내용으로 수정됩니다. 잘못된 항목은 [뒤로]로 돌아가서 변경하세요." : "아래 내용으로 등록됩니다. 잘못된 항목은 [수정하기]로 돌아가서 변경하세요."}</PreviewHint>
        {photos.length > 0 && (
          <PreviewSection>
            <PreviewSectionLabel>사진 ({photos.length}/{MAX_PHOTOS})</PreviewSectionLabel>
            <PreviewPhotoRow>
              {photos.map((p, i) => {
                const pct = uploadProgress[i];
                return (
                  <PreviewThumbWrap key={i}>
                    <PreviewPhotoThumb src={p.preview} alt={`photo-${i}`} />
                    {/* 업로드 진행률 — 실제 업로드는 이 미리보기 화면에서 일어난다 (검수 7/28) */}
                    {submitting && typeof pct === "number" && pct < 100 && (
                      <PhotoUploadOverlay>
                        <PhotoUploadPct>{pct}%</PhotoUploadPct>
                        <PhotoUploadTrack><PhotoUploadFill style={{ width: `${pct}%` }} /></PhotoUploadTrack>
                      </PhotoUploadOverlay>
                    )}
                  </PreviewThumbWrap>
                );
              })}
            </PreviewPhotoRow>
          </PreviewSection>
        )}
        <PreviewSection $rows>
          {previewItems.map((it, i) => (
            <PreviewRow key={i} $wide={it.k === "요청 내용" || String(it.v || "").length > 40}>
              <PreviewKey>{it.k}</PreviewKey>
              <PreviewVal>{it.v || "—"}</PreviewVal>
            </PreviewRow>
          ))}
        </PreviewSection>
        {/* 카테고리별 고정문구 (대표 지시 8/6) — 확인화면에서 중개 플랫폼 고지를 반드시 노출.
            카테고리마다 문구를 따로 두지 않고 카테고리명만 끼워넣는 공통 템플릿으로 만든다.
            개별 문구가 필요한 카테고리는 config 에 confirmNotice 를 넣으면 그게 우선. */}
        <PreviewNotice>
          {formConfig?.confirmNotice
            || `홈프로는 ${category?.shortName || "서비스"} 연결을 제공하는 중개 플랫폼이며, 실제 서비스 계약 및 책임은 서비스 제공자와 이용자 간에 이루어집니다.`}
        </PreviewNotice>
        <PreviewActions>
          <PreviewSecondaryBtn disabled={submitting} onClick={() => undoStep("preview")}>{isEdit ? "뒤로" : "수정하기"}</PreviewSecondaryBtn>
          {!isEdit && <PreviewSecondaryBtn disabled={submitting} onClick={() => handleSubmit(true)}>대기</PreviewSecondaryBtn>}
          <SubmitButton style={{ flex: 1, marginTop: 12 }} disabled={submitting} onClick={() => handleSubmit(false)}>
            {submitting ? (isEdit ? "저장 중..." : "등록 중...") : (isEdit ? "수정 저장" : "등록하기")}
          </SubmitButton>
        </PreviewActions>
        {toast && <OrderToast>{toast}</OrderToast>}
      </>
    );
  }

  return pcFrame(
    <>
      {/* 1. 카테고리 선택 — AI 견적과 같은 세 칸 그리드 (대표 9/17) */}
      {/* 셀프보장등록 안내 줄 — 카테고리 그리드 위 (대표 리뷰 11/02 "최상단에 도급업자 배상책임보험 셀프보장등록을 추가")
          ?self=1 로 들어온 셀프 오더 전체 폼 · 수정 모드 · PG 심사 계정(보험 숨김)에서는 안 보인다 */}
      {!categoryId && !selectedCategory && !selfOrder && !isEdit && !insuranceHidden(userData) && (
        <Section>
          <SelfCoverRow type="button" onClick={() => navigate("/order/self-cover")}>
            <IoShieldCheckmarkOutline size={26} color={THEME.primary} style={{ flexShrink: 0 }} />
            <SelfCoverText>
              <SelfCoverTitle>도급업자 배상책임보험 셀프보장등록</SelfCoverTitle>
              <SelfCoverDesc>앱 밖에서 수주한 일도 등재하면 보험 보장 · 현장기록을 쓸 수 있습니다</SelfCoverDesc>
            </SelfCoverText>
            <IoChevronForward size={20} color={THEME.text} style={{ flexShrink: 0 }} />
          </SelfCoverRow>
        </Section>
      )}
      {!categoryId && !selectedCategory && (
        <Section>
          <Label>카테고리 선택</Label>
          <CatCellGrid>
            {CATEGORIES.filter((cat) => !cat.proOnly).map((cat) => (
              <CatCell
                key={cat.id}
                type="button"
                onClick={() => pickCategory(cat.id)}
              >
                {cat.name}
              </CatCell>
            ))}
          </CatCellGrid>
        </Section>
      )}

      {/* 고른 카테고리는 한 줄로 접어 둔다 */}
      {!categoryId && selectedCategory && (
        <PickedRow type="button" onClick={() => undoStep("cat")}>
          <PickedText>{category?.name}</PickedText>
          <PickedEdit>수정</PickedEdit>
        </PickedRow>
      )}

      {/* 카테고리 선택 후 동적 폼 */}
      {category && (
        <>
          {/* 안내문구 */}
          {formConfig?.notice && (
            <NoticeBox>{formConfig.notice}</NoticeBox>
          )}

          {/* 한 층 카테고리(입주청소) — 서비스 층(홈클리닝 · 기타) 없이 종목이 곧 서비스, 여러 개 고른다. 맨 뒤 '기타'는 직접 입력 (대표 리뷰 11/04) */}
          {flatItems && (
            <Section>
              <Label>서비스 선택 <span style={{ fontWeight: 400, color: THEME.muted, fontSize: 14 }}>· 여러 개 함께 선택 가능</span></Label>
              <ChipGrid>
                {flatGroup.items.filter((it) => !/^(기타|입력|직접입력|기타\[ ?입력 ?\])$/.test(it)).map((item) => (
                  <Chip key={item} $selected={selectedSub.includes(item)} onClick={() => handleSubToggle(item)}>
                    {item}
                  </Chip>
                ))}
                <Chip $selected={selectedSub.includes("기타")} onClick={() => { if (selectedSub.includes("기타")) setCustomInput(""); handleSubToggle("기타"); }}>기타</Chip>
              </ChipGrid>
              {selectedSub.includes("기타") && (
                <Input style={{ marginTop: 8 }} placeholder="기타 내용을 입력하세요" value={customInput} onChange={(e) => setCustomInput(e.target.value)} />
              )}
            </Section>
          )}

          {/* 중복 서비스 카테고리(가전분해청소) — 서비스를 여러 개 고르고 각 서비스의 종목을 함께 고른다 (대표 지시 9/10) */}
          {formConfig?.subGroups && multiService && !flatItems && (
            <Section>
              <Label>서비스 선택 <span style={{ fontWeight: 400, color: THEME.muted, fontSize: 14 }}>· 여러 개 함께 선택 가능</span></Label>
              <ChipGrid>
                {/* '기타'도 서비스로 고를 수 있다 — 고르면 바로 내용 입력칸 (대표 리뷰 11/03: 서비스 선택 · 종목마다 기타 입력형) */}
                {formConfig.subGroups.map((group) => (
                  <Chip
                    key={group.label}
                    $selected={selectedServices.includes(group.label)}
                    onClick={() => {
                      const on = selectedServices.includes(group.label);
                      setSelectedServices(on ? selectedServices.filter((l) => l !== group.label) : [...selectedServices, group.label]);
                      if (on) setSelectedSub(selectedSub.filter((k) => !k.startsWith(`${group.label}:`)));
                      else if (group.label === "기타") setSelectedSub([...selectedSub.filter((k) => k !== "기타:기타"), "기타:기타"]);
                    }}
                  >
                    {group.label}
                  </Chip>
                ))}
              </ChipGrid>
              {selectedServices.map((label) => {
                const group = formConfig.subGroups.find((g) => g.label === label);
                if (!group) return null;
                if (label === "기타") {
                  return (
                    <div key={label} style={{ marginTop: 14 }}>
                      <GroupLabel>기타 내용</GroupLabel>
                      <Input placeholder="기타 내용을 입력하세요" value={customInput} onChange={(e) => setCustomInput(e.target.value)} />
                    </div>
                  );
                }
                const etcKey = `${label}:기타`;
                const etcOn = selectedSub.includes(etcKey);
                return (
                  <div key={label} style={{ marginTop: 14 }}>
                    <GroupLabel>{label} 종목 선택</GroupLabel>
                    <ChipGrid>
                      {group.items.filter((it) => !/^(기타|입력|직접입력|기타\[ ?입력 ?\])$/.test(it)).map((item) => {
                        const uniqueKey = `${label}:${item}`;
                        return (
                          <Chip key={uniqueKey} $selected={selectedSub.includes(uniqueKey)} onClick={() => handleSubToggle(uniqueKey)}>
                            {item}
                          </Chip>
                        );
                      })}
                      <Chip $selected={etcOn} onClick={() => handleSubToggle(etcKey)}>기타</Chip>
                    </ChipGrid>
                    {etcOn && (
                      <Input style={{ marginTop: 8 }} placeholder="기타 내용을 입력하세요" value={customInput} onChange={(e) => setCustomInput(e.target.value)} />
                    )}
                  </div>
                );
              })}
            </Section>
          )}

          {/* 세부 항목 — 서비스 선택 → 종목 선택 드릴다운 */}
          {formConfig?.subGroups && !multiService && !flatItems && (
            <Section>
              <Label>서비스 선택</Label>
              <ChipGrid>
                {(selectedService
                  ? formConfig.subGroups.filter((g) => g.label === selectedService)
                  : formConfig.subGroups /* '기타'도 서비스로 고를 수 있다 — 고르면 바로 내용 입력칸 (대표 10/2) */
                ).map((group) => (
                  <Chip
                    key={group.label}
                    $selected={selectedService === group.label}
                    onClick={() => {
                      const off = selectedService === group.label;
                      setSelectedService(off ? "" : group.label);
                      if (off) { setSelectedSub([]); setCustomInput(""); }
                      else if (group.label === "기타") { setSelectedSub(["기타:기타"]); setCustomInput(""); }
                    }}
                  >
                    {group.label}
                  </Chip>
                ))}
                {selectedService && (
                  <ServiceChangeLink onClick={() => { setSelectedService(""); setSelectedSub([]); setCustomInput(""); }}>
                    다시 선택
                  </ServiceChangeLink>
                )}
              </ChipGrid>

              {/* 선택한 서비스의 종목 + 기타(내용입력) */}
              {selectedService && (() => {
                const group = formConfig.subGroups.find((g) => g.label === selectedService);
                if (!group) return null;
                const etcKey = `${selectedService}:기타`;
                const etcOn = selectedSub.includes(etcKey);
                const selForService = selectedSub.filter((k) => k.startsWith(`${selectedService}:`));
                const collapsed = selForService.length > 0;
                return (
                  <div style={{ marginTop: 14 }}>
                    <GroupLabel>{selectedService} 종목 선택</GroupLabel>
                    {collapsed ? (
                      <ChipGrid>
                        {selForService.map((k) => (
                          <Chip key={k} $selected onClick={() => handleSubToggle(k)}>
                            {k.split(":")[1] || k}
                          </Chip>
                        ))}
                        <ServiceChangeLink onClick={() => { setSelectedSub(selectedSub.filter((k) => !k.startsWith(`${selectedService}:`))); setCustomInput(""); }}>
                          다시 선택
                        </ServiceChangeLink>
                      </ChipGrid>
                    ) : (
                    <ChipGrid>
                      {group.items.filter((it) => !/^(기타|입력|직접입력|기타\[ ?입력 ?\])$/.test(it)).map((item) => {
                        const uniqueKey = `${selectedService}:${item}`;
                        return (
                          <Chip key={uniqueKey} $selected={selectedSub.includes(uniqueKey)} onClick={() => handleSubToggle(uniqueKey)}>
                            {item}
                          </Chip>
                        );
                      })}
                      <Chip $selected={etcOn} onClick={() => handleSubToggle(etcKey)}>기타</Chip>
                    </ChipGrid>
                    )}
                    {etcOn && (
                      <Input
                        style={{ marginTop: 8 }}
                        placeholder="기타 내용을 입력하세요"
                        value={customInput}
                        onChange={(e) => setCustomInput(e.target.value)}
                      />
                    )}
                  </div>
                );
              })()}
            </Section>
          )}

          {/* 선택한 종목별 수량 (가전분해청소·침대소파카펫 등) — 사양서의 '수량' 칸. 서비스·종목 선택 바로 아래 (대표 9/15 리뷰) */}
          {showDetail && detailConfig?.qtyPerSelected && selectedSub.length > 0 && (
            <Section>
              <Label>{detailConfig.qtyPerSelected.label || "수량"}</Label>
              <FieldsGrid>
              {selectedSub.map((key) => {
                const name = qtyNameOf(key);
                return (
                  <FieldRow key={key}>
                    <InputFieldLabel>{name}</InputFieldLabel>
                    <Input
                      type="number"
                      min="0"
                      inputMode="numeric"
                      placeholder="0"
                      value={itemQty[key] ?? ""}
                      onChange={(e) => setItemQty((prev) => ({ ...prev, [key]: e.target.value }))}
                      style={{ flex: 1 }}
                    />
                    <FieldUnit>{detailConfig.qtyPerSelected.unit || "개"}</FieldUnit>
                  </FieldRow>
                );
              })}
              </FieldsGrid>
            </Section>
          )}

          {showDetail && visibleAttrSections.filter((sec) => sec.afterQty).map(renderAttrSection)}

          {/* fallback: config 없을 때 기존 subcategories 사용 */}
          {!formConfig?.subGroups && category.subcategories && (
            <Section>
              <Label>서비스명 선택</Label>
              <ChipGrid>
                {category.subcategories.map((sub) => (
                  <Chip key={sub} $selected={selectedSub.includes(sub)} onClick={() => handleSubToggle(sub)}>{sub}</Chip>
                ))}
              </ChipGrid>
            </Section>
          )}

          {/* 공간구조 (방/욕실/베란다 개소 입력) */}
          {showDetail && detailConfig?.spaceStructure && (
            <Section>
              <Label>{detailConfig.spaceStructure.label || "공간구조"}</Label>
              <FieldsGrid $n={2}>
              {detailConfig.spaceStructure.fields.map((field) => {
                const isYesNo = field.includes("여/부");
                const isEtc = field === "기타" || field.includes("기타");
                const cur = spaceFields[field];
                const setVal = (v) => setSpaceFields((prev) => ({ ...prev, [field]: prev[field] === v ? "" : v }));
                return (
                  <div key={field} style={{ marginBottom: 14 }}>
                    <FieldLabel style={{ marginBottom: 6 }}>{field}</FieldLabel>
                    {isEtc ? (
                      <Input
                        placeholder="기타 내용을 입력하세요"
                        value={cur || ""}
                        onChange={(e) => setSpaceFields((prev) => ({ ...prev, [field]: e.target.value }))}
                      />
                    ) : (
                      <ChipGrid $min={52}>
                        {(isYesNo ? ["여", "부"] : ["1", "2", "3", "4", "5"]).map((v) => (
                          <Chip key={v} $selected={String(cur) === v} onClick={() => setVal(v)}>{v}</Chip>
                        ))}
                      </ChipGrid>
                    )}
                  </div>
                );
              })}
              </FieldsGrid>
            </Section>
          )}

          {/* 종목에 딸린 수량 입력(부분청소 개소)은 옵션보다 먼저 (대표 9/21) */}
          {showDetail && visibleInputSections.filter((sec) => sec.afterItems).map(renderInputSection)}

          {/* 옵션 선택 */}
          {showDetail && detailConfig?.options && detailConfig.options.length > 0 && (
            <Section>
              <Label>옵션 선택</Label>
              <ChipGrid>
                {detailConfig.options.map((opt) => {
                  const label = typeof opt === "string" ? opt : opt.label;
                  return (
                    <Chip key={label} $selected={selectedOptions.includes(label)} onClick={() => handleOptionToggle(label)}>{label}</Chip>
                  );
                })}
              </ChipGrid>
              {selectedOptions.some((o) => o.includes("기타")) && (
                <Input
                  style={{ marginTop: 10 }}
                  placeholder="기타 옵션 내용을 입력하세요"
                  value={optionEtc}
                  onChange={(e) => setOptionEtc(e.target.value)}
                />
              )}
            </Section>
          )}

          {/* 카테고리별 추가 속성 (대표 사양서 7/28) — 오염유형·발생시점·설치유형 등
              config 의 attrSections 를 그대로 칩 목록으로 렌더. multi=true 면 중복선택.
              건물유형보다 위에 둔다 — 순서는 종목 > 설치유형 > 건물유형 (대표 지시 8/7) */}
          {showDetail && visibleAttrSections.filter((sec) => !sec.afterQty).map(renderAttrSection)}

          {/* 건물유형 */}
          {showDetail && !hideBuildingType && detailConfig?.buildingTypes && (
            <Section>
              <Label>건물유형</Label>
              <ChipGrid>
                {detailConfig.buildingTypes.map((type) => (
                  <Chip key={type} $selected={buildingType === type} onClick={() => setBuildingType(type)}>{type}</Chip>
                ))}
              </ChipGrid>
            </Section>
          )}


          {/* 직접 입력이 필요한 항목 (주소·수량·치수·차량정보·생년월일 등)
              config 의 inputSections 를 타입별 입력칸으로 렌더 (대표 사양서 7/28) */}
          {showDetail && visibleInputSections.filter((sec) => !sec.afterItems).map(renderInputSection)}

          {/* 구인 모집 인원 — "작업 총 인원 [ ]명 중 모집 인원 [ ]명" (대표 리뷰 11/21 · 11/24).
              모집 인원은 위 숙련도별 인원의 합계(숙련도별 인원이 없으면 직접 입력). 모집 인원만큼 같은 내용의 오더가 올라간다 */}
          {showRecruit && !isEdit && (
            <Section>
              <Label>모집 인원</Label>
              <RecruitRow>
                <RecruitPart>
                  <span>작업 총 인원</span>
                  <RecruitInput inputMode="numeric" placeholder="0" aria-label="작업 총 인원" value={recruitTotal}
                    onChange={(e) => setRecruitTotal(onlyDigits(e.target.value).slice(0, 3))} />
                  <span>명 중</span>
                </RecruitPart>
                <RecruitPart>
                  <span>모집 인원</span>
                  <RecruitInput inputMode="numeric" placeholder="0" aria-label="모집 인원" disabled={crewSum > 0}
                    value={crewSum > 0 ? String(crewSum) : recruitNeedManual}
                    onChange={(e) => setRecruitNeedManual(onlyDigits(e.target.value).slice(0, 2))} />
                  <span>명</span>
                </RecruitPart>
              </RecruitRow>
              <RecruitNote>
                {crewSum > 0
                  ? `모집 인원은 위 숙련도별 인원의 합계입니다 (${crewCounts.map(([k, n]) => `${k} ${n}명`).join(" · ")}).`
                  : "숙련도를 고르고 숙련도별 인원을 적으면 그 합계가 모집 인원으로 들어갑니다."}
              </RecruitNote>
              {recruitNeed > 1 && (
                <RecruitNote>모집 인원만큼 같은 내용의 오더 {recruitNeed}건이 올라가고, 한 건에 한 분씩 배정됩니다.</RecruitNote>
              )}
            </Section>
          )}
          {showRecruit && isEdit && (
            <Section>
              <Label>모집 인원</Label>
              <div style={{ fontSize: 16, color: THEME.text, lineHeight: 1.5, wordBreak: "keep-all" }}>
                작업 총 인원 {editOrder.recruit.total}명 중 모집 인원 {editOrder.recruit.need}명
                {editOrder.recruit.need > 1 ? ` · 이 오더는 ${editOrder.recruit.slot}번째 자리${editOrder.recruit.skill ? ` (${editOrder.recruit.skill})` : ""}` : ""}
              </div>
              <RecruitNote>접수한 뒤에는 인원과 숙련도를 바꿀 수 없습니다. 바꾸려면 이 오더를 취소하고 다시 접수해 주세요.</RecruitNote>
            </Section>
          )}

          {/* 면적 입력 */}
          {showDetail && detailConfig?.areaInput && (
            <Section>
              <Label>면적</Label>
              <AreaRow>
                <Input style={{ flex: 1 }} type="number" placeholder="면적 입력" value={areaValue} onChange={(e) => setAreaValue(e.target.value)} />
                <ChipGrid style={{ flexShrink: 0 }}>
                  {(Array.isArray(detailConfig.areaInput) ? detailConfig.areaInput : ["평", "m2"]).map((unit) => (
                    <Chip key={unit} $selected={areaUnit === unit} onClick={() => setAreaUnit(unit)}>{unit}</Chip>
                  ))}
                </ChipGrid>
              </AreaRow>
            </Section>
          )}

          {/* 건물유형 (config에 buildingTypes 없을 때 기본 목록) — 라벨 '공간유형' → '건물유형' (대표 지시 8/7) */}
          {showDetail && !hideBuildingType && !detailConfig?.buildingTypes && (
            <Section>
              <Label>건물유형</Label>
              <ChipGrid>
                {SPACE_TYPES.map((type) => (
                  <Chip key={type} $selected={spaceType === type} onClick={() => setSpaceType(type)}>{type}</Chip>
                ))}
              </ChipGrid>
            </Section>
          )}

          {/* 상세 요청내용 */}
          <Section>
            <Label>상세 요청내용</Label>
            <TextArea
              placeholder={detailConfig?.detailPlaceholder || "구체적인 작업내용, 면적, 기타 요청사항을 입력하세요..."}
              value={detail}
              onChange={(e) => setDetail(e.target.value)}
            />
            <CheckRow>
              <input type="checkbox" checked={callFirst} onChange={(e) => { setCallFirst(e.target.checked); if (e.target.checked) setDetail((prev) => prev + "\n전화먼저 주세요!"); }} />
              전화먼저 주세요!
            </CheckRow>
            {/* 구인 조건 체크 문구 — 팀원.기술자 구인에서만, 여러 개 선택 (대표 리뷰 11/21) */}
            {Array.isArray(detailConfig?.checkTags) && detailConfig.checkTags.length > 0 && (
              <CheckWrap>
                {detailConfig.checkTags.map((tag) => (
                  <CheckRow key={tag}>
                    <input type="checkbox" checked={workerTags.includes(tag)} onChange={() => toggleWorkerTag(tag)} />
                    {tag}
                  </CheckRow>
                ))}
              </CheckWrap>
            )}
            {!selfOrder && !isInfoType && !insuranceHidden(userData) && (
            <CheckRow style={{ alignItems: "flex-start", lineHeight: 1.45 }}>
              <input type="checkbox" style={{ flexShrink: 0, marginTop: 4 }} checked={insurancePreferred} onChange={(e) => { setInsurancePreferred(e.target.checked); if (e.target.checked) setDetail((prev) => prev + "\n" + INSURANCE_PREFER_TEXT); else setDetail((prev) => prev.replace("\n" + INSURANCE_PREFER_TEXT, "").replace(INSURANCE_PREFER_TEXT, "")); }} />
              {INSURANCE_PREFER_TEXT}
            </CheckRow>
            )}
          </Section>

          {/* 현장사진등록 */}
          <Section $half>
            <Label>현장사진등록 (선택, 최대 {MAX_PHOTOS}장)</Label>
            <input ref={fileInputRef} type="file" accept="image/*" multiple style={{ display: "none" }} onChange={handlePhotoAdd} />
            {/* 4칸을 항상 박스로 채워 보여준다 (형 지시 7/28) — 채워진 칸 / + 추가 칸 / 빈 칸 */}
            <PhotoGrid>
              {/* 옛 오더에 기존 사진이 한도보다 많으면 칸을 늘려 다 보여 준다 (지우지 않으면 그대로 저장) */}
              {Array.from({ length: Math.max(MAX_PHOTOS, photos.length) }).map((_, i) => {
                const p = photos[i];
                if (p) {
                  const pct = uploadProgress[i];
                  return (
                    <PhotoBox key={i} $filled style={{ padding: 0 }}>
                      <PhotoPreview src={p.preview} alt={`사진${i + 1}`} />
                      {typeof pct === "number" && pct < 100 && (
                        <PhotoUploadOverlay>
                          <PhotoUploadPct>{pct}%</PhotoUploadPct>
                          <PhotoUploadTrack><PhotoUploadFill style={{ width: `${pct}%` }} /></PhotoUploadTrack>
                        </PhotoUploadOverlay>
                      )}
                      {!submitting && (
                        <RemoveBtn onClick={() => handlePhotoRemove(i)}><IoCloseCircle size={22} color="#fff" /></RemoveBtn>
                      )}
                    </PhotoBox>
                  );
                }
                if (i === photos.length) {
                  return (
                    <PhotoBox key={i} onClick={() => !compressing && fileInputRef.current?.click()}>
                      {compressing ? <PhotoBoxHint>압축 중</PhotoBoxHint> : "+"}
                    </PhotoBox>
                  );
                }
                return <PhotoBoxEmpty key={i} />;
              })}
            </PhotoGrid>
            <PhotoHint>
              {photos.length > 0
                ? `${photos.length}/${MAX_PHOTOS}장 · 업로드 시 자동 압축(최대 ${RESIZE_PX}px)${totalPhotoSizeText ? ` · 합계 ${totalPhotoSizeText}` : ""}`
                : `사진은 업로드할 때 자동으로 압축돼요 (최대 ${RESIZE_PX}px, JPEG)`}
            </PhotoHint>
          </Section>

          {/* 주소 */}
          <Section $half>
            <Label>주소</Label>
            <ChipGrid $min={110} style={{ marginBottom: 10 }}>
              <Chip type="button" $selected={!regionOnly} onClick={() => switchAddrMode(false)}>주소 검색</Chip>
              <Chip type="button" $selected={regionOnly} onClick={() => switchAddrMode(true)}>시·군·구만 입력</Chip>
            </ChipGrid>
            {regionOnly ? (
              <>
                <div style={{ display: "flex", gap: 8 }}>
                  <TimeSelect value={regionSido} onChange={(e) => pickRegion(e.target.value, "")}>
                    <option value="">시/도</option>
                    {KR_AREAS.map((a) => <option key={a.sido} value={a.sido}>{a.sido}</option>)}
                  </TimeSelect>
                  <TimeSelect value={regionGu} disabled={!regionSido} onChange={(e) => pickRegion(regionSido, e.target.value)}>
                    <option value="">시/군/구 (전체)</option>
                    {(KR_AREAS.find((a) => a.sido === regionSido)?.guList || []).map((g) => <option key={g} value={g}>{g}</option>)}
                  </TimeSelect>
                </div>
                <PhotoHint style={{ marginTop: 8 }}>시·군·구만 정해도 접수할 수 있습니다. 상세 위치는 배정 뒤 채팅으로 알려 주세요.</PhotoHint>
              </>
            ) : (
              <>
                <AddressRow onClick={openDaumPostcode}>
                  <AddressText $hasValue={!!address}>{address || "주소를 검색하세요"}</AddressText>
                  <AddressBtn type="button">검색</AddressBtn>
                </AddressRow>
                {address && (
                  <Input style={{ marginTop: 8 }} placeholder="상세주소 입력 (동/호수 등)" value={addressDetail} onChange={(e) => setAddressDetail(e.target.value)} />
                )}
              </>
            )}
            {/* 구인 — 주소 아래에서 현장도착 / 픽업위치 중 하나를 고른다. 현장도착은 주소지를, 픽업위치는 입력칸을 보여 준다 (대표 리뷰 11/21) */}
            {arrivalSec && (
              <>
                <WageLabel>{arrivalSec.label}</WageLabel>
                <ChipGrid $min={110} style={{ marginTop: 8 }}>
                  <Chip $selected={arrivalMode === "site"} onClick={() => setArrivalMode("site")}>현장도착</Chip>
                  <Chip $selected={arrivalMode === "pickup"} onClick={() => setArrivalMode("pickup")}>픽업위치</Chip>
                </ChipGrid>
                {arrivalMode === "site" && (
                  <FieldRow style={{ marginTop: 12 }}>
                    <InputFieldLabel>현장도착</InputFieldLabel>
                    <ArrivalText>{fullAddress || "위에서 주소를 검색하면 그 주소가 표시됩니다"}</ArrivalText>
                  </FieldRow>
                )}
                {arrivalMode === "pickup" && (
                  <FieldRow style={{ marginTop: 12 }}>
                    <InputFieldLabel>픽업위치</InputFieldLabel>
                    <Input
                      style={{ flex: 1 }}
                      placeholder={arrivalSec.fields?.find((f) => f.key === "pickup")?.placeholder || "픽업 장소 입력"}
                      value={pickupPlace}
                      onChange={(e) => setPickupPlace(e.target.value)}
                    />
                  </FieldRow>
                )}
              </>
            )}
          </Section>

          {/* ─── B2B 거래 조건 필드들 ─── */}

          {/* 작업날짜 */}
          <Section $half>
            <Label>{COMMON_B2B_FIELDS.workDate.label}</Label>
            <ChipGrid>
              {COMMON_B2B_FIELDS.workDate.options.map((opt) => (
                <Chip key={opt} $selected={workDate === opt} onClick={() => setWorkDate(opt)}>{opt}</Chip>
              ))}
            </ChipGrid>
            {workDate === "예약날짜" && (
              <Input style={{ marginTop: 10 }} type="date" min={ymdLocal(new Date())} max={reserveMaxDate()} value={workDatePicker} onChange={(e) => setWorkDatePicker(e.target.value)} />
            )}
          </Section>

          {/* 작업시간 */}
          <Section $half>
            <Label>{COMMON_B2B_FIELDS.workTime.label}</Label>
            <ChipGrid>
              {COMMON_B2B_FIELDS.workTime.options.map((opt) => (
                <Chip key={opt} $selected={workTimeMode === opt} onClick={() => { setWorkTimeMode(opt); if (opt === "작업시작 설정" && !workTimeStart) setWorkTimeStart("08:00"); }}>{opt}</Chip>
              ))}
            </ChipGrid>
            {workTimeMode === "작업시작 설정" && (() => {
              const wsH = workTimeStart.split(":")[0] || "";
              const wsM = workTimeStart.split(":")[1] || "";
              return (
                <div style={{ marginTop: 10 }}>
                  <div style={{ fontSize: 15, color: THEME.muted, marginBottom: 6 }}>작업 시작 시각 (10분 단위, 24시간)</div>
                  <TimeSelectRow>
                    <TimeSelect value={wsH} onChange={(e) => setWorkTimeStart(`${e.target.value}:${wsM || "00"}`)}>
                      <option value="" disabled>시</option>
                      {Array.from({ length: 24 }, (_, h) => String(h).padStart(2, "0")).map((h) => (
                        <option key={h} value={h}>{h}시</option>
                      ))}
                    </TimeSelect>
                    <TimeColon>:</TimeColon>
                    <TimeSelect value={wsM} onChange={(e) => setWorkTimeStart(`${wsH || "00"}:${e.target.value}`)}>
                      <option value="" disabled>분</option>
                      {["00", "10", "20", "30", "40", "50"].map((m) => (
                        <option key={m} value={m}>{m}분</option>
                      ))}
                    </TimeSelect>
                  </TimeSelectRow>
                </div>
              );
            })()}
          </Section>

          {/* 연락처 — 접수자(인증된 본인, 자동) + 고객(실무자) */}
          {!selfOrder && (
          <Section>
            <Label>연락처</Label>
            <ContactGrid>
            <div>
            {pcWide && <div style={{ fontSize: 14, fontWeight: 700, color: "#14181F", margin: "0 0 9px" }}>접수자 — 인증된 번호</div>}
            <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "10px 12px", background: THEME.background, borderRadius: 10, fontSize: 16, color: THEME.text, ...(pcWide ? { height: 48, boxSizing: "border-box" } : null) }}>
              <span style={{ color: THEME.success }}>✓</span>
              <span style={{ color: THEME.muted }}>접수자</span>
              <span style={{ fontWeight: 600 }}>{contactPhone || "인증된 번호"}</span>
            </div>
            </div>
            <div>
            <div style={pcWide ? { fontSize: 14, fontWeight: 700, color: "#14181F", margin: "0 0 9px" } : { fontSize: 15, color: THEME.muted, margin: "12px 0 6px" }}>고객 또는 실무자</div>
            <Input type="tel" placeholder="고객 또는 실무자 전화번호 (선택)" value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} />
            </div>
            </ContactGrid>
          </Section>
          )}

          {/* 팀원.기술자 구인 — 지급금액 (대표 10/14) */}
          {isWorkerCall && (
          <Section>
            <Label>지급금액</Label>
            <WageLabel>지급 방식</WageLabel>
            <ChipGrid $min={90} style={{ marginTop: 8 }}>
              {["일급", "시급", "건당", "월급", "협의"].map((m) => (
                <Chip key={m} $selected={wageMethod === m} onClick={() => setWageMethod(m)}>{m}</Chip>
              ))}
            </ChipGrid>
            {wageMethod !== "협의" && (
              <>
                <WageLabel>지급 금액</WageLabel>
                <Input style={{ marginTop: 8 }} inputMode="numeric" placeholder="금액 직접 입력 (원)" value={withComma(wageAmount)}
                  onChange={(e) => setWageAmount(onlyDigits(e.target.value))} />
              </>
            )}
            <WageLabel>지급 시점</WageLabel>
            <ChipGrid $min={90} style={{ marginTop: 8 }}>
              {["당일", "주 단위", "월 단위", "협의"].map((t) => (
                <Chip key={t} $selected={wageTiming === t} onClick={() => setWageTiming(t)}>{t}</Chip>
              ))}
            </ChipGrid>
          </Section>
          )}

          {/* 단가유형 */}
          {!isWorkerCall && (
          <Section>
            <LabelRow>
              <Label style={{ marginBottom: 0 }}>{COMMON_B2B_FIELDS.priceType.label}</Label>
              <HelpBtn type="button" onClick={() => setHelpPopup({ title: "단가유형 안내", items: COMMON_B2B_FIELDS.priceType.options.filter(forThisCategory).map((o) => ({ name: o.label, desc: o.desc })) })}>?</HelpBtn>
            </LabelRow>
            <ChipGrid $min={110} style={{ marginTop: 12 }}>
              {COMMON_B2B_FIELDS.priceType.options.filter(forThisCategory).filter((opt) => !selfOrder || opt.value === "fixed").map((opt) => (
                <Chip key={opt.value} $selected={b2bPriceType === opt.value} onClick={() => setB2bPriceType(opt.value)}>{opt.label}</Chip>
              ))}
            </ChipGrid>
            {COMMON_B2B_FIELDS.priceType.options.find((o) => o.value === b2bPriceType)?.hasInput && (() => {
              const opt = COMMON_B2B_FIELDS.priceType.options.find((o) => o.value === b2bPriceType);
              const unit = opt?.unit || "원";
              return (
                /* '최대 300만원' 문구와 300만원 상한을 뺐다 (대표 리뷰 11/27 — 시공대금 카드 결제 링크를 빼면서 같이) */
                <Input style={{ marginTop: 10 }} inputMode="numeric" placeholder={opt?.inputLabel || `금액 입력 (${unit})`} value={withComma(b2bPriceAmount)}
                  onChange={(e) => setB2bPriceAmount(onlyDigits(e.target.value).slice(0, 12))} />
              );
            })()}
            {/* 정보공유 유형 — 소개비 설정: 미설정 / 고정금액 / 계약금액비율 / 홈프로 제안받기 (대표 10/26) */}
            {isInfoType && (() => {
              const inc = COMMON_B2B_FIELDS.infoIncentive;
              const rowStyle = { display: "flex", alignItems: "center", gap: 8, marginTop: 10 };
              return (
                <div style={{ marginTop: 14 }}>
                  <div style={{ fontSize: 16, fontWeight: 700, color: THEME.text }}>{inc.label}</div>
                  <ChipGrid style={{ marginTop: 10 }}>
                    {inc.types.map((t) => (
                      <Chip key={t.value} $selected={infoIncType === t.value} onClick={() => setInfoIncType(t.value)}>{t.label}</Chip>
                    ))}
                  </ChipGrid>
                  {inc.types.find((t) => t.value === infoIncType)?.desc && (
                    <div style={{ fontSize: 14, color: THEME.text, marginTop: 8 }}>{inc.types.find((t) => t.value === infoIncType).desc}</div>
                  )}
                  {infoIncType === "fixed" && (<>
                    <div style={rowStyle}>
                      <Input style={{ flex: 1 }} inputMode="numeric" value={withComma(infoIncFixed)} onChange={(e) => setInfoIncFixed(onlyDigits(e.target.value))} />
                      <span style={{ fontSize: 15, color: THEME.text }}>{inc.fixed.unit}</span>
                    </div>
                    <div style={{ fontSize: 14, color: THEME.text, marginTop: 4 }}>등록 가능 범위: {inc.fixed.min.toLocaleString()}원 ~ {inc.fixed.max.toLocaleString()}원</div>
                  </>)}
                  {infoIncType === "rate" && (<>
                    <div style={rowStyle}>
                      <Input style={{ flex: 1 }} inputMode="numeric" value={infoIncRate} onChange={(e) => setInfoIncRate(onlyDigits(e.target.value).slice(0, 2))} />
                      <span style={{ fontSize: 15, color: THEME.text }}>{inc.rate.unit}</span>
                    </div>
                    <div style={{ fontSize: 14, color: THEME.text, marginTop: 4 }}>등록 가능 범위: {inc.rate.min}% ~ {inc.rate.max}%</div>
                  </>)}
                  {infoIncType !== "none" && (
                    <div style={{ fontSize: 14, color: THEME.text, marginTop: 10, lineHeight: 1.5 }}>{inc.payNote}<br />{inc.notice}</div>
                  )}
                  <div style={{ fontSize: 14, color: THEME.text, marginTop: 10, lineHeight: 1.5 }}>
                    매칭 후 현장 상황으로 인해 계약이 불발되거나 취소될 경우, 소개비 지급 의무는 소멸됩니다.<br />
                    허위 정보 등록 시 등록된 오더의 즉시 삭제는 물론, 누적 횟수에 따라 플랫폼 이용이 영구 제한될 수 있으니 신중하게 등록해 주세요.
                  </div>
                </div>
              );
            })()}
          </Section>
          )}

          {/* 결제방식 — 선결제 / 후불 (형·대표님 확정 9/11). 금액 없는 유형은 선결제 불가. H-포인트 유형은 대금이 H-포인트라 결제방식 없음 (9/12) */}
          {/* 9/13 대표 확정: 홈프로에는 선결제가 없다 — 결제방식 칸을 화면에서 뺀다 (payMode 는 구 오더 호환용으로만 남김) */}
          {false && !isInfoType && b2bPriceType !== "hpoint" && (
            <Section>
              <LabelRow>
                <Label style={{ marginBottom: 0 }}>{COMMON_B2B_FIELDS.payMode.label}</Label>
                <HelpBtn type="button" onClick={() => setHelpPopup({ title: "결제방식 안내", items: COMMON_B2B_FIELDS.payMode.options.map((o) => ({ name: o.label, desc: o.desc })) })}>?</HelpBtn>
              </LabelRow>
              <ChipGrid style={{ marginTop: 12 }}>
                {COMMON_B2B_FIELDS.payMode.options.map((opt) => {
                  const disabled = opt.value === "prepay" && !isPricedType;
                  return (
                    <Chip key={opt.value} $selected={payMode === opt.value} style={disabled ? { opacity: 0.45 } : undefined}
                      onClick={() => { if (disabled) { showToast("선결제는 시공금액·잔금 유형에서만 고를 수 있어요"); return; } setPayMode(opt.value); }}>
                      {opt.label}
                    </Chip>
                  );
                })}
              </ChipGrid>
              {payMode === "prepay" && (
                <div style={{ marginTop: 10, fontSize: 15, color: THEME.muted, lineHeight: 1.5 }}>
                  홈프로가 수락하면 결제 요청이 옵니다. 결제한 금액은 작업 완료 후 수행 홈프로에게 지급되고, 소개수수료는 접수자에게 돌아옵니다.
                </div>
              )}
            </Section>
          )}

          {/* 소개수수료 — 정보공유 유형은 자체 보상이 있어 숨긴다 */}
          {/* 셀프 등록 — 앱 밖 수주 건을 본인이 등록 (대표 8/20 보험 기획). 켜면 소개수수료·홈프로 선택은 숨긴다 */}
          {selfOrder && !isEdit && (
          <Section>
            <Label>셀프보장등록</Label>
            <div style={{ fontSize: 15, color: THEME.text, lineHeight: 1.5 }}>앱 밖에서 직접 수주한 일을 등록합니다. 등록하면 바로 나의오더현황에 배정 상태로 들어가고, 현장 체크인·체크아웃 기록으로 보험 적용을 받을 수 있습니다. 소개수수료·홈프로 선택은 없습니다.</div>
          </Section>
          )}

          {!isInfoType && !isBalanceType && !selfOrder && !isWorkerCall && (
          <Section>
            <LabelRow>
              <Label style={{ marginBottom: 0 }}>{COMMON_B2B_FIELDS.referralFee.label}</Label>
              <HelpBtn type="button" onClick={() => setHelpPopup({ title: "소개수수료 안내", text: COMMON_B2B_FIELDS.referralFee.desc })}>?</HelpBtn>
            </LabelRow>
            <ChipGrid style={{ marginTop: 12, marginBottom: 12 }}>
              {COMMON_B2B_FIELDS.referralFee.types.filter(forThisCategory).filter((t) => !t.onlyPriceType || t.onlyPriceType === b2bPriceType).map((t) => (
                <Chip key={t.value} $selected={referralFeeType === t.value} onClick={() => setReferralFeeType(t.value)}>{t.label}</Chip>
              ))}
            </ChipGrid>
            {referralFeeType === "fixed" && (
              <>
                <ChipGrid>
                  {COMMON_B2B_FIELDS.referralFee.fixedAmounts.map((amt) => (
                    <Chip key={amt} $selected={referralFeeFixed === String(amt)} onClick={() => { setReferralFeeFixed(String(amt)); setReferralFeeFixedCustom(""); }}>
                      {amt.toLocaleString()}원
                    </Chip>
                  ))}
                  <Chip $selected={referralFeeFixed === "custom"} onClick={() => setReferralFeeFixed("custom")}>직접입력</Chip>
                </ChipGrid>
                {referralFeeFixed === "custom" && (
                  <Input style={{ marginTop: 10 }} inputMode="numeric" placeholder="수수료 금액 (원)" value={withComma(referralFeeFixedCustom)} onChange={(e) => setReferralFeeFixedCustom(onlyDigits(e.target.value))} />
                )}
              </>
            )}
            {referralFeeType === "multiple" && (
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <Input style={{ flex: 1 }} type="number" min="0" step="0.1" inputMode="decimal" placeholder="숫자 입력" value={referralFeeTimes} onChange={(e) => setReferralFeeTimes(e.target.value)} />
                <span style={{ fontSize: 16, color: THEME.text, flexShrink: 0 }}>배수</span>
              </div>
            )}
            {referralFeeType === "rate" && (
              <ChipGrid>
                {referralRates.map((r) => (
                  <Chip key={r} $selected={referralFeeRate === String(r)} onClick={() => setReferralFeeRate(String(r))}>{r}%</Chip>
                ))}
                <div style={{ width: "100%", fontSize: 14, color: THEME.muted, marginTop: 4 }}>
                  소개수수료 비율은 당사자끼리 정합니다 (상한 없음)
                </div>
              </ChipGrid>
            )}
            {referralFeeType === "hpoint" && (
              <>
                <ChipGrid>
                  {COMMON_B2B_FIELDS.referralFee.hpointAmounts.map((pt) => (
                    <Chip key={pt} $selected={referralFeeHpoint === String(pt)} onClick={() => { setReferralFeeHpoint(String(pt)); setReferralFeeHpointCustom(""); }}>
                      {pt.toLocaleString()}P
                    </Chip>
                  ))}
                  <Chip $selected={referralFeeHpoint === "custom"} onClick={() => setReferralFeeHpoint("custom")}>직접입력</Chip>
                </ChipGrid>
                {referralFeeHpoint === "custom" && (
                  <Input style={{ marginTop: 10 }} inputMode="numeric" placeholder="지급 포인트 (P)" value={withComma(referralFeeHpointCustom)} onChange={(e) => setReferralFeeHpointCustom(onlyDigits(e.target.value))} />
                )}
              </>
            )}
            {/* 소개수수료 수령 수단 — 정률 · 정액으로 걸었으면 꼭 고른다 (대표 리뷰 11/27). 보기 · 설명은 config/referralReceive.js */}
            {needsReferralReceive && (
              <>
                <Label style={{ marginTop: 24, marginBottom: 0 }}>
                  소개수수료 수령 수단 <span style={{ fontWeight: 400, fontSize: 15 }}>(필수)</span>
                </Label>
                <ChipGrid $min={170} style={{ marginTop: 12 }}>
                  {REFERRAL_RECEIVE_OPTIONS.map((o) => (
                    <Chip key={o.value} $selected={referralReceive === o.value} onClick={() => setReferralReceive(o.value)}>{o.label}</Chip>
                  ))}
                </ChipGrid>
                {REFERRAL_RECEIVE_OPTIONS.some((o) => o.value === referralReceive) && (
                  <ReceiveDesc>{REFERRAL_RECEIVE_OPTIONS.find((o) => o.value === referralReceive).desc}</ReceiveDesc>
                )}
                {/* PG 로 받을 수 있는 수단을 골랐으면 수수료 고지 문구 (대표 리뷰 11/28 '오더 등록 화면 고지 문구') */}
                {(referralReceive === "pg" || referralReceive === "any") && <ReceiveDesc>{PG_FEE_NOTICE}</ReceiveDesc>}
                {(referralReceive === "pg" || referralReceive === "any") && myAccount === null && (
                  <ReceiveDesc style={{ fontWeight: 600 }}>
                    PG안전결제로 받으려면 정산계좌가 필요합니다. 접수한 뒤 비즈프로필에서 정산계좌를 등록해 주세요.
                  </ReceiveDesc>
                )}
              </>
            )}
          </Section>
          )}

          {/* 보험 조건(선택/보험가입 필수) 칸은 뺐다 — 오픈 초기에 제한을 두지 않는다 (대표 10/2).
              대신 상세 요청내용에 '보험 가입 업체 선호' 체크를 둔다. 예전에 필수로 접수된 오더는 수정해도 그대로 유지 */}

          {/* 홈프로 선택 — 셀프 등록이면 없음 */}
          {!selfOrder && (
          <Section $half={!isInfoType}>
            <LabelRow>
              <Label style={{ marginBottom: 0 }}>{COMMON_B2B_FIELDS.matchType.label}</Label>
              <HelpBtn type="button" onClick={() => setHelpPopup({ title: "홈프로 선택(매칭방식) 안내", items: COMMON_B2B_FIELDS.matchType.options.map((o) => ({ name: o.label, desc: o.desc })) })}>?</HelpBtn>
            </LabelRow>
            <ChipGrid style={{ marginTop: 12 }}>
              {COMMON_B2B_FIELDS.matchType.options.map((opt) => (
                <Chip key={opt.value} $selected={matchType === opt.value} onClick={() => setMatchType(opt.value)}>{opt.label}</Chip>
              ))}
            </ChipGrid>
            {matchType === "direct" && (
              <DirectAssignWrap>
                <FieldLabel>지정할 홈프로 전화번호</FieldLabel>
                <PhoneInput
                  placeholder="010-0000-0000"
                  value={directPhone}
                  onChange={e => setDirectPhone(e.target.value)}
                />
                <DirectDesc>사전에 약속된 홈프로의 전화번호를 입력해주세요.</DirectDesc>
              </DirectAssignWrap>
            )}
          </Section>
          )}

          {/* 등록 버튼 — 미리보기 화면으로 진입 */}
          <SubmitSection>
            <SubmitButton disabled={!selectedCategory} onClick={handleGoPreview}>
              다음 (입력 확인)
            </SubmitButton>
          </SubmitSection>
        </>
      )}
      {toast && <OrderToast>{toast}</OrderToast>}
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
      {showAddressSearch && (
        <AddressModalOverlay onClick={() => setShowAddressSearch(false)}>
          <AddressModalBox onClick={(e) => e.stopPropagation()}>
            <AddressModalHeader>
              <AddressModalTitle>주소 검색</AddressModalTitle>
              <AddressCloseBtn onClick={() => setShowAddressSearch(false)}>✕</AddressCloseBtn>
            </AddressModalHeader>
            <AddressEmbedWrap ref={addressEmbedRef} />
          </AddressModalBox>
        </AddressModalOverlay>
      )}
    </>
  );
};

/* 셀프보장등록 안내 줄 — 흰 면 + 1px 테두리 한 줄 (대표 리뷰 11/02) */
const SelfCoverRow = styled.button`
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  padding: 14px 14px;
  background: ${THEME.surface};
  border: 1px solid ${THEME.border};
  border-radius: 10px;
  font-family: inherit;
  text-align: left;
  cursor: pointer;
  &:active { opacity: 0.85; }
  &:focus { outline: none; }
  ${pcOnly`padding: 18px 20px; &:hover { border-color: ${THEME.primary}; }`}
`;
const SelfCoverText = styled.span`
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
  word-break: keep-all;
`;
const SelfCoverTitle = styled.span`
  font-size: 16px;
  font-weight: 600;
  color: ${THEME.text};
  line-height: 1.35;
`;
const SelfCoverDesc = styled.span`
  font-size: 13px;
  color: ${THEME.text};
  line-height: 1.45;
`;

/* ── 동적 폼 추가 스타일 ── */
const NoticeBox = styled.div`
  margin: 12px 12px 0;
  padding: 16px;
  background: ${THEME.purpleLight};
  border-radius: 12px;
  font-size: 15px;
  font-weight: 400;
  color: ${THEME.textSecondary};
  line-height: 1.6;
  white-space: pre-line;
  ${pcOnly`grid-column: 1 / -1; margin: 0; padding: 16px 20px; border-radius: 0; color: ${PC.ink};`}
`;

const GroupLabel = styled.div`
  font-size: 16px;
  font-weight: 700;
  color: ${THEME.textSecondary};
  background: ${THEME.background};
  padding: 6px 10px;
  border-radius: 6px;
  margin: 14px 0 8px;
  &:first-child { margin-top: 4px; }
`;

const FieldGrid = styled.div`
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 10px;
  overflow: hidden;
`;

const FieldItem = styled.div`
  display: flex;
  flex-direction: column;
  gap: 4px;
`;

const FieldLabel = styled.div`
  font-size: 14px;
  font-weight: 400;
  color: ${THEME.muted};
  ${pcOnly`font-weight: 700; color: ${PC.ink}; margin-bottom: 9px;`}
`;

const FieldInput = styled.input`
  width: 100%;
  box-sizing: border-box;
  padding: 10px 12px;
  border: 1px solid ${THEME.border};
  border-radius: 10px;
  font-size: 16px;
  font-family: inherit;
  outline: none;
  &:focus { border-color: ${THEME.primary}; }
`;

const AreaRow = styled.div`
  display: flex;
  align-items: center;
  gap: 10px;
  ${pcOnly`max-width: 460px; & ${ChipGrid} { display: flex; } & ${Chip} { min-width: 64px; }`}
`;

/* 입력 칸 묶음 — 폰은 그냥 세로, PC 는 한 줄 $n 칸(기본 3) */
const FieldsGrid = styled.div`
  ${pcOnly`
    display: grid; grid-template-columns: repeat(${({ $n }) => $n || 3}, minmax(0, 1fr)); gap: 24px 26px; align-items: start;
    & > div { margin-top: 0; }
    & > label { grid-column: 1 / -1; margin-bottom: 0 !important; }
    & input { max-width: none; }
  `}
`;

/* 연락처 두 칸 — PC 에서만 나란히 */
const ContactGrid = styled.div`
  ${pcOnly`display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 26px; align-items: end; & input { max-width: none; }`}
`;

/* 직접 입력 항목 한 줄 (라벨 + 입력칸 + 단위) */
const FieldRow = styled.div`
  display: flex;
  align-items: center;
  gap: 10px;
  & + & { margin-top: 10px; }
  ${pcOnly`flex-wrap: wrap; gap: 9px 10px; min-width: 0; grid-column: ${({ $wide, $span2 }) => ($wide ? "1 / -1" : $span2 ? "span 2" : "auto")};`}
`;

const InputFieldLabel = styled.div`
  flex: 0 0 96px;
  font-size: 15px;
  color: ${THEME.textSecondary};
  ${pcOnly`flex: 0 0 100%; font-size: 14px; font-weight: 700; color: ${PC.ink};`}
`;

const FieldUnit = styled.div`
  flex: 0 0 auto;
  font-size: 15px;
  color: ${THEME.textSecondary};
`;

/* 구인 모집 인원 한 줄 — "작업 총 인원 [ ]명 중 / 모집 인원 [ ]명". 폰에서 좁으면 두 덩이로 줄이 바뀐다 */
const RecruitRow = styled.div`
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px 14px;
`;
const RecruitPart = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 16px;
  color: ${THEME.text};
  white-space: nowrap;
`;
const RecruitInput = styled(Input)`
  width: 72px;
  flex: 0 0 72px;
  padding: 12px 6px;
  text-align: center;
  font-weight: 700;
  &:disabled { background: #f3f5f7; color: ${THEME.text}; -webkit-text-fill-color: ${THEME.text}; opacity: 1; }
`;
const RecruitNote = styled.div`
  margin-top: 10px;
  font-size: 15px;
  line-height: 1.5;
  color: ${THEME.text};
  word-break: keep-all;
`;

/* 소개수수료 수령 수단 — 고른 보기의 설명 글 */
const ReceiveDesc = styled.div`
  margin-top: 10px;
  font-size: 15px;
  line-height: 1.5;
  color: ${THEME.text};
  word-break: keep-all;
`;

const TimeRow = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 10px;
`;

const ChipRow4 = styled.div`
  display: flex;
  gap: 8px;
`;

const LabelRow = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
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

const ServiceChangeLink = styled.button`
  padding: 8px 12px;
  border: none;
  background: none;
  color: ${THEME.primary};
  font-size: 15px;
  font-weight: 600;
  cursor: pointer;
  font-family: inherit;
  text-decoration: underline;
  &:active { opacity: 0.7; }
`;

const TimeSelectRow = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  ${pcOnly`max-width: 320px;`}
`;

const TimeSelect = styled.select`
  flex: 1;
  padding: 12px;
  border: 1px solid ${THEME.border};
  border-radius: 10px;
  font-size: 16px;
  font-family: inherit;
  background: ${THEME.surface};
  color: ${THEME.text};
  outline: none;
  &:focus { border-color: ${THEME.primary}; }
`;

const TimeColon = styled.span`
  font-size: 18px;
  font-weight: 700;
  color: ${THEME.muted};
`;

const HelpOverlay = styled.div`
  position: fixed;
  inset: 0;
  background: rgba(0,0,0,0.45);
  z-index: 1100;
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

const AddressModalOverlay = styled.div`
  position: fixed;
  top: 0; left: 0; right: 0; bottom: 0;
  background: rgba(0,0,0,0.5);
  z-index: 1000;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
`;

const AddressModalBox = styled.div`
  background: #fff;
  border-radius: 16px;
  width: 100%;
  max-width: 420px;
  height: 70vh;
  display: flex;
  flex-direction: column;
  overflow: hidden;
`;

const AddressModalHeader = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16px 20px;
  border-bottom: 1px solid ${THEME.border};
`;

const AddressModalTitle = styled.div`
  font-size: 18px;
  font-weight: 600;
  color: ${THEME.text};
`;

const AddressCloseBtn = styled.button`
  border: none;
  background: none;
  font-size: 22px;
  color: ${THEME.muted};
  cursor: pointer;
  padding: 4px;
`;

const AddressEmbedWrap = styled.div`
  flex: 1;
  width: 100%;
`;

// 머리 [<] 는 화면 안 단계부터 되돌린다 — 단계가 없을 때만 이전 화면으로 (대표 리뷰 11/02)
const OrderCreatePage = () => {
  const navigate = useNavigate();
  const backRef = useRef(null);
  const onBack = () => {
    if (backRef.current && backRef.current()) return;
    navigate(-1);
  };
  return (
    <SimpleBackLayout NAME="예약접수" onBack={onBack}>
      <OrderCreateContent backRef={backRef} />
    </SimpleBackLayout>
  );
};

export default OrderCreatePage;

const toastFadeIn = keyframes`
  from { transform: translate(-50%, 10px); opacity: 0; }
  to { transform: translate(-50%, 0); opacity: 1; }
`;

const DirectAssignWrap = styled.div`
  margin-top: 12px;
`;

const PhoneInput = styled.input`
  ${pcOnly`max-width: 420px;`}
  width: 100%;
  box-sizing: border-box;
  padding: 12px;
  border: 1px solid ${THEME.border};
  border-radius: 10px;
  font-size: 16px;
  font-family: inherit;
  outline: none;
  &:focus {
    border-color: ${THEME.primary};
  }
`;

const DirectDesc = styled.div`
  font-size: 14px;
  color: #555;
  margin-top: 4px;
  ${pcOnly`color: ${PC.body}; margin-top: 8px;`}
`;

const OrderToast = styled.div`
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
  animation: ${toastFadeIn} 0.25s ease-out;
`;

/* ── PC 좌우 2단 틀 (pcWide 일 때만 그린다) ── */
const PcShell = styled.div`
  display: grid; grid-template-columns: 300px minmax(0, 1fr); gap: 24px; align-items: start;
  width: 100%; max-width: 1180px; margin: 0 auto; padding: 24px 32px 80px; box-sizing: border-box; color: ${PC.ink}; word-break: keep-all;
  @media (max-width: 1240px) { grid-template-columns: 250px minmax(0, 1fr); gap: 18px; padding: 20px 20px 80px; }
`;
const PcMain = styled.div`
  display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; align-items: stretch; min-width: 0;
  @media (max-width: 1100px) { grid-template-columns: minmax(0, 1fr); }
`;
const PcAside = styled.aside`
  position: sticky; top: 24px; background: #fff; border: 1px solid ${PC.line}; padding: 24px 22px; box-sizing: border-box; min-height: 320px;
`;
const PcAsideTitle = styled.h1` font-size: 23px; font-weight: 800; margin: 0 0 6px; color: ${PC.ink}; `;
const PcAsideStep = styled.div` font-size: 15px; color: ${PC.ink}; margin-bottom: 18px; b { font-weight: 800; color: ${PC.primary}; } `;
const PcAsideHead = styled.div` font-size: 15px; font-weight: 800; color: ${PC.ink}; padding: 14px 0 4px; border-top: 1px solid ${PC.line}; `;
const PcAsideRow = styled.div`
  display: grid; grid-template-columns: 74px minmax(0, 1fr) auto; gap: 8px; align-items: start; padding: 10px 0; font-size: 15px; line-height: 1.45;
  & + & { border-top: 1px solid ${PC.line}; }
  span { color: ${PC.body}; } b { font-weight: 700; color: ${PC.ink}; word-break: keep-all; overflow-wrap: anywhere; }
  button { border: none; background: none; padding: 0; font-family: inherit; font-size: 14px; font-weight: 700; color: ${PC.primary}; cursor: pointer; }
`;
const PcAsideEmpty = styled.div` font-size: 15px; color: ${PC.body}; line-height: 1.6; padding: 10px 0 0; `;
