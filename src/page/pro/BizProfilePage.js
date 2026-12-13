/* eslint-disable */
import { proRegionText } from "../../utility/regionUtils";
import { isCertifiedBroker } from "../../service/BrokerService";
import React, { useState, useEffect, useRef } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import styled from "styled-components";
import {
  IoLocationOutline, IoAddOutline, IoChevronForward,
  IoPersonCircleOutline, IoStar, IoChatbubbleOutline,
  IoChevronDown, IoCloseOutline, IoCheckmarkCircle,
  IoLogoInstagram, IoLogoYoutube, IoLinkOutline, IoGlobeOutline,
  IoArrowBack, IoOpenOutline, IoTrashOutline, IoDocumentTextOutline, IoAddCircleOutline,
} from "react-icons/io5";
import { SiNaver } from "react-icons/si";
import { CATEGORIES, CATEGORY_GROUPS, THEME, getMemberTypes, memberTypesLabel } from "../../config/homeproConfig";
import { MOBILEMAINMENU } from "../../utility/constants";
import HomeLayout from "../../screen/Layout/Layout/HomeLayout";
import SimpleBackLayout from "../../screen/Layout/Layout/SimpleBackLayout";
import { pcOnly, PC } from "../../pc/pcKit";
import { useAuth } from "../../context/AuthContext";
import { db } from "../../api/config";
import { collection, query, where, getDocs, doc, getDoc } from "firebase/firestore";
import { COLLECTIONS } from "../../config/homeproConfig";
import { getProsByCategory, ACTIVE_APPROVAL_STATUSES } from "../../service/ProService";
import { upsertUserProfile } from "../../service/UserProfileService";
import TaxInvoiceForm from "../../components/TaxInvoiceForm";
import { createChatRoom } from "../../service/ChatService";
import { CATEGORY_ICONS } from "../../utility/CategoryIcons";
import { GradeBadge, GradeProgressBar, getGradeRule, GRADE_SYSTEM_ENABLED } from "../../utility/gradeUtils";
import { reportToBlacklist, BLACKLIST_REASONS } from "../../service/BlacklistService";
import { blockUser, unblockUser, isBlocked as isBlockedCheck } from "../../service/BlockService";
import { IoShieldOutline, IoBanOutline, IoImageOutline } from "react-icons/io5";
import { toDecodableImage } from "../../utility/imageUtils";
import {
  MAX_CERTIFICATES, saveBusinessLicense, removeBusinessLicense,
  addCertificate, removeCertificate, hasBusinessLicense, bizStatusLabel, isFreelancerNoBiz,
  formatUploadedAt, getCompletedOrderCount,
} from "../../service/CertificateService";

/* SNS·포트폴리오 채널 정의 — 대표 지시 7/30: 각 채널 고유 컬러 + 로고 노출 */
const SNS_META = [
  { key: "blog", label: "네이버 블로그", color: "#03C75A", Icon: SiNaver, placeholder: "blog.naver.com/아이디" },
  { key: "instagram", label: "인스타그램", color: "#D6216B", Icon: IoLogoInstagram, placeholder: "아이디 또는 주소" },
  { key: "youtube", label: "유튜브", color: "#E62117", Icon: IoLogoYoutube, placeholder: "youtube.com/@채널" },
  { key: "portfolio", label: "포트폴리오", color: "#2F3A47", Icon: IoLinkOutline, placeholder: "숨고·오늘의집 등 주소" },
  { key: "website", label: "개인 웹사이트", color: "#2F3A47", Icon: IoGlobeOutline, placeholder: "example.com" },
];

const EMPTY_SNS = { blog: "", instagram: "", youtube: "", portfolio: "", website: "" };

/* 입력값 정규화 — 프로토콜 없으면 https:// 부여, 인스타 아이디만 입력 시 프로필 주소로 */
const normalizeSnsValue = (key, raw) => {
  const v = String(raw || "").trim();
  if (!v) return "";
  if (/^https?:\/\//i.test(v)) return v;
  if (key === "instagram" && !v.includes("/") && !v.includes(".")) {
    return `https://instagram.com/${v.replace(/^@/, "")}`;
  }
  return `https://${v.replace(/^\/+/, "")}`;
};

const BizProfilePage = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { userData, refreshUser } = useAuth();
  const myUid = userData?.uid;
  const viewUid = location.state?.viewUid; // 다른 프로 프로필 보기
  const isViewingOther = viewUid && viewUid !== myUid;

  const [tab, setTab] = useState(isViewingOther ? "profile" : "profile");
  const [myPros, setMyPros] = useState([]);
  const [loadingMyPros, setLoadingMyPros] = useState(true);
  const [myProfile, setMyProfile] = useState(null);
  const [brokerCertified, setBrokerCertified] = useState(false);
  useEffect(() => {
    const target = myProfile?.uid || null;
    if (!target) { setBrokerCertified(false); return; }
    let alive = true;
    isCertifiedBroker(target).then((ok) => { if (alive) setBrokerCertified(ok); });
    return () => { alive = false; };
  }, [myProfile?.uid]);
  const [activityStats, setActivityStats] = useState({ quoteSent: 0, hireCount: 0 });
  // 정산 계좌 (소개수수료 입금받을 계좌) — 접힘 기본, 클릭 시 입력폼 (형 지시 8/8)
  const [account, setAccount] = useState({ bank: "", number: "", holder: "" });
  const [savingAccount, setSavingAccount] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [taxOpen, setTaxOpen] = useState(false); // 세금계산서 정보 칸 (대표 리뷰 11/30)

  // 포트폴리오·SNS 링크
  const [sns, setSns] = useState(EMPTY_SNS);
  const [savingSns, setSavingSns] = useState(false);
  const [snsEditKey, setSnsEditKey] = useState(null); // 지금 입력 중인 채널
  const [snsDraft, setSnsDraft] = useState("");
  const [snsPicking, setSnsPicking] = useState(false); // [채널 추가] 눌러 채널 고르는 중
  const [webView, setWebView] = useState(null); // { url, label }

  // 증명서
  const [certificates, setCertificates] = useState([]);
  const [bizLicense, setBizLicense] = useState(null);
  const [certTitle, setCertTitle] = useState("");
  const [uploadingBiz, setUploadingBiz] = useState(false);
  const [uploadingCert, setUploadingCert] = useState(false);
  const [imageView, setImageView] = useState(null); // { url, title }
  const bizFileRef = useRef(null);
  const certFileRef = useRef(null);

  // 신뢰지표 — 홈프로 누적 오더 완료 건수
  const [completedCount, setCompletedCount] = useState(null);

  // 거부 등록 / 블랙리스트 신고 (형 지시 7/31)
  const [iBlocked, setIBlocked] = useState(false); // 내가 이 사용자를 거부 등록했는지
  const [reportOpen, setReportOpen] = useState(false);
  // 프로필 팝업의 '블랙리스트 신고'로 들어오면 신고 폼을 바로 연다 (대표 지시 8/21)
  useEffect(() => { if (location.state?.openReport && viewUid) setReportOpen(true); }, [location.state?.openReport, viewUid]);
  const [reportReason, setReportReason] = useState("");
  const [reportContent, setReportContent] = useState("");
  const [reportImgs, setReportImgs] = useState([]); // 증빙 캡처 dataURL[]
  const [reportBusy, setReportBusy] = useState(false);
  const reportFileRef = useRef(null);

  // Firestore에서 프로필 조회 (본인 또는 다른 프로)
  const targetUid = viewUid || myUid;
  useEffect(() => {
    if (!targetUid) return;
    getDoc(doc(db, "users", targetUid)).then((snap) => {
      if (snap.exists()) {
        const data = { uid: snap.id, ...snap.data() };
        setMyProfile(data);
        if (data.account) {
          setAccount({ bank: data.account.bank || "", number: data.account.number || "", holder: data.account.holder || "" });
        }
        setSns({ ...EMPTY_SNS, ...(data.snsLinks || {}) });
        setCertificates(Array.isArray(data.certificates) ? data.certificates : []);
        setBizLicense(data.businessLicense && data.businessLicense.url ? data.businessLicense : null);
      }
    }).catch(() => {});
  }, [targetUid]);

  // 누적 오더 완료 건수
  useEffect(() => {
    if (!targetUid) return;
    let alive = true;
    getCompletedOrderCount(targetUid).then((n) => { if (alive) setCompletedCount(n); }).catch(() => {});
    return () => { alive = false; };
  }, [targetUid]);

  // 내가 이 사용자를 거부 등록했는지 확인
  useEffect(() => {
    if (!isViewingOther || !myUid) return;
    let alive = true;
    isBlockedCheck(myUid, viewUid).then((b) => { if (alive) setIBlocked(b); }).catch(() => {});
    return () => { alive = false; };
  }, [isViewingOther, myUid, viewUid]);

  // 개인 거부 등록 — 즉시 내 거부목록 반영, 언제든 해제 가능
  const handleBlockToggle = async () => {
    if (!myUid) return;
    if (iBlocked) {
      if (!window.confirm("거부 등록을 해제하시겠습니까?")) return;
      try {
        await unblockUser(myUid, viewUid);
        setIBlocked(false);
        alert("거부 등록이 해제되었습니다");
      } catch (e) { alert(e.message || "해제 실패"); }
      return;
    }
    if (!window.confirm("이 사용자를 거부 등록하시겠습니까?\n\n거부 등록하면 이 사용자와 오더 공유 및 수락이 거부됩니다.\n나의 거부 목록에서 언제든 해제할 수 있습니다.")) return;
    try {
      await blockUser(myUid, viewUid, "프로필에서 직접 등록");
      setIBlocked(true);
      alert("거부 등록되었습니다.\n마이페이지 > 차단 관리 > 거부 목록에서 관리할 수 있습니다.");
    } catch (e) { alert(e.message || "거부 등록 실패"); }
  };

  // 증빙 캡처 첨부 — 긴 변 1000px 이하로 압축한 dataURL 저장
  const handleReportImgAdd = (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    files.slice(0, 3 - reportImgs.length).forEach(async (inputFile) => {
      let file;
      try { file = await toDecodableImage(inputFile); } catch { return; } // 앨범 HEIC 사진 → JPEG
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          const scale = Math.min(1, 1000 / Math.max(img.width, img.height));
          const canvas = document.createElement("canvas");
          canvas.width = Math.round(img.width * scale);
          canvas.height = Math.round(img.height * scale);
          canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
          setReportImgs((prev) => prev.length >= 3 ? prev : [...prev, canvas.toDataURL("image/jpeg", 0.75)]);
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  };

  // 블랙리스트 신고 제출 — 신고 대상은 자동으로 내 거부목록에도 등록 (형 지시 7/31)
  const handleReportSubmit = async () => {
    if (!myUid || reportBusy) return;
    if (!reportReason) { alert("신고 사유를 선택해주세요"); return; }
    if (!reportContent.trim()) { alert("구체적인 상황을 입력해주세요"); return; }
    setReportBusy(true);
    try {
      await reportToBlacklist(myUid, viewUid, { reasonType: reportReason, content: reportContent.trim(), imgs: reportImgs });
      try { await blockUser(myUid, viewUid, `블랙리스트 신고 (${reportReason})`); setIBlocked(true); } catch (e) { /* 이미 거부 등록된 경우 무시 */ }
      setReportOpen(false);
      setReportReason(""); setReportContent(""); setReportImgs([]);
      alert("블랙리스트 신고가 접수되었습니다.\n\n업체명·전화번호 일부가 마스킹된 상태로 블랙리스트 게시판에 등록되며, 관리자가 확인하여 중대 사안으로 판단되면 해당 사용자의 오더 작성 및 수락 권한이 차단됩니다.\n\n신고 대상은 나의 거부 목록에도 자동 등록되었습니다.");
    } catch (e) {
      alert(e.message || "신고 접수 실패");
    }
    setReportBusy(false);
  };

  const handleSaveSns = async () => {
    if (!myUid) return;
    setSavingSns(true);
    try {
      const snsLinks = {};
      SNS_META.forEach(({ key }) => { snsLinks[key] = normalizeSnsValue(key, sns[key]); });
      await upsertUserProfile(myUid, { snsLinks });
      setSns({ ...EMPTY_SNS, ...snsLinks });
      setMyProfile((p) => ({ ...(p || {}), snsLinks }));
      alert("포트폴리오·SNS 링크가 저장되었습니다");
    } catch (e) {
      alert("저장 실패: " + (e.message || e));
    } finally {
      setSavingSns(false);
    }
  };

  // 채널 하나만 저장/삭제 (시안 4번) — 나머지 채널 값은 그대로 둔다
  const saveSnsOne = async (key, raw) => {
    if (!myUid) return;
    setSavingSns(true);
    try {
      const snsLinks = { ...EMPTY_SNS, ...(myProfile?.snsLinks || {}), [key]: normalizeSnsValue(key, raw) };
      await upsertUserProfile(myUid, { snsLinks });
      setSns(snsLinks);
      setMyProfile((p) => ({ ...(p || {}), snsLinks }));
      setSnsEditKey(null);
      setSnsDraft("");
    } catch (e) {
      alert("저장 실패: " + (e.message || e));
    } finally {
      setSavingSns(false);
    }
  };

  const freelancerNoBiz = isFreelancerNoBiz(myProfile);
  const [savingFreelancer, setSavingFreelancer] = useState(false);
  const handleFreelancerToggle = async (on) => {
    if (!myUid) return;
    setSavingFreelancer(true);
    try {
      const { upsertUserProfile } = await import("../../service/UserProfileService");
      await upsertUserProfile(myUid, { noBizLicense: on });
      setMyProfile((p) => ({ ...(p || {}), noBizLicense: on }));
    } catch (err) {
      alert("저장 실패: " + (err.message || err));
    } finally {
      setSavingFreelancer(false);
    }
  };

  const handleBizFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !myUid) return;
    setUploadingBiz(true);
    try {
      const saved = await saveBusinessLicense(myUid, file);
      setBizLicense(saved);
      setMyProfile((p) => ({ ...(p || {}), businessLicense: saved }));
      // 비즈프로필 작성 완료 2,000P (1회, 조건 판정은 함수 내부 — 대표 지시 7/29)
      try {
        const { grantProfileCompleteBonus } = await import("../../service/PointService");
        await grantProfileCompleteBonus(myUid, myProfile?.nickname || myProfile?.name || userData?.name || "");
      } catch (err2) { /* 보너스 실패가 업로드를 막지 않게 */ }
      alert("사업자등록증이 등록되었습니다");
    } catch (err) {
      alert("업로드 실패: " + (err.message || err));
    } finally {
      setUploadingBiz(false);
    }
  };

  const handleRemoveBiz = async () => {
    if (!myUid || !window.confirm("사업자등록증을 삭제할까요?")) return;
    try {
      await removeBusinessLicense(myUid);
      setBizLicense(null);
      setMyProfile((p) => ({ ...(p || {}), businessLicense: null }));
    } catch (err) {
      alert("삭제 실패: " + (err.message || err));
    }
  };

  const handleCertPick = () => {
    if (!certTitle.trim()) {
      alert("서류 제목을 먼저 입력해주세요");
      return;
    }
    certFileRef.current?.click();
  };

  const handleCertFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !myUid) return;
    setUploadingCert(true);
    try {
      const next = await addCertificate(myUid, certTitle, file);
      setCertificates(next);
      setMyProfile((p) => ({ ...(p || {}), certificates: next }));
      setCertTitle("");
    } catch (err) {
      alert(err.message || "등록 실패");
    } finally {
      setUploadingCert(false);
    }
  };

  const handleRemoveCert = async (certId) => {
    if (!myUid || !window.confirm("이 증명서를 삭제할까요?")) return;
    try {
      const next = await removeCertificate(myUid, certId);
      setCertificates(next);
      setMyProfile((p) => ({ ...(p || {}), certificates: next }));
    } catch (err) {
      alert("삭제 실패: " + (err.message || err));
    }
  };

  const handleSaveAccount = async () => {
    if (!myUid) return;
    if (!account.bank.trim() || !account.number.trim() || !account.holder.trim()) {
      alert("은행 · 계좌번호 · 예금주를 모두 입력해주세요");
      return;
    }
    setSavingAccount(true);
    try {
      const acc = { bank: account.bank.trim(), number: account.number.trim(), holder: account.holder.trim() };
      await upsertUserProfile(myUid, { account: acc });
      setMyProfile((p) => ({ ...(p || {}), account: acc }));
      alert("정산 계좌가 저장되었습니다");
    } catch (e) {
      alert("저장 실패: " + (e.message || e));
    } finally {
      setSavingAccount(false);
    }
  };

  // 일반고객 → 사업자회원 전환 — 마이페이지에서 비즈프로필로 이동 (형 지시 8/8)
  const handleConvertBusiness = async () => {
    if (!myUid) return;
    const cn = window.prompt("사업자회원으로 전환합니다.\n업체명(상호명)을 입력하세요:", userData?.companyName || "");
    if (cn === null) return;
    const nameVal = cn.trim();
    if (!nameVal) { window.alert("업체명을 입력해주세요."); return; }
    try {
      // 회원 유형 배열에도 사업자를 더한다 (대표 리뷰 11/02 — 복수 선택과 어긋나지 않게)
      const base = getMemberTypes(myProfile || userData).filter((k) => k !== "general");
      const userTypes = ["business", ...base.filter((k) => k !== "business")];
      await upsertUserProfile(myUid, { userType: "business", userTypes, companyName: nameVal, nickname: nameVal, name: nameVal });
      setMyProfile((p) => ({ ...(p || {}), userType: "business", userTypes, companyName: nameVal, nickname: nameVal, name: nameVal }));
      try { await refreshUser?.(); } catch (e) { }
      window.alert("사업자회원으로 전환되었습니다.");
    } catch (e) {
      window.alert("전환에 실패했습니다. 다시 시도해주세요.");
    }
  };

  // 활동 통계 로드
  useEffect(() => {
    if (!targetUid) return;
    (async () => {
      try {
        const ordersSnap = await getDocs(collection(db, COLLECTIONS.ORDERS));
        let quoteSent = 0;
        let hireCount = 0;
        for (const orderDoc of ordersSnap.docs) {
          const orderData = orderDoc.data();
          const quotesSnap = await getDocs(
            query(collection(db, COLLECTIONS.ORDERS, orderDoc.id, "quotes"), where("proUid", "==", targetUid))
          );
          quoteSent += quotesSnap.size;
          // 결제/완료/리뷰 + 레거시(매칭/진행중/작업완료) = 고용된 건
          if (orderData.matchedProUid === targetUid && ["결제", "완료", "리뷰", "매칭", "진행중", "작업완료"].includes(orderData.orderStatus)) {
            hireCount++;
          }
        }
        setActivityStats({ quoteSent, hireCount });
      } catch (e) {}
    })();
  }, [targetUid]);

  // 리뷰 로드
  const [reviews, setReviews] = useState([]);
  const [showReviews, setShowReviews] = useState(false);
  useEffect(() => {
    if (!targetUid) return;
    (async () => {
      try {
        const q = query(collection(db, "homepro_reviews"), where("proUid", "==", targetUid));
        const snap = await getDocs(q);
        setReviews(snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => {
          const ta = a.createdAt?.toDate?.() || new Date(0);
          const tb = b.createdAt?.toDate?.() || new Date(0);
          return tb - ta;
        }));
      } catch { setReviews([]); }
    })();
  }, [targetUid]);

  // 전문가 찾기 탭
  const [selectedCats, setSelectedCats] = useState([]);
  const [pros, setPros] = useState([]);
  const [loadingPros, setLoadingPros] = useState(false);
  const [showCatSheet, setShowCatSheet] = useState(false);
  const [proProfiles, setProProfiles] = useState({}); // uid → { photoURL, profileImage }

  // 등록 전문분야 조회
  useEffect(() => {
    if (!targetUid) return;
    setLoadingMyPros(true);
    const q = query(collection(db, COLLECTIONS.PROS), where("uid", "==", targetUid));
    getDocs(q)
      .then((snap) => setMyPros(snap.docs.map((d) => ({ id: d.id, ...d.data() }))))
      .catch(() => setMyPros([]))
      .finally(() => setLoadingMyPros(false));
  }, [myUid]);

  // 전문가 찾기 — 카테고리 변경 시 조회 + 프로필 이미지 동시 로드
  useEffect(() => {
    if (tab !== "find") return;
    setLoadingPros(true);
    const fetchPros = async () => {
      try {
        let proList;
        if (selectedCats.length === 0) {
          const q = query(collection(db, COLLECTIONS.PROS), where("status", "in", ACTIVE_APPROVAL_STATUSES)); // 공동중개 우선활동 포함 (대표 리뷰 11/02)
          const snap = await getDocs(q);
          proList = snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((p) => p.uid !== myUid);
        } else {
          const results = [];
          for (const catId of selectedCats) {
            const list = await getProsByCategory(catId);
            results.push(...list);
          }
          proList = results.filter((p) => p.uid !== myUid);
        }

        // 프로필 이미지 동시 로드
        const uids = [...new Set(proList.map((p) => p.uid).filter(Boolean))];
        const profileResults = await Promise.all(
          uids.map((u) => getDoc(doc(db, "users", u)).then((s) => s.exists() ? { uid: u, ...s.data() } : null).catch(() => null))
        );
        const map = {};
        profileResults.forEach((r) => { if (r) map[r.uid] = r; });
        setProProfiles(map);
        setPros(proList);
      } catch { setPros([]); }
      finally { setLoadingPros(false); }
    };
    fetchPros();
  }, [tab, selectedCats]);

  const getCatName = (catId) => CATEGORIES.find((c) => c.id === catId)?.shortName || catId;

  const getStatusBadge = (status) => {
    if (status === "approved") return { label: "승인완료", bg: THEME.success, color: "#fff" };
    if (status === "rejected") return { label: "반려", bg: THEME.danger, color: "#fff" };
    return { label: "심사중", bg: "#F59E0B", color: "#fff" };
  };

  const handleStartChat = async (pro) => {
    if (!myUid || myUid === pro.uid) return;
    try {
      // 상대 이름 자리에 소개글(intro) 문장이 들어가던 버그 수정 (전수검사 7/29)
      const roomId = await createChatRoom(
        myUid, userData?.companyName || userData?.name || "", userData?.photoURL || "",
        pro.uid, pro.companyName || pro.nickname || pro.name || getCatName(pro.categoryId) + " 전문가", ""
      );
      navigate(`/chat/${roomId}`);
    } catch (err) {
      console.error("채팅방 생성 실패:", err);
    }
  };

  // 다른 프로 프로필 보기 — 승인된 전문분야만
  const viewPros = isViewingOther ? myPros.filter((p) => ACTIVE_APPROVAL_STATUSES.includes(p.status)) : myPros;

  /* ── 신뢰요소 파생값 (타인 열람 모드 상단 노출) ── */
  const regionText = (() => {
    const r = myProfile?.region;
    if (!r) return "";
    if (typeof r === "string") return r;
    return `${r.sido || ""} ${r.gu || ""}`.trim();
  })();

  const mainCategoryText = [...new Set(
    (isViewingOther ? viewPros : myPros.filter((p) => ACTIVE_APPROVAL_STATUSES.includes(p.status)))
      .map((p) => getCatName(p.categoryId))
      .filter(Boolean)
  )].join(" · ");

  const careerText = (() => {
    const explicit = myProfile?.career || myProfile?.experience;
    if (explicit) return typeof explicit === "number" ? `${explicit}년` : String(explicit);
    const years = viewPros.map((p) => Number(p.detail?.experience)).filter((n) => n > 0);
    return years.length ? `${Math.max(...years)}년` : "";
  })();

  const licenseVerified = hasBusinessLicense(myProfile);
  const activeSns = SNS_META.filter((m) => (myProfile?.snsLinks || {})[m.key]);

  const ProfileContent = (
    <PageWrap>
      {/* 프로필 */}
      {tab === "profile" && (
          <>
            {/* PC: 왼쪽 고정 단(프로필 요약·활동 수치) / 오른쪽 섹션 카드. 폰에서는 두 묶음 모두 display: contents 라 없는 것과 같다 */}
            <SideCol>
            {/* 프로필 요약 + 전문분야 등록하기 (대표 지시 7/30: 한 박스로 통합) */}
            <ProfileCard>
              <ProfileTopRow>
                {(myProfile?.photoURL || myProfile?.profileImage) ? (
                  <ProfileImg src={myProfile.photoURL || myProfile.profileImage} alt="" />
                ) : (
                  <ProfileAvatar>{(myProfile?.name || userData?.name || "?").charAt(0)}</ProfileAvatar>
                )}
                <ProfileInfo>
                  <ProfileNameRow>
                    <ProfileName>{myProfile?.companyName || myProfile?.name || userData?.name || "이름 없음"}</ProfileName>
                  </ProfileNameRow>
                  {/* 등급은 알약 뱃지 대신 이름 밑 글씨로 (시안 4번, 형 9/17) */}
                  {GRADE_SYSTEM_ENABLED && (() => {
                    const g = myProfile?.grade || userData?.grade || "rookie";
                    return <GradeText $color={GRADE_TEXT_COLOR[g] || THEME.text}>{getGradeRule(g).label} 등급</GradeText>;
                  })()}
                  {/* 회원 유형 — "사업자회원 · 프리랜서회원" 글씨 (대표 리뷰 11/02) */}
                  {memberTypesLabel(myProfile || (isViewingOther ? null : userData)) && (
                    <div style={{ fontSize: 14, color: THEME.text, fontWeight: 600, margin: "2px 0 4px", wordBreak: "keep-all" }}>
                      {memberTypesLabel(myProfile || (isViewingOther ? null : userData))}
                    </div>
                  )}
                  {/* 인증 공인중개사 — 공동중개 승인(homepro_pros brokerage approved) 시 상호명 아래 한 줄 (형 지시 9/14) */}
                  {brokerCertified && (
                    <div style={{ fontSize: 14, color: "#15803d", fontWeight: 700, margin: "2px 0 4px" }}>인증 공인중개사</div>
                  )}
                  {/* 보험 가입 표시 — 상호명 바로 아래 한 줄 (대표 8/20 표준 프로필 스펙). 뱃지 스타일 금지, 글씨로만 */}
                  {(myProfile?.insurance?.status === "active" && (myProfile.insurance.type === "yearly" || myProfile.insurance.type === "monthly")) && (
                    <div style={{ fontSize: 14, color: "#15803d", fontWeight: 700, margin: "2px 0 4px", wordBreak: "keep-all" }}>홈프로 도급배상책임보험 가입 업체 ({myProfile.insurance.type === "monthly" ? "월 구독형" : "1년형"})</div>
                  )}
                  <ProfileBio>
                    {myProfile?.intro || (isViewingOther ? "" : "한줄 소개를 작성해보세요")}
                  </ProfileBio>
                  {regionText && (
                    <ProfileRegion>
                      <IoLocationOutline size={14} />
                      {regionText}
                    </ProfileRegion>
                  )}
                </ProfileInfo>
              </ProfileTopRow>

              {/* 타인 열람 — 신뢰요소 (인증·지역·주요 카테고리·경력·누적 완료) */}
              {isViewingOther && (
                <TrustSection>
                  <TrustCertLine $verified={bizStatusLabel(myProfile).ok}>
                    {bizStatusLabel(myProfile).text}
                  </TrustCertLine>
                  {regionText && (
                    <TrustRow><TrustKey>활동 지역</TrustKey><TrustVal>{regionText}</TrustVal></TrustRow>
                  )}
                  {mainCategoryText && (
                    <TrustRow><TrustKey>주요 분야</TrustKey><TrustVal>{mainCategoryText}</TrustVal></TrustRow>
                  )}
                  {careerText && (
                    <TrustRow><TrustKey>경력</TrustKey><TrustVal>{careerText}</TrustVal></TrustRow>
                  )}
                  <TrustRow>
                    <TrustKey>완료 실적</TrustKey>
                    <TrustVal>
                      {completedCount === null
                        ? "집계 중..."
                        : <TrustStrong>홈프로 누적 오더 완료 {completedCount}건</TrustStrong>}
                    </TrustVal>
                  </TrustRow>
                </TrustSection>
              )}

              {/* 본인 — 전문분야 등록 진입. 작은 글씨 링크라 눈에 안 띈다는 지적으로 전폭 버튼 줄로 (대표 리뷰 11/02)
                  등록한 분야가 하나도 없으면 주 버튼(포인트색 면 + 흰 글씨) */}
              {!isViewingOther && (() => {
                const firstTime = !loadingMyPros && myPros.length === 0;
                const fg = firstTime ? "#fff" : THEME.primary;
                return (
                  <ProfileActionRow type="button" $primary={firstTime} onClick={() => navigate("/pro/register-category")}>
                    <ProfileActionLabel style={{ color: fg }}>
                      <IoAddCircleOutline size={22} color={fg} />
                      전문분야 등록하기
                    </ProfileActionLabel>
                    <IoChevronForward size={20} color={fg} />
                  </ProfileActionRow>
                );
              })()}
            </ProfileCard>

            {/* 등급 + 활동 통계 (4열) */}
            <ActivityCard>
              <GradeProgressBar totalEarnedPoints={myProfile?.totalEarnedPoints || 0} />
              <ActivityStatRow>
                <ActivityStat>
                  <ActivityNum>{(myProfile?.totalEarnedPoints || 0).toLocaleString()}</ActivityNum>
                  <ActivityLabel>누적 포인트</ActivityLabel>
                </ActivityStat>
                <ActivityDivider />
                <ActivityStat>
                  <ActivityNum>{activityStats.quoteSent}</ActivityNum>
                  <ActivityLabel>견적 보낸 수</ActivityLabel>
                </ActivityStat>
                <ActivityDivider />
                <ActivityStat>
                  <ActivityNum>{activityStats.hireCount}</ActivityNum>
                  <ActivityLabel>고용</ActivityLabel>
                </ActivityStat>
                <ActivityDivider />
                <ActivityStat onClick={() => reviews.length > 0 && setShowReviews(!showReviews)} style={{ cursor: reviews.length > 0 ? "pointer" : "default" }}>
                  <ActivityNum>{reviews.length}</ActivityNum>
                  <ActivityLabel>리뷰 {reviews.length > 0 && (showReviews ? "▲" : "▼")}</ActivityLabel>
                </ActivityStat>
              </ActivityStatRow>
            </ActivityCard>
            </SideCol>

            <MainCol>

            {/* 사업자회원 전환 — 마이페이지에서 이동 (형 지시 8/8, 일반고객 본인만) */}
            {!isViewingOther && (myProfile?.userType || userData?.userType) !== "business" && (
              <AccountCard onClick={handleConvertBusiness} style={{ cursor: "pointer" }}>
                <AccountHeadRow>
                  <div>
                    <AccountTitle>사업자회원 전환</AccountTitle>
                    <AccountSub style={{ marginBottom: 0 }}>업체명을 등록하고 사업자(홈프로) 회원으로 전환합니다</AccountSub>
                  </div>
                  <IoChevronForward size={20} color={THEME.muted} />
                </AccountHeadRow>
              </AccountCard>
            )}

            {/* 포트폴리오·SNS — 본인: 등록한 채널만 보이고 [채널 추가]로 하나씩 (시안 4번, 형 9/17) */}
            {!isViewingOther && (() => {
              const saved = myProfile?.snsLinks || {};
              const registered = SNS_META.filter((m) => saved[m.key]);
              const unregistered = SNS_META.filter((m) => !saved[m.key]);
              const editor = (meta) => (
                <SnsEditBox key={"edit-" + meta.key}>
                  <SnsRowHead><meta.Icon size={18} color={meta.color} /><SnsRowLabel>{meta.label}</SnsRowLabel></SnsRowHead>
                  <AccountInput
                    autoFocus
                    value={snsDraft}
                    onChange={(e) => setSnsDraft(e.target.value)}
                    placeholder={meta.placeholder}
                    autoCapitalize="off"
                    autoCorrect="off"
                    spellCheck={false}
                  />
                  <SnsEditBtns>
                    <SnsGhostBtn type="button" onClick={() => { setSnsEditKey(null); setSnsDraft(""); }}>취소</SnsGhostBtn>
                    {saved[meta.key] && (
                      <SnsGhostBtn type="button" disabled={savingSns} onClick={() => saveSnsOne(meta.key, "")}>삭제</SnsGhostBtn>
                    )}
                    <SnsSaveBtn type="button" disabled={savingSns || !snsDraft.trim()} onClick={() => saveSnsOne(meta.key, snsDraft)}>
                      {savingSns ? "저장 중..." : "저장"}
                    </SnsSaveBtn>
                  </SnsEditBtns>
                </SnsEditBox>
              );
              return (
                <AccountCard>
                  <AccountTitle>포트폴리오 · SNS</AccountTitle>
                  <AccountSub>등록한 채널은 내 프로필을 보는 홈프로에게 노출됩니다</AccountSub>
                  {registered.map((m) => (
                    snsEditKey === m.key ? editor(m) : (
                      <SnsRow key={m.key}>
                        <m.Icon size={18} color={m.color} />
                        <SnsRowText>
                          <SnsRowLabel>{m.label}</SnsRowLabel>
                          <SnsRowUrl>{saved[m.key].replace(/^https?:\/\//, "")}</SnsRowUrl>
                        </SnsRowText>
                        <SnsEditLink type="button" onClick={() => { setSnsEditKey(m.key); setSnsDraft(saved[m.key].replace(/^https?:\/\//, "")); setSnsPicking(false); }}>수정</SnsEditLink>
                      </SnsRow>
                    )
                  ))}
                  {snsEditKey && !saved[snsEditKey] && editor(SNS_META.find((m) => m.key === snsEditKey))}
                  {!snsEditKey && snsPicking && (
                    <SnsPickGrid>
                      {unregistered.map((m) => (
                        <SnsPickBtn key={m.key} type="button" onClick={() => { setSnsEditKey(m.key); setSnsDraft(""); setSnsPicking(false); }}>
                          <m.Icon size={18} color={m.color} />{m.label}
                        </SnsPickBtn>
                      ))}
                    </SnsPickGrid>
                  )}
                  {!snsEditKey && unregistered.length > 0 && (
                    <SnsAddBtn type="button" onClick={() => setSnsPicking((v) => !v)}>
                      {snsPicking ? "닫기" : <><IoAddOutline size={19} />채널 추가</>}
                    </SnsAddBtn>
                  )}
                  {snsEditKey && <SnsHint>주소 형식이 아니어도 저장 시 자동으로 정리됩니다</SnsHint>}
                </AccountCard>
              );
            })()}

            {/* 포트폴리오·SNS — 타인: 채널 버튼 (각 채널 고유 컬러) */}
            {isViewingOther && activeSns.length > 0 && (
              <AccountCard>
                <AccountTitle>포트폴리오 · SNS</AccountTitle>
                <AccountSub>버튼을 누르면 앱 안에서 바로 열립니다</AccountSub>
                <SnsBtnRow>
                  {activeSns.map(({ key, label, color, Icon }) => (
                    <SnsBtn
                      key={key}
                      $color={color}
                      onClick={() => setWebView({ url: myProfile.snsLinks[key], label })}
                    >
                      <Icon size={20} />
                      <span>{label}</span>
                    </SnsBtn>
                  ))}
                </SnsBtnRow>
              </AccountCard>
            )}

            {/* 증명서 관리 — 본인 (대표 지시 7/30) */}
            {!isViewingOther && (
              <AccountCard>
                <AccountTitle>증명서 관리</AccountTitle>
                <AccountSub>등록한 증명서는 프로필 신뢰도에 반영됩니다</AccountSub>

                <CertGrid>
                <CertBlock>
                  <CertBlockHead>
                    <CertBlockTitle>사업자등록증</CertBlockTitle>
                    {!freelancerNoBiz && <CertRequired>필수</CertRequired>}
                  </CertBlockHead>
                  <CertStateLine $verified={!!bizLicense || freelancerNoBiz}>
                    {bizLicense
                      ? `등록됨${formatUploadedAt(bizLicense.uploadedAt) ? ` · ${formatUploadedAt(bizLicense.uploadedAt)}` : ""}`
                      : freelancerNoBiz
                        ? "개인 프리랜서 (사업자등록 없음)로 표시됩니다"
                        : "아직 등록되지 않았습니다"}
                  </CertStateLine>
                  {/* 사업자등록이 없는 개인 프리랜서 고르기 (대표 10/14) — 등록증을 올리면 자동으로 인증 표시가 우선 */}
                  {!bizLicense && (
                    <FreelancerCheck>
                      <input
                        type="checkbox"
                        checked={freelancerNoBiz}
                        disabled={savingFreelancer}
                        onChange={(e) => handleFreelancerToggle(e.target.checked)}
                      />
                      <span>사업자등록이 없는 개인 프리랜서입니다</span>
                    </FreelancerCheck>
                  )}
                  <CertActionRow>
                    <CertActionBtn
                      onClick={() => bizFileRef.current?.click()}
                      disabled={uploadingBiz}
                    >
                      {uploadingBiz ? "업로드 중..." : bizLicense ? "교체" : "업로드"}
                    </CertActionBtn>
                    {bizLicense && (
                      <>
                        <CertActionBtn onClick={() => setImageView({ url: bizLicense.url, title: "사업자등록증" })}>
                          보기
                        </CertActionBtn>
                        <CertActionBtn $danger onClick={handleRemoveBiz}>삭제</CertActionBtn>
                      </>
                    )}
                  </CertActionRow>
                  <HiddenFile ref={bizFileRef} type="file" accept="image/*" onChange={handleBizFile} />
                </CertBlock>

                <CertBlock>
                  <CertBlockHead>
                    <CertBlockTitle>추가 증명서</CertBlockTitle>
                    <CertCountText>{certificates.length} / {MAX_CERTIFICATES}</CertCountText>
                  </CertBlockHead>
                  {certificates.length > 0 && (
                    <CertList>
                      {certificates.map((c) => (
                        <CertItem key={c.id}>
                          <CertItemMain onClick={() => setImageView({ url: c.url, title: c.title })}>
                            <IoDocumentTextOutline size={17} color={THEME.textSecondary} />
                            <CertItemText>
                              <CertItemTitle>{c.title}</CertItemTitle>
                              {formatUploadedAt(c.uploadedAt) && (
                                <CertItemDate>{formatUploadedAt(c.uploadedAt)} 등록</CertItemDate>
                              )}
                            </CertItemText>
                          </CertItemMain>
                          <CertDeleteBtn onClick={() => handleRemoveCert(c.id)} aria-label="삭제">
                            <IoTrashOutline size={17} />
                          </CertDeleteBtn>
                        </CertItem>
                      ))}
                    </CertList>
                  )}
                  {certificates.length >= MAX_CERTIFICATES ? (
                    <CertLimitText>추가 증명서는 최대 {MAX_CERTIFICATES}건까지 등록할 수 있습니다. 기존 서류를 삭제하고 등록해주세요.</CertLimitText>
                  ) : (
                    <>
                      <SnsField>
                        <SnsLabel>서류 제목</SnsLabel>
                        <AccountInput
                          value={certTitle}
                          onChange={(e) => setCertTitle(e.target.value)}
                          placeholder="예: 건설업 면허증, 전기기능사 자격증"
                        />
                      </SnsField>
                      <CertActionRow>
                        <CertActionBtn onClick={handleCertPick} disabled={uploadingCert}>
                          {uploadingCert ? "업로드 중..." : "파일 선택하고 추가"}
                        </CertActionBtn>
                      </CertActionRow>
                    </>
                  )}
                  <HiddenFile ref={certFileRef} type="file" accept="image/*" onChange={handleCertFile} />
                </CertBlock>
                </CertGrid>
              </AccountCard>
            )}

            {/* 정산계좌 등록 — 하위 배치·접힘 기본, 클릭 시 입력폼 (형 지시 8/8, 본인만) */}
            {!isViewingOther && (
              <AccountCard>
                <AccountHeadRow onClick={() => setAccountOpen((v) => !v)} style={{ cursor: "pointer" }}>
                  <div>
                    <AccountTitle>정산계좌 등록</AccountTitle>
                    <AccountSub style={{ marginBottom: 0 }}>
                      {myProfile?.account?.number
                        ? `${myProfile.account.bank} ${myProfile.account.number} · ${myProfile.account.holder}`
                        : "소개수수료·정산금을 입금받을 계좌를 등록하세요"}
                    </AccountSub>
                  </div>
                  {accountOpen
                    ? <IoChevronDown size={20} color={THEME.muted} />
                    : <IoChevronForward size={20} color={THEME.muted} />}
                </AccountHeadRow>
                {accountOpen && (
                  <>
                    <AccountFormGrid>
                    <AccountField>
                      <AccountLabel>은행</AccountLabel>
                      <AccountInput value={account.bank} onChange={(e) => setAccount((a) => ({ ...a, bank: e.target.value }))} placeholder="예: 국민은행" />
                    </AccountField>
                    <AccountField>
                      <AccountLabel>계좌번호</AccountLabel>
                      <AccountInput value={account.number} inputMode="numeric" onChange={(e) => setAccount((a) => ({ ...a, number: e.target.value.replace(/[^0-9-]/g, "") }))} placeholder="'-' 포함 또는 숫자만" />
                    </AccountField>
                    <AccountField>
                      <AccountLabel>예금주</AccountLabel>
                      <AccountInput value={account.holder} onChange={(e) => setAccount((a) => ({ ...a, holder: e.target.value }))} placeholder="예금주명" />
                    </AccountField>
                    </AccountFormGrid>
                    <AccountSaveBtn onClick={handleSaveAccount} disabled={savingAccount}>
                      {savingAccount ? "저장 중..." : "계좌 저장"}
                    </AccountSaveBtn>
                  </>
                )}
              </AccountCard>
            )}

            {/* 세금계산서 정보 — PG 결제·정산 수수료의 전자세금계산서를 받을 사업자 정보 · 이메일 (대표 리뷰 11/30, 본인만) */}
            {!isViewingOther && (
              <AccountCard>
                <AccountHeadRow onClick={() => setTaxOpen((v) => !v)} style={{ cursor: "pointer" }}>
                  <div>
                    <AccountTitle>세금계산서 정보</AccountTitle>
                    <AccountSub style={{ marginBottom: 0 }}>
                      {myProfile?.taxInvoice?.email
                        ? `수신 이메일 ${myProfile.taxInvoice.email}`
                        : "결제·정산 수수료 전자세금계산서를 받을 이메일과 사업자 정보를 등록하세요"}
                    </AccountSub>
                  </div>
                  {taxOpen
                    ? <IoChevronDown size={20} color={THEME.muted} />
                    : <IoChevronForward size={20} color={THEME.muted} />}
                </AccountHeadRow>
                {taxOpen && (
                  <div style={{ marginTop: 14 }}>
                    <TaxInvoiceForm
                      uid={myUid}
                      profile={myProfile || userData}
                      onSaved={(taxInvoice) => {
                        setMyProfile((p) => ({ ...(p || {}), taxInvoice }));
                        refreshUser && refreshUser();
                        setTaxOpen(false);
                        alert("세금계산서 정보가 저장되었습니다");
                      }}
                    />
                  </div>
                )}
              </AccountCard>
            )}

            {/* 증명서 열람 — 타인 (사업자등록증은 인증 표기만, 추가 증명서는 열람 허용) */}
            {isViewingOther && (
              <AccountCard>
                <AccountTitle>증명서 {certificates.length}건</AccountTitle>
                <AccountSub>
                  사업자등록증은 개인정보 보호를 위해 인증 여부만 표시됩니다
                </AccountSub>
                <CertStateLine $verified={bizStatusLabel(myProfile).ok}>
                  {bizStatusLabel(myProfile).text}
                </CertStateLine>
                {certificates.length > 0 ? (
                  <CertList>
                    {certificates.map((c) => (
                      <CertItem key={c.id}>
                        <CertItemMain onClick={() => setImageView({ url: c.url, title: c.title })}>
                          <IoDocumentTextOutline size={17} color={THEME.textSecondary} />
                          <CertItemText>
                            <CertItemTitle>{c.title}</CertItemTitle>
                            {formatUploadedAt(c.uploadedAt) && (
                              <CertItemDate>{formatUploadedAt(c.uploadedAt)} 등록</CertItemDate>
                            )}
                          </CertItemText>
                        </CertItemMain>
                        <IoChevronForward size={17} color={THEME.muted} />
                      </CertItem>
                    ))}
                  </CertList>
                ) : (
                  <CertLimitText>등록된 추가 증명서가 없습니다</CertLimitText>
                )}
              </AccountCard>
            )}

            {/* 리뷰 목록 */}
            {showReviews && reviews.length > 0 && (
              <ReviewSummaryCard>
                <ReviewCardHeader>
                  <ReviewCardTitle>리뷰 {reviews.length}건</ReviewCardTitle>
                  <ReviewAvgScore>
                    <IoStar size={14} color="#F59E0B" />
                    {(reviews.reduce((sum, r) => sum + (r.rating || 0), 0) / reviews.length).toFixed(1)}
                  </ReviewAvgScore>
                </ReviewCardHeader>
                <ReviewListWrap>
                  {reviews.map((r) => (
                    <ReviewItem key={r.id}>
                      <ReviewItemTop>
                        <ReviewWriter>{r.writerName || "익명"}</ReviewWriter>
                        <ReviewStars>
                          {[1, 2, 3, 4, 5].map((s) => (
                            <IoStar key={s} size={14} color={s <= (r.rating || 0) ? "#F59E0B" : "#E5E7EB"} />
                          ))}
                        </ReviewStars>
                        <ReviewDate>
                          {r.createdAt?.toDate ? r.createdAt.toDate().toLocaleDateString("ko-KR") : ""}
                        </ReviewDate>
                      </ReviewItemTop>
                      {r.text && <ReviewText>{r.text}</ReviewText>}
                    </ReviewItem>
                  ))}
                </ReviewListWrap>
              </ReviewSummaryCard>
            )}

            {/* 등록한 전문분야 */}
            {loadingMyPros ? (
              <EmptyWrap><EmptyDesc>로딩 중...</EmptyDesc></EmptyWrap>
            ) : viewPros.length === 0 ? (
              <EmptyWrap>
                {isViewingOther ? (
                  <EmptyDesc>등록된 전문분야가 없습니다</EmptyDesc>
                ) : (
                  <>
                    {/* 진입 버튼은 상단 프로필 박스로 통합 (대표 지시 7/30) — 안내 문구만 유지 */}
                    <EmptyTitle>아직 등록한 전문분야가 없어요</EmptyTitle>
                    <EmptyDesc>위 프로필의 전문분야 등록하기에서<br />분야를 등록하고 고객의 요청을 받아보세요</EmptyDesc>
                  </>
                )}
              </EmptyWrap>
            ) : (
              <>
                <PcSectionTitle>등록한 전문분야 {viewPros.length}</PcSectionTitle>
                <ProGrid>
                {viewPros.map((pro) => {
                  const badge = getStatusBadge(pro.status);
                  const region = proRegionText(pro);
                  return (
                    <ProCard key={pro.id} onClick={() => navigate(`/pro/category-detail/${pro.categoryId}`, isViewingOther ? { state: { viewUid: viewUid } } : undefined)}>
                      <ProCardHeader>
                        <ProCatName>{getCatName(pro.categoryId)}</ProCatName>
                        <StatusBadge $bg={badge.bg} $color={badge.color}>{badge.label}</StatusBadge>
                      </ProCardHeader>
                      {pro.detail?.subcategories?.length > 0 && (
                        <SubcatRow>
                          {pro.detail.subcategories.map((s) => (
                            <SubcatChip key={s}>{s}</SubcatChip>
                          ))}
                        </SubcatRow>
                      )}
                      {(() => {
                        const raw = pro.detail?.certifications || pro.detail?.certs || pro.certs;
                        const certs = Array.isArray(raw) ? raw : [];
                        const names = certs.map((c) => typeof c === "string" ? c : c?.certName).filter(Boolean);
                        return names.length > 0 ? (
                          <ProCardCerts>{names.join(", ")}</ProCardCerts>
                        ) : null;
                      })()}
                      {region && (
                        <ProCardRegion>
                          <IoLocationOutline size={13} /> {region}
                        </ProCardRegion>
                      )}
                    </ProCard>
                  );
                })}
                </ProGrid>
                {/* 하단 추가 버튼 제거 — 상단 프로필 박스의 전문분야 등록하기로 통합 (대표 지시 7/30) */}
              </>
            )}
            </MainCol>
          </>
        )}

        {/* 전문가 찾기 탭 제거됨 — 오더를 통해서만 연결 */}
        {false && (
          <>
            <FilterRow>
              {selectedCats.length > 0 && selectedCats.map((catId) => (
                <SelectedChip key={catId} onClick={() => setSelectedCats((prev) => prev.filter((c) => c !== catId))}>
                  {getCatName(catId)} <IoCloseOutline size={14} />
                </SelectedChip>
              ))}
              <FilterBtn $active={selectedCats.length > 0} onClick={() => setShowCatSheet(true)}>
                카테고리{selectedCats.length > 0 ? ` (${selectedCats.length})` : ""}
                <IoChevronDown size={14} />
              </FilterBtn>
            </FilterRow>

            {/* 카테고리 바텀시트 */}
            {showCatSheet && (
              <SheetOverlay onClick={() => setShowCatSheet(false)}>
                <SheetContent onClick={(e) => e.stopPropagation()}>
                  <SheetHandle />
                  <SheetHeader>
                    <SheetTitle>카테고리 선택</SheetTitle>
                    <SheetCloseBtn onClick={() => setShowCatSheet(false)}>
                      <IoCloseOutline size={24} color={THEME.text} />
                    </SheetCloseBtn>
                  </SheetHeader>
                  {/* 예약접수·AI견적과 동일한 평면 목록·순서 (대표 지시 7/28) */}
                  <SheetList>
                    {CATEGORIES.map((cat) => {
                      const checked = selectedCats.includes(cat.id);
                      return (
                        <SheetItem
                          key={cat.id}
                          onClick={() => setSelectedCats((prev) =>
                            checked ? prev.filter((c) => c !== cat.id) : [...prev, cat.id]
                          )}
                        >
                          <SheetItemLeft>
                            <SheetCatIcon>{(() => { const Icon = CATEGORY_ICONS[cat.id]; return Icon ? <Icon /> : null; })()}</SheetCatIcon>
                            <SheetItemName>{cat.name}</SheetItemName>
                          </SheetItemLeft>
                          {checked && <IoCheckmarkCircle size={22} color={THEME.primary} />}
                        </SheetItem>
                      );
                    })}
                  </SheetList>
                  <SheetActions>
                    <SheetResetBtn onClick={() => setSelectedCats([])}>초기화</SheetResetBtn>
                    <SheetConfirmBtn onClick={() => setShowCatSheet(false)}>확인</SheetConfirmBtn>
                  </SheetActions>
                </SheetContent>
              </SheetOverlay>
            )}

            {/* 프로 리스트 */}
            {loadingPros ? (
              <EmptyWrap><EmptyDesc>로딩 중...</EmptyDesc></EmptyWrap>
            ) : pros.length === 0 ? (
              <EmptyWrap>
                <EmptyTitle>등록된 전문가가 없어요</EmptyTitle>
                <EmptyDesc>다른 카테고리를 선택해보세요</EmptyDesc>
              </EmptyWrap>
            ) : (
              pros.map((pro) => {
                const region = proRegionText(pro);
                const profile = proProfiles[pro.uid];
                const avatarUrl = profile?.photoURL || profile?.profileImage;
                return (
                  <FindProCard key={pro.id} onClick={() => navigate(`/service/${pro.categoryId}/${pro.id}`, { state: { service: { id: pro.id, uid: pro.uid, proName: pro.detail?.intro || getCatName(pro.categoryId) + " 전문가", title: pro.detail?.intro || "", description: `경력 ${pro.detail?.experience || "?"}년`, location: proRegionText(pro), career: `${pro.detail?.experience || "?"}년`, rating: 0, reviews: 0, price: "", tags: pro.detail?.subcategories?.slice(0, 3) || [], photoCount: 0 }, category: CATEGORIES.find(c => c.id === pro.categoryId) } })}>
                    <FindProTop>
                      <FindProAvatar>
                        {avatarUrl ? (
                          <FindProAvatarImg src={avatarUrl} alt="" />
                        ) : (
                          <IoPersonCircleOutline size={48} color={THEME.muted} />
                        )}
                      </FindProAvatar>
                      <FindProInfo>
                        <FindProName>{pro.detail?.intro || getCatName(pro.categoryId) + " 전문가"}</FindProName>
                        <FindProMeta>
                          {pro.detail?.experience && `경력 ${pro.detail.experience}년`}
                          {region && ` · ${region}`}
                        </FindProMeta>
                        {pro.detail?.subcategories?.length > 0 && (
                          <FindProTags>
                            {pro.detail.subcategories.slice(0, 3).map((s) => (
                              <FindProTag key={s}>{s}</FindProTag>
                            ))}
                          </FindProTags>
                        )}
                      </FindProInfo>
                    </FindProTop>
                  </FindProCard>
                );
              })
            )}
          </>
        )}

        {isViewingOther && (
          <BlacklistBtnWrap>
            <BlockBtn onClick={handleBlockToggle}>
              <IoBanOutline size={16} /> {iBlocked ? "거부 등록 해제" : "거부 등록하기"}
            </BlockBtn>
            <BlockDesc>
              나에게만 적용되는 개인 거부등록 — 이 사용자와 오더 공유 및 수락을 거부합니다. 언제든 해제할 수 있습니다.
            </BlockDesc>
            <BlacklistBtn onClick={() => setReportOpen(true)}>
              <IoShieldOutline size={16} /> 블랙리스트 신고
            </BlacklistBtn>
            <BlockDesc>
              플랫폼 블랙리스트 등록 요청 — 일부 마스킹된 정보와 신고 사유가 모든 사용자에게 공개되며, 관리자 확인 후 중대 사안은 오더 작성·수락 권한이 차단됩니다.
            </BlockDesc>
            <BoardLinkBtn onClick={() => navigate("/blacklist-board")}>
              블랙리스트 게시판 보기 <IoChevronForward size={14} />
            </BoardLinkBtn>
          </BlacklistBtnWrap>
        )}

        {/* 블랙리스트 신고 모달 */}
        {reportOpen && (
          <ReportOverlay onClick={() => !reportBusy && setReportOpen(false)}>
            <ReportSheet onClick={(e) => e.stopPropagation()}>
              <ReportTitle>블랙리스트 신고</ReportTitle>
              <ReportLabel>사유 선택</ReportLabel>
              <ReasonRow>
                {BLACKLIST_REASONS.map((r) => (
                  <ReasonChip key={r} $active={reportReason === r} onClick={() => setReportReason(r)}>
                    {r}
                  </ReasonChip>
                ))}
              </ReasonRow>
              <ReportLabel>내용 입력</ReportLabel>
              <ReportTextarea
                value={reportContent}
                onChange={(e) => setReportContent(e.target.value)}
                placeholder="구체적인 상황을 기술해주세요 (증빙 캡처 첨부 가능)"
              />
              <ReportLabel>증빙 캡처 첨부 (최대 3장)</ReportLabel>
              <ReportImgRow>
                {reportImgs.map((src, i) => (
                  <ReportImgThumb key={i} onClick={() => setReportImgs((prev) => prev.filter((_, j) => j !== i))}>
                    <img src={src} alt={`증빙 ${i + 1}`} />
                    <ReportImgDel><IoCloseOutline size={14} /></ReportImgDel>
                  </ReportImgThumb>
                ))}
                {reportImgs.length < 3 && (
                  <ReportImgAdd onClick={() => reportFileRef.current?.click()}>
                    <IoImageOutline size={22} color={THEME.muted} />
                  </ReportImgAdd>
                )}
              </ReportImgRow>
              <input ref={reportFileRef} type="file" accept="image/*" multiple style={{ display: "none" }} onChange={handleReportImgAdd} />
              <ReportNote>
                신고가 접수되면 업체명·전화번호 일부 마스킹 상태로 블랙리스트 게시판에 즉시 등록되고, 관리자가 확인하여 중대 사안으로 판단되면 오더 작성 및 수락 권한이 차단됩니다. 신고 대상은 나의 거부 목록에도 자동 등록됩니다.
              </ReportNote>
              <ReportBtnRow>
                <ReportCancelBtn disabled={reportBusy} onClick={() => setReportOpen(false)}>취소</ReportCancelBtn>
                <ReportSubmitBtn disabled={reportBusy} onClick={handleReportSubmit}>
                  {reportBusy ? "접수 중..." : "신고 제출"}
                </ReportSubmitBtn>
              </ReportBtnRow>
            </ReportSheet>
          </ReportOverlay>
        )}

        {/* 인앱 브라우저 — SNS·포트폴리오 링크 열기 */}
        {webView && (
          <WebOverlay>
            <WebBar>
              <WebBarBtn onClick={() => setWebView(null)} aria-label="뒤로가기">
                <IoArrowBack size={22} color={THEME.text} />
              </WebBarBtn>
              <WebBarTitle>{webView.label}</WebBarTitle>
              <WebBarOpen onClick={() => window.open(webView.url, "_blank")}>
                <IoOpenOutline size={16} /> 외부로 열기
              </WebBarOpen>
            </WebBar>
            <WebFrame src={webView.url} title={webView.label} />
            <WebNote>화면이 보이지 않으면 외부로 열기를 눌러주세요</WebNote>
          </WebOverlay>
        )}

        {/* 증명서 이미지 열람 */}
        {imageView && (
          <ImageOverlay onClick={() => setImageView(null)}>
            <ImageBar onClick={(e) => e.stopPropagation()}>
              <ImageBarTitle>{imageView.title}</ImageBarTitle>
              <WebBarBtn onClick={() => setImageView(null)} aria-label="닫기">
                <IoCloseOutline size={24} color="#fff" />
              </WebBarBtn>
            </ImageBar>
            <ImageBody onClick={(e) => e.stopPropagation()}>
              <CertImage src={imageView.url} alt={imageView.title} />
            </ImageBody>
          </ImageOverlay>
        )}

        <BottomSpacer />
      </PageWrap>
  );

  if (isViewingOther) {
    return (
      <SimpleBackLayout NAME="전문가 프로필" onBack={() => navigate(-1)}>
        {ProfileContent}
      </SimpleBackLayout>
    );
  }

  return (
    <SimpleBackLayout NAME="비즈프로필" hideFooter>
      {ProfileContent}
    </SimpleBackLayout>
  );
};

export default BizProfilePage;

/* ─── Styled ─── */

const PageWrap = styled.div`
  background: ${THEME.background};
  min-height: 100%;
  padding-bottom: 20px;
  ${pcOnly`max-width: 1180px; margin: 0 auto; box-sizing: border-box; padding: 28px 32px 60px; display: grid; grid-template-columns: 340px minmax(0, 1fr); gap: 24px; align-items: start; word-break: keep-all; @media (max-width: 1040px) { grid-template-columns: minmax(0, 1fr); padding: 24px 24px 60px; }`}
`;

const TabRow = styled.div`
  display: flex;
  background: ${THEME.surface};
  border-bottom: 1px solid ${THEME.border};
  position: sticky;
  top: 0;
  z-index: 5;
`;

const TabBtn = styled.button`
  flex: 1;
  padding: 14px 0;
  font-size: 17px;
  font-weight: ${({ $active }) => ($active ? 600 : 400)};
  color: ${({ $active }) => ($active ? THEME.text : THEME.muted)};
  background: transparent;
  border: none;
  border-bottom: 2px solid ${({ $active }) => ($active ? THEME.primary : "transparent")};
  cursor: pointer;
  font-family: inherit;
  transition: all 0.15s;
`;

/* ── 내 프로필 ── */

const ProfileCard = styled.div`
  padding: 24px 20px 8px;
  margin: 12px 12px 0;
  background: ${THEME.surface};
  border-radius: 16px;
  box-shadow: ${THEME.cardShadow};
  ${pcOnly`margin: 0; border-radius: 0; box-shadow: none; border: 1px solid ${PC.line}; padding: 24px 24px 8px;`}
`;

const ProfileTopRow = styled.div`
  display: flex;
  gap: 16px;
  padding-bottom: 16px;
`;

/* 전문분야 등록 진입 — 프로필 박스 안 전폭 버튼 줄 (대표 리뷰 11/02)
   평소: 흰 면 + 1px 테두리 + 포인트색 굵은 글씨 / 등록 분야 0개: 포인트색 면 + 흰 글씨 */
const ProfileActionRow = styled.button`
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  height: 52px;
  margin-top: 4px;
  padding: 0 16px;
  box-sizing: border-box;
  background: ${({ $primary }) => ($primary ? THEME.primary : "#fff")};
  border: 1px solid ${({ $primary }) => ($primary ? THEME.primary : "#D9DDE3")};
  border-radius: 4px;
  font-family: inherit;
  cursor: pointer;
  &:active { opacity: 0.8; }
`;

const ProfileActionLabel = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 16px;
  font-weight: 700;
  color: ${THEME.primary};
`;

/* ── 타인 열람 신뢰요소 ── */

const TrustSection = styled.div`
  border-top: 1px solid ${THEME.border};
  padding: 14px 0 8px;
`;

const TrustCertLine = styled.div`
  font-size: 15px;
  font-weight: ${({ $verified }) => ($verified ? 700 : 400)};
  color: ${({ $verified }) => ($verified ? THEME.primaryDark : THEME.muted)};
  margin-bottom: 10px;
`;

const TrustRow = styled.div`
  display: flex;
  gap: 10px;
  padding: 5px 0;
`;

const TrustKey = styled.div`
  flex: 0 0 74px;
  font-size: 15px;
  font-weight: 600;
  color: ${THEME.textSecondary};
`;

const TrustVal = styled.div`
  flex: 1;
  min-width: 0;
  font-size: 15px;
  color: ${THEME.text};
  line-height: 1.45;
  word-break: break-word;
`;

const TrustStrong = styled.span`
  font-weight: 700;
  color: ${THEME.text};
`;

const ProfileImg = styled.img`
  width: 60px;
  height: 60px;
  border-radius: 50%;
  object-fit: cover;
  flex-shrink: 0;
`;

const ProfileAvatar = styled.div`
  width: 60px;
  height: 60px;
  border-radius: 50%;
  background: ${THEME.purpleLight};
  color: ${THEME.primary};
  font-size: 26px;
  font-weight: 700;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
`;

const ProfileInfo = styled.div`
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 4px;
`;

const ProfileNameRow = styled.div`
  display: flex;
  align-items: center;
  gap: 6px;
`;

const ProfileName = styled.div`
  font-size: 20px;
  font-weight: 700;
  color: ${THEME.text};
`;

const ProfileBio = styled.div`
  font-size: 15px;
  color: ${THEME.muted};
  line-height: 1.4;
  ${pcOnly`color: ${PC.body};`}
`;

const ProfileRegion = styled.div`
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 15px;
  color: ${THEME.textSecondary};
  margin-top: 2px;
`;

/* ─── PC 2단 묶음 — 폰에서는 display: contents 라 배치에 아무 영향이 없다 ─── */
const SideCol = styled.div`
  display: contents;
  ${pcOnly`display: grid; gap: 16px; position: sticky; top: 24px; min-width: 0; @media (max-width: 1040px) { position: static; }`}
`;
const MainCol = styled.div`
  display: contents;
  ${pcOnly`display: grid; gap: 16px; min-width: 0;`}
`;
const CertGrid = styled.div`
  display: contents;
  ${pcOnly`display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 32px; align-items: start;`}
`;
const AccountFormGrid = styled.div`
  display: contents;
  ${pcOnly`display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 24px 26px; margin-top: 22px;`}
`;
const ProGrid = styled.div`
  display: contents;
  ${pcOnly`display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; align-items: stretch;`}
`;
const PcSectionTitle = styled.h2`
  display: none;
  ${pcOnly`display: block; font-size: 18px; font-weight: 800; margin: 12px 0 -4px; color: ${PC.ink};`}
`;

/* ── 전문분야 카드 ── */

const ProCard = styled.div`
  margin: 12px 12px 0;
  padding: 20px;
  background: ${THEME.surface};
  border-radius: 16px;
  box-shadow: ${THEME.cardShadow};
  cursor: pointer;
  position: relative;
  &:active { transform: scale(0.99); }
  transition: transform 0.1s;
  ${pcOnly`margin: 0; border-radius: 0; box-shadow: none; border: 1px solid ${PC.line}; padding: 22px 24px; &:hover { border-color: ${PC.ink}; } &:active { transform: none; }`}
`;

const ProCardHeader = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10px;
`;

const ProCatName = styled.div`
  font-size: 18px;
  font-weight: 700;
  color: ${THEME.text};
`;

const StatusBadge = styled.span`
  padding: 4px 12px;
  border-radius: 20px;
  font-size: 14px;
  font-weight: 500;
  background: ${({ $bg }) => $bg};
  color: ${({ $color }) => $color};
`;

const SubcatRow = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 10px;
`;

const SubcatChip = styled.span`
  padding: 4px 10px;
  border-radius: 20px;
  font-size: 14px;
  background: ${THEME.background};
  color: ${THEME.textSecondary};
`;

const ProCardCerts = styled.div`
  font-size: 14px;
  font-weight: 400;
  color: ${THEME.textSecondary};
  margin-top: 6px;
`;

const ProCardRegion = styled.div`
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 15px;
  color: ${THEME.muted};
  margin-bottom: 10px;
`;

const ProCardArrow = styled.div`
  position: absolute;
  top: 20px;
  right: 20px;
`;

/* ── 빈 상태 ── */

const EmptyWrap = styled.div`
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 60px 20px 20px;
  ${pcOnly`background: #fff; border: 1px solid ${PC.line}; padding: 56px 20px;`}
`;

const EmptyTitle = styled.div`
  font-size: 19px;
  font-weight: 700;
  color: ${THEME.text};
  margin-bottom: 8px;
`;

const EmptyDesc = styled.div`
  font-size: 16px;
  color: ${THEME.muted};
  text-align: center;
  line-height: 1.5;
  ${pcOnly`color: ${PC.body};`}
`;

const ActivityCard = styled.div`
  margin: 12px 12px 0;
  background: ${THEME.surface};
  border-radius: 16px;
  padding: 16px 20px;
  box-shadow: ${THEME.cardShadow};
  ${pcOnly`margin: 0; border-radius: 0; box-shadow: none; border: 1px solid ${PC.line}; padding: 22px 24px;`}
`;

const ActivityStatRow = styled.div`
  display: flex;
  align-items: center;
  margin-top: 14px;
  ${pcOnly`display: grid; grid-template-columns: minmax(0, 1fr); margin-top: 18px; border: 1px solid ${PC.line};`}
`;

const ActivityStat = styled.div`
  flex: 1;
  text-align: center;
  ${pcOnly`display: grid; grid-template-columns: 130px minmax(0, 1fr); align-items: stretch; text-align: left; &:not(:first-child) { border-top: 1px solid ${PC.line}; }`}
`;

const ActivityNum = styled.div`
  font-size: 20px;
  font-weight: 700;
  color: ${THEME.text};
  ${pcOnly`order: 2; font-size: 16px; padding: 11px 14px; text-align: right;`}
`;

const ActivityLabel = styled.div`
  font-size: 13px;
  font-weight: 400;
  color: ${THEME.muted};
  margin-top: 2px;
  ${pcOnly`order: 1; font-size: 15px; font-weight: 600; margin: 0; padding: 11px 14px; background: ${PC.head}; color: ${PC.ink};`}
`;

const ActivityDivider = styled.div`
  width: 1px;
  height: 28px;
  background: ${THEME.border};
  ${pcOnly`display: none;`}
`;

/* ── 정산 계좌 카드 ── */

const AccountCard = styled.div`
  margin: 12px 12px 0;
  background: ${THEME.surface};
  border-radius: 16px;
  padding: 18px 20px;
  box-shadow: ${THEME.cardShadow};
  ${pcOnly`margin: 0; border-radius: 0; box-shadow: none; border: 1px solid ${PC.line}; padding: 24px 26px;`}
`;

const AccountHeadRow = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  &:active { opacity: 0.7; }
`;

const AccountTitle = styled.div`
  font-size: 17px;
  font-weight: 700;
  color: ${THEME.text};
  ${pcOnly`font-size: 18px; font-weight: 800;`}
`;

const AccountSub = styled.div`
  font-size: 14px;
  color: ${THEME.muted};
  margin-top: 2px;
  margin-bottom: 14px;
  ${pcOnly`font-size: 15px; color: ${PC.body}; margin-top: 4px;`}
`;

const AccountField = styled.div`
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 10px;
  ${pcOnly`flex-direction: column; align-items: stretch; gap: 9px; margin: 0;`}
`;

const AccountLabel = styled.div`
  width: 56px;
  flex-shrink: 0;
  font-size: 15px;
  font-weight: 600;
  color: ${THEME.textSecondary};
  ${pcOnly`width: auto; color: ${PC.ink};`}
`;

const AccountInput = styled.input`
  flex: 1;
  min-width: 0;
  width: 100%;
  box-sizing: border-box;
  padding: 11px 12px;
  font-size: 16px;
  border: 1px solid ${THEME.border};
  border-radius: 10px;
  background: ${THEME.background};
  color: ${THEME.text};
  font-family: inherit;
  &:focus { outline: none; border-color: ${THEME.button}; background: ${THEME.surface}; }
  ${pcOnly`flex: none; height: 46px; background: #fff; border-color: ${PC.line};`}
`;

const AccountSaveBtn = styled.button`
  width: 100%;
  margin-top: 6px;
  padding: 13px;
  font-size: 17px;
  font-weight: 700;
  color: #fff;
  background: ${({ disabled }) => disabled ? THEME.muted : THEME.button};
  border: none;
  border-radius: 10px;
  font-family: inherit;
  cursor: ${({ disabled }) => disabled ? "not-allowed" : "pointer"};
  &:active { opacity: 0.85; }
  ${pcOnly`width: auto; margin-top: 22px; padding: 12px 28px; font-size: 16px;`}
`;

/* ── 고용·리뷰 카드 ── */

const ReviewSummaryCard = styled.div`
  margin: 12px 12px 0;
  background: ${THEME.surface};
  border-radius: 16px;
  padding: 16px 20px;
  box-shadow: ${THEME.cardShadow};
  ${pcOnly`margin: 0; border-radius: 0; box-shadow: none; border: 1px solid ${PC.line}; padding: 24px 26px;`}
`;



const ReviewCardHeader = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
`;

const ReviewCardTitle = styled.div`
  font-size: 17px;
  font-weight: 700;
  color: ${THEME.text};
`;

const ReviewAvgScore = styled.div`
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 17px;
  font-weight: 700;
  color: ${THEME.text};
`;

const ReviewListWrap = styled.div`
  border-top: 1px solid ${THEME.border};
  padding-top: 12px;
`;

const ReviewItem = styled.div`
  padding: 12px 0;
  & + & { border-top: 1px solid ${THEME.border}; }
`;

const ReviewItemTop = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 6px;
`;

const ReviewWriter = styled.span`
  font-size: 15px;
  font-weight: 600;
  color: ${THEME.text};
`;

const ReviewStars = styled.span`
  display: flex;
  gap: 1px;
`;

const ReviewDate = styled.span`
  font-size: 13px;
  color: ${THEME.muted};
  margin-left: auto;
`;

const ReviewText = styled.p`
  font-size: 15px;
  color: ${THEME.textSecondary};
  line-height: 1.5;
`;

/* ── 포트폴리오 · SNS ── */

const SnsField = styled.div`
  margin-bottom: 12px;
  ${pcOnly`max-width: 420px;`}
`;

const SnsLabel = styled.div`
  font-size: 14px;
  font-weight: 600;
  color: ${THEME.textSecondary};
  margin-bottom: 6px;
`;

const SnsHint = styled.div`
  font-size: 13px;
  color: ${THEME.muted};
  margin-top: 8px;
`;

const GRADE_TEXT_COLOR = { rookie: "#545E6B", bronze: "#8D6E63", silver: "#607D8B", gold: "#B7791F", diamond: "#007A33", master: "#DC2626" };

const GradeText = styled.div`
  font-size: 14px;
  font-weight: 700;
  color: ${({ $color }) => $color};
  margin: 2px 0 2px;
`;

const SnsRow = styled.div`
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 0;
  & + & { border-top: 1px solid #EFF1F4; }
`;

const SnsRowHead = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
`;

const SnsRowText = styled.div`
  flex: 1;
  min-width: 0;
`;

const SnsRowLabel = styled.div`
  font-size: 15px;
  font-weight: 700;
  color: ${THEME.text};
`;

const SnsRowUrl = styled.div`
  font-size: 14px;
  color: #2b2f36;
  word-break: break-all;
  margin-top: 1px;
  ${pcOnly`font-size: 15px;`}
`;

const SnsEditLink = styled.button`
  flex-shrink: 0;
  border: none;
  background: none;
  padding: 6px 2px;
  font-size: 14px;
  font-family: inherit;
  color: #2b2f36;
  cursor: pointer;
`;

const SnsEditBox = styled.div`
  padding: 12px 0;
  display: flex;
  flex-direction: column;
  ${pcOnly`max-width: 560px;`}
`;

const SnsEditBtns = styled.div`
  display: flex;
  gap: 8px;
  margin-top: 10px;
  ${pcOnly`justify-content: flex-end; & > button { flex: none; padding: 0 22px; }`}
`;

const SnsGhostBtn = styled.button`
  flex: 1;
  height: 46px;
  border: 1px solid #D9DDE3;
  border-radius: 10px;
  background: #fff;
  font-size: 15px;
  font-weight: 600;
  font-family: inherit;
  color: ${THEME.text};
  cursor: pointer;
`;

const SnsSaveBtn = styled.button`
  flex: 2;
  height: 46px;
  border: none;
  border-radius: 10px;
  background: ${({ disabled }) => (disabled ? "#C9CED6" : THEME.button)};
  font-size: 16px;
  font-weight: 700;
  font-family: inherit;
  color: #fff;
  cursor: ${({ disabled }) => (disabled ? "default" : "pointer")};
`;

const SnsPickGrid = styled.div`
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
  margin-top: 10px;
  ${pcOnly`grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px;`}
`;

const SnsPickBtn = styled.button`
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 52px;
  border: 1px solid #D9DDE3;
  border-radius: 10px;
  background: #fff;
  font-size: 15px;
  font-weight: 600;
  font-family: inherit;
  color: ${THEME.text};
  word-break: keep-all;
  cursor: pointer;
`;

const SnsAddBtn = styled.button`
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: 100%;
  height: 50px;
  margin-top: 10px;
  border: 1px dashed ${THEME.primary};
  border-radius: 10px;
  background: #fff;
  font-size: 16px;
  font-weight: 700;
  font-family: inherit;
  color: ${THEME.primaryDark};
  cursor: pointer;
  ${pcOnly`width: auto; padding: 0 22px; height: 46px; border-style: solid; border-color: ${PC.line}; color: ${PC.ink}; font-size: 15px; &:hover { border-color: ${PC.ink}; }`}
`;

const SnsBtnRow = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
`;

/* 채널 고유 컬러 허용 구간 (대표 지시) */
const SnsBtn = styled.button`
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 11px 14px;
  border: none;
  border-radius: 10px;
  background: ${({ $color }) => $color};
  color: #fff;
  font-size: 15px;
  font-weight: 600;
  font-family: inherit;
  cursor: pointer;
  &:active { opacity: 0.85; }
`;

/* ── 증명서 ── */

const CertBlock = styled.div`
  padding-top: 14px;
  margin-top: 14px;
  border-top: 1px solid ${THEME.border};
  ${pcOnly`min-width: 0;`}
`;

const CertBlockHead = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 6px;
`;

const CertBlockTitle = styled.div`
  font-size: 16px;
  font-weight: 700;
  color: ${THEME.text};
`;

const CertRequired = styled.div`
  font-size: 14px;
  font-weight: 700;
  color: ${THEME.danger};
`;

const CertCountText = styled.div`
  font-size: 14px;
  color: ${THEME.muted};
`;

const FreelancerCheck = styled.label`
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 10px 0 12px;
  font-size: 15px;
  color: ${THEME.text};
  cursor: pointer;
  input { width: 18px; height: 18px; accent-color: ${THEME.primary}; margin: 0; flex: none; }
`;

const CertStateLine = styled.div`
  font-size: 15px;
  font-weight: ${({ $verified }) => ($verified ? 700 : 400)};
  color: ${({ $verified }) => ($verified ? THEME.primaryDark : THEME.muted)};
  margin-bottom: 10px;
`;

const CertActionRow = styled.div`
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
`;

const CertActionBtn = styled.button`
  padding: 10px 16px;
  border-radius: 10px;
  border: 1px solid ${({ $danger }) => ($danger ? THEME.danger : THEME.border)};
  background: ${THEME.surface};
  color: ${({ $danger, disabled }) => (disabled ? THEME.muted : $danger ? THEME.danger : THEME.text)};
  font-size: 14px;
  font-weight: 600;
  font-family: inherit;
  cursor: ${({ disabled }) => (disabled ? "not-allowed" : "pointer")};
  &:active { background: ${THEME.background}; }
`;

const HiddenFile = styled.input`
  display: none;
`;

const CertList = styled.div`
  margin-bottom: 12px;
`;

const CertItem = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 11px 0;
  border-bottom: 1px solid ${THEME.border};
  &:last-child { border-bottom: none; }
`;

const CertItemMain = styled.div`
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  &:active { opacity: 0.6; }
`;

const CertItemText = styled.div`
  flex: 1;
  min-width: 0;
`;

const CertItemTitle = styled.div`
  font-size: 15px;
  font-weight: 600;
  color: ${THEME.text};
  word-break: break-word;
`;

const CertItemDate = styled.div`
  font-size: 13px;
  color: ${THEME.muted};
  margin-top: 2px;
`;

const CertDeleteBtn = styled.button`
  flex-shrink: 0;
  background: none;
  border: none;
  padding: 6px;
  color: ${THEME.muted};
  cursor: pointer;
  display: flex;
  align-items: center;
  &:active { opacity: 0.6; }
`;

const CertLimitText = styled.div`
  font-size: 14px;
  color: ${THEME.muted};
  line-height: 1.5;
  ${pcOnly`font-size: 15px; color: ${PC.body};`}
`;

/* ── 인앱 브라우저 ── */

const WebOverlay = styled.div`
  position: fixed;
  inset: 0;
  z-index: 1300;
  background: ${THEME.surface};
  display: flex;
  flex-direction: column;
  padding-top: env(safe-area-inset-top, 0px);
  padding-bottom: env(safe-area-inset-bottom, 0px);
`;

const WebBar = styled.div`
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  border-bottom: 1px solid ${THEME.border};
`;

const WebBarBtn = styled.button`
  background: none;
  border: none;
  padding: 4px;
  cursor: pointer;
  display: flex;
  align-items: center;
  flex-shrink: 0;
`;

const WebBarTitle = styled.div`
  flex: 1;
  min-width: 0;
  font-size: 16px;
  font-weight: 700;
  color: ${THEME.text};
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
`;

const WebBarOpen = styled.button`
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 8px 12px;
  border-radius: 10px;
  border: 1px solid ${THEME.border};
  background: ${THEME.surface};
  color: ${THEME.text};
  font-size: 14px;
  font-weight: 600;
  font-family: inherit;
  cursor: pointer;
  &:active { background: ${THEME.background}; }
`;

const WebFrame = styled.iframe`
  flex: 1;
  width: 100%;
  border: none;
  background: ${THEME.surface};
`;

const WebNote = styled.div`
  flex-shrink: 0;
  padding: 11px 14px;
  border-top: 1px solid ${THEME.border};
  background: ${THEME.background};
  font-size: 13px;
  color: ${THEME.textSecondary};
  text-align: center;
`;

/* ── 증명서 이미지 열람 ── */

const ImageOverlay = styled.div`
  position: fixed;
  inset: 0;
  z-index: 1300;
  background: rgba(0,0,0,0.9);
  display: flex;
  flex-direction: column;
  padding-top: env(safe-area-inset-top, 0px);
  padding-bottom: env(safe-area-inset-bottom, 0px);
`;

const ImageBar = styled.div`
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 12px;
`;

const ImageBarTitle = styled.div`
  flex: 1;
  min-width: 0;
  font-size: 16px;
  font-weight: 700;
  color: #fff;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
`;

const ImageBody = styled.div`
  flex: 1;
  min-height: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 12px;
  overflow: auto;
`;

const CertImage = styled.img`
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
`;

/* ── 전문가 찾기 탭 ── */

const FilterRow = styled.div`
  display: flex;
  justify-content: flex-end;
  align-items: center;
  gap: 8px;
  padding: 12px 16px 8px;
  flex-wrap: wrap;
`;

const FilterBtn = styled.button`
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 8px 14px;
  border-radius: 8px;
  border: 1.5px solid ${({ $active }) => $active ? THEME.primary : THEME.border};
  background: ${({ $active }) => $active ? `${THEME.primary}10` : THEME.surface};
  color: ${({ $active }) => $active ? THEME.primary : THEME.textSecondary};
  font-size: 15px;
  font-weight: 600;
  font-family: inherit;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
  &:active { opacity: 0.8; }
`;

const SelectedChip = styled.button`
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 7px 12px;
  border-radius: 8px;
  border: none;
  background: ${THEME.button};
  color: #fff;
  font-size: 14px;
  font-weight: 600;
  font-family: inherit;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
  &:active { opacity: 0.8; }
`;

/* ── 바텀시트 ── */

const SheetOverlay = styled.div`
  position: fixed;
  inset: 0;
  background: rgba(0,0,0,0.4);
  z-index: 100;
  display: flex;
  align-items: flex-end;
  justify-content: center;
`;

const SheetContent = styled.div`
  background: #fff;
  border-radius: 20px 20px 0 0;
  width: 100%;
  max-width: var(--app-max, 400px);
  max-height: 70vh;
  display: flex;
  flex-direction: column;
  padding-bottom: env(safe-area-inset-bottom, 0px);
`;

const SheetHandle = styled.div`
  width: 40px;
  height: 4px;
  border-radius: 2px;
  background: #D1D5DB;
  margin: 10px auto 0;
`;

const SheetHeader = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16px 20px 12px;
`;

const SheetTitle = styled.div`
  font-size: 19px;
  font-weight: 700;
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

const SheetList = styled.div`
  flex: 1;
  overflow-y: auto;
  padding: 0 20px 20px;
`;

const SheetItem = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 0;
  border-bottom: 1px solid ${THEME.border};
  cursor: pointer;
  &:last-child { border-bottom: none; }
  &:active { opacity: 0.7; }
`;

const SheetGroupLabel = styled.div`
  padding: 10px 20px;
  font-size: 17px;
  font-weight: 700;
  color: ${THEME.textSecondary};
  background: ${THEME.background};
  border-bottom: 1px solid ${THEME.border};
  position: sticky;
  top: 0;
  z-index: 1;
`;

const SheetItemLeft = styled.div`
  display: flex;
  align-items: center;
  gap: 10px;
`;

const SheetCatIcon = styled.div`
  width: 28px;
  height: 28px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  svg { width: 28px; height: 28px; }
`;

const SheetItemName = styled.span`
  font-size: 17px;
  color: ${THEME.text};
`;

const SheetActions = styled.div`
  display: flex;
  gap: 10px;
  padding: 12px 20px;
  padding-bottom: max(12px, env(safe-area-inset-bottom));
  border-top: 1px solid ${THEME.border};
`;

const SheetResetBtn = styled.button`
  flex: 1;
  padding: 12px;
  border-radius: 10px;
  border: 1px solid ${THEME.border};
  background: transparent;
  color: ${THEME.textSecondary};
  font-size: 16px;
  font-weight: 500;
  font-family: inherit;
  cursor: pointer;
  &:active { opacity: 0.7; }
`;

const SheetConfirmBtn = styled.button`
  flex: 2;
  padding: 12px;
  border-radius: 10px;
  border: none;
  background: ${THEME.button};
  color: #fff;
  font-size: 16px;
  font-weight: 600;
  font-family: inherit;
  cursor: pointer;
  &:active { opacity: 0.8; }
`;

const FindProCard = styled.div`
  margin: 10px 12px 0;
  padding: 20px;
  background: ${THEME.surface};
  border-radius: 16px;
  box-shadow: ${THEME.cardShadow};
  cursor: pointer;
  &:active { opacity: 0.85; }
`;

const FindProTop = styled.div`
  display: flex;
  gap: 14px;
  margin-bottom: 14px;
`;

const FindProAvatar = styled.div`
  flex-shrink: 0;
  display: flex;
  align-items: flex-start;
`;

const FindProAvatarImg = styled.img`
  width: 48px;
  height: 48px;
  border-radius: 50%;
  object-fit: cover;
  background: ${THEME.background};
  animation: fadeIn 0.3s ease;
  @keyframes fadeIn {
    from { opacity: 0; }
    to { opacity: 1; }
  }
`;

const FindProInfo = styled.div`
  flex: 1;
  min-width: 0;
`;

const FindProName = styled.div`
  font-size: 17px;
  font-weight: 600;
  color: ${THEME.text};
  margin-bottom: 4px;
`;

const FindProMeta = styled.div`
  font-size: 15px;
  color: ${THEME.muted};
`;

const FindProTags = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 8px;
`;

const FindProTag = styled.span`
  padding: 4px 10px;
  border-radius: 20px;
  font-size: 15px;
  background: ${THEME.background};
  color: ${THEME.textSecondary};
`;

const FindProActions = styled.div`
  display: flex;
  gap: 8px;
  padding-top: 14px;
  border-top: 1px solid ${THEME.border};
`;

const ChatBtn = styled.button`
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 10px;
  border-radius: 10px;
  border: none;
  background: ${THEME.button};
  color: white;
  font-size: 15px;
  font-weight: 500;
  font-family: inherit;
  cursor: pointer;
  &:active { opacity: 0.8; }
`;

const ViewBtn = styled.button`
  flex: 1;
  padding: 10px;
  border-radius: 10px;
  border: 1px solid ${THEME.border};
  background: transparent;
  color: ${THEME.text};
  font-size: 15px;
  font-weight: 500;
  font-family: inherit;
  cursor: pointer;
  &:active { background: ${THEME.background}; }
`;

const BlacklistBtnWrap = styled.div`
  padding: 16px 20px;
  ${pcOnly`grid-column: 2; background: #fff; border: 1px solid ${PC.line}; padding: 24px 26px; @media (max-width: 1040px) { grid-column: 1; }`}
`;
const BlockBtn = styled.button`
  display: flex; align-items: center; justify-content: center; gap: 6px;
  width: 100%;
  padding: 14px;
  border: 1px solid ${THEME.border || "#F0F0F4"};
  background: #fff;
  color: ${THEME.text || "#222"};
  font-size: 16px;
  font-weight: 600;
  border-radius: 10px;
  cursor: pointer;
  &:active { opacity: 0.7; }
  ${pcOnly`width: auto; padding: 12px 22px;`}
`;
const BlockDesc = styled.div`
  font-size: 13px; color: ${THEME.muted || "#888"}; line-height: 1.5;
  padding: 8px 4px 14px;
  ${pcOnly`font-size: 14px; color: ${PC.body};`}
`;
const BoardLinkBtn = styled.button`
  display: flex; align-items: center; justify-content: center; gap: 2px;
  width: 100%;
  padding: 12px;
  border: none; background: none;
  color: ${THEME.muted || "#888"};
  font-size: 14px; font-weight: 500;
  cursor: pointer;
  ${pcOnly`width: auto; padding: 8px 0; font-size: 15px; color: ${PC.ink}; text-decoration: underline;`}
`;
const ReportOverlay = styled.div`
  position: fixed; inset: 0; z-index: 1000;
  background: rgba(0,0,0,0.5);
  display: flex; align-items: flex-end; justify-content: center;
  ${pcOnly`align-items: center;`}
`;
const ReportSheet = styled.div`
  width: 100%; max-width: var(--app-max, 400px);
  background: #fff; border-radius: 20px 20px 0 0;
  padding: 24px 20px 28px;
  max-height: 85vh; overflow-y: auto;
  ${pcOnly`max-width: 600px; border-radius: 0; border: 1px solid ${PC.line}; padding: 28px 30px;`}
`;
const ReportTitle = styled.div`
  font-size: 19px; font-weight: 700; color: ${THEME.text || "#222"};
  margin-bottom: 16px;
`;
const ReportLabel = styled.div`
  font-size: 14px; font-weight: 600; color: ${THEME.text || "#222"};
  margin: 14px 0 8px;
`;
const ReasonRow = styled.div`
  display: flex; flex-wrap: wrap; gap: 8px;
`;
const ReasonChip = styled.button`
  padding: 9px 14px;
  border-radius: 20px;
  border: 1px solid ${({ $active }) => ($active ? (THEME.button || "#00B84A") : (THEME.border || "#F0F0F4"))};
  background: ${({ $active }) => ($active ? (THEME.button || "#2571e3") : "#fff")};
  color: ${({ $active }) => ($active ? "#fff" : (THEME.text || "#222"))};
  font-size: 14px; font-weight: 500;
  cursor: pointer;
  &:focus { outline: none; }
`;
const ReportTextarea = styled.textarea`
  width: 100%; min-height: 110px;
  border: 1px solid ${THEME.border || "#F0F0F4"};
  border-radius: 10px;
  padding: 12px;
  font-size: 15px; font-family: inherit; color: ${THEME.text || "#222"};
  resize: none;
  &:focus { outline: none; border-color: ${THEME.primary || "#2571e3"}; }
  ${pcOnly`box-sizing: border-box;`}
`;
const ReportImgRow = styled.div`
  display: flex; gap: 8px;
`;
const ReportImgThumb = styled.div`
  position: relative; width: 64px; height: 64px;
  border-radius: 10px; overflow: hidden; cursor: pointer;
  img { width: 100%; height: 100%; object-fit: cover; }
`;
const ReportImgDel = styled.div`
  position: absolute; top: 2px; right: 2px;
  width: 18px; height: 18px; border-radius: 9px;
  background: rgba(0,0,0,0.55); color: #fff;
  display: flex; align-items: center; justify-content: center;
`;
const ReportImgAdd = styled.button`
  width: 64px; height: 64px;
  border: 1px dashed ${THEME.border || "#ccc"};
  border-radius: 10px; background: ${THEME.background || "#F7F8FA"};
  display: flex; align-items: center; justify-content: center;
  cursor: pointer;
`;
const ReportNote = styled.div`
  font-size: 13px; color: ${THEME.muted || "#888"}; line-height: 1.55;
  background: ${THEME.background || "#F7F8FA"};
  border-radius: 10px;
  padding: 12px;
  margin-top: 14px;
`;
const ReportBtnRow = styled.div`
  display: flex; gap: 8px; margin-top: 16px;
`;
const ReportCancelBtn = styled.button`
  flex: 1; padding: 14px;
  border: 1px solid ${THEME.border || "#F0F0F4"}; background: #fff;
  color: ${THEME.text || "#222"};
  font-size: 16px; font-weight: 600; border-radius: 10px; cursor: pointer;
`;
const ReportSubmitBtn = styled.button`
  flex: 1.4; padding: 14px;
  border: none; background: #EF4444; color: #fff;
  font-size: 16px; font-weight: 600; border-radius: 10px; cursor: pointer;
  &:disabled { opacity: 0.6; }
`;
const BlacklistBtn = styled.button`
  display: flex; align-items: center; justify-content: center; gap: 6px;
  width: 100%;
  padding: 14px;
  border: 1px solid #EF4444;
  background: #FEF2F2;
  color: #EF4444;
  font-size: 16px;
  font-weight: 600;
  border-radius: 10px;
  cursor: pointer;
  &:active { opacity: 0.7; }
  ${pcOnly`width: auto; padding: 12px 22px;`}
`;

const BottomSpacer = styled.div`
  height: 80px;
  ${pcOnly`display: none;`}
`;
