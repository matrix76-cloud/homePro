const { onRequest } = require("firebase-functions/v2/https");
const { onCall } = require("firebase-functions/v2/https");
const { onDocumentCreated, onDocumentUpdated } = require("firebase-functions/v2/firestore");
const admin = require("firebase-admin");
const { kakaoRestKey, kakaoClientSecret } = require("./config");

admin.initializeApp();

const db = admin.firestore();

// ─── 헬스체크 ───
exports.healthCheck = onRequest({ region: "asia-northeast3" }, (req, res) => {
    res.json({ status: "ok", project: "homepro", timestamp: new Date().toISOString() });
});

// ─── 카카오 로그인 - accessToken → customToken 발급 ───
exports.kakaoAuth = onCall({ region: "asia-northeast3" }, async (request) => {
    let { accessToken, idToken, code, redirectUri } = request.data || {};

    // 웹(브라우저) 로그인: authorization code → access token 교환
    if (!accessToken && code) {
        const KAKAO_REST_KEY = kakaoRestKey();
        const tokenRes = await fetch("https://kauth.kakao.com/oauth/token", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded;charset=utf-8" },
            body: new URLSearchParams({
                grant_type: "authorization_code",
                client_id: KAKAO_REST_KEY,
                redirect_uri: redirectUri || "",
                code,
                ...(kakaoClientSecret() ? { client_secret: kakaoClientSecret() } : {}),
            }).toString(),
        });

        if (!tokenRes.ok) {
            const errText = await tokenRes.text().catch(() => "");
            throw new Error(`Failed to exchange Kakao code: ${errText}`);
        }

        const tokenJson = await tokenRes.json();
        accessToken = tokenJson.access_token;
    }

    if (!accessToken) {
        throw new Error("accessToken or code is required");
    }

    const response = await fetch("https://kapi.kakao.com/v2/user/me", {
        headers: { Authorization: `Bearer ${accessToken}` },
    });

    if (!response.ok) {
        throw new Error("Failed to fetch Kakao user info");
    }

    const kakaoUser = await response.json();
    const kakaoId = String(kakaoUser.id);
    const email = kakaoUser.kakao_account?.email || "";
    const nickname = kakaoUser.kakao_account?.profile?.nickname || "";

    const uid = `kakao:${kakaoId}`;

    try {
        await admin.auth().getUser(uid);
    } catch (e) {
        if (e.code === "auth/user-not-found") {
            try {
                await admin.auth().createUser({
                    uid,
                    email: email || undefined,
                    displayName: nickname || undefined,
                });
            } catch (ce) {
                // (점검 B6) 같은 이메일로 이미 다른 방법(구글·이메일)으로 가입한 회원이 있으면
                // auth/email-already-exists 로 영영 실패한다 → Auth 에는 이메일 없이 만들고, 이메일은 Firestore 문서에만 둔다.
                if (ce.code === "auth/email-already-exists" && email) {
                    await admin.auth().createUser({
                        uid,
                        displayName: nickname || undefined,
                    });
                } else if (ce.code !== "auth/uid-already-exists") {
                    // uid-already-exists 는 동시에 두 번 눌러 생긴 경합 — 이미 만들어졌으니 그대로 진행
                    throw ce;
                }
            }
        } else {
            throw e;
        }
    }

    const customToken = await admin.auth().createCustomToken(uid);

    // (점검 B10) 로그인마다 nickname · email 을 카카오 값으로 덮어쓰면 회원이 앱에서 정한 대화명이 되돌아간다
    // → 문서가 없거나 그 필드가 비어 있을 때만 채운다. uid · kakaoId · provider · updatedAt 은 매번 써도 된다.
    const userRef = db.doc(`users/${uid}`);
    const userSnap = await userRef.get();
    const cur = userSnap.exists ? (userSnap.data() || {}) : {};
    const isBlank = (v) => v === undefined || v === null || String(v).trim() === "";
    const patch = {
        uid,
        kakaoId,
        provider: "kakao",
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    };
    if (isBlank(cur.email) && email) patch.email = email;
    if (isBlank(cur.nickname) && nickname) patch.nickname = nickname;
    if (!userSnap.exists) {
        // 첫 문서는 예전처럼 email · nickname 키를 빈 문자열로라도 둔다(앞단이 필드 존재를 기대하는 곳 호환)
        if (patch.email === undefined) patch.email = email;
        if (patch.nickname === undefined) patch.nickname = nickname;
    }
    await userRef.set(patch, { merge: true });

    return { customToken, email, kakaoId, uid };
});

// ─── SMS 인증코드 발송 ───
const express = require("express");
const cors = require("cors");
const app = express();
app.use(cors({ origin: true }));
app.use(express.json());

// [폐쇄됨 7/28] 클라이언트가 만든 인증번호를 그대로 문자로 중계하던 엔드포인트.
// 인증·횟수제한이 없어 누구나 임의 번호로 문자를 계속 보낼 수 있었고(과금),
// 코드 검증이 브라우저에서 이뤄져 문자 없이도 통과 가능했다.
// → 발급·검증·발송을 모두 서버가 하는 phoneAuth.requestPhoneCode / verifyPhoneCode 로 대체.
app.post("/AuthCodeSend", (req, res) => {
    return res.status(410).json({
        ok: false,
        error: "이 방식은 더 이상 지원하지 않습니다. 앱을 최신 버전으로 새로고침해 주세요.",
    });
});

exports.api = require("firebase-functions").region("asia-northeast3").https.onRequest(app);

// [폐쇄됨 7/29] 비밀번호 변경 — 인증 없이 uid+newPassword 만으로 남의 비밀번호를
// 바꿀 수 있는 열린 엔드포인트였다 (검수 7/28 지적). 전화 인증 토큰을 검증하는
// phoneAuth.resetPasswordWithPhone 으로 대체.
exports.resetPassword = onRequest({ region: "asia-northeast3", cors: true }, (req, res) => {
    res.status(410).json({ ok: false, error: "이 방식은 더 이상 지원하지 않습니다." });
});
// 알림 종류 → 음성 이름. 같은 이름으로 앱 껍데기에 알림 채널(안드로이드) · <이름>.caf(아이폰), 웹에 public/sounds/<이름>.mp3 가 있어야 한다.
// 새 음성을 받으면 여기에 알림 종류를 잇고, 웹 src/bridge/pushSound.js 의 FILES 와 앱 껍데기에 같은 이름으로 넣는다.
const PUSH_SOUNDS = {
    quote: "quote_arrived",           // 견적 도착 — "견적서가 도착했습니다"
    applicant_quote: "quote_arrived", // 비교선정 지원 홈프로의 견적가 도착
    onsite_quote: "quote_arrived",    // 현장견적 견적가 도착
};

// ─── 푸시 알림 발송 (notifications 문서 생성 트리거) ───
exports.onNotificationSend = onDocumentCreated(
    { document: "notifications/{notifId}", region: "asia-northeast3" },
    async (event) => {
        const snap = event.data;
        if (!snap) return;

        const data = snap.data();
        if (data.sent) return;

        const targetUids = data.targetUids || [];
        if (targetUids.length === 0) return;

        // 알림 설정 체크 — 관리자가 off한 카테고리면 스킵
        try {
            const notiSettingsSnap = await db.doc("settings/notifications").get();
            if (notiSettingsSnap.exists) {
                const settings = notiSettingsSnap.data();
                const type = data.type || "general";
                // type → 카테고리 매핑
                const ORDER_TYPES = ["order", "quote", "quote_accepted", "quote_rejected", "payment", "work_complete", "review", "order_cancelled",
                    // 오더 사건 알림 (OrderNotifyService, 대표 리뷰 11/02)
                    "order_assigned", "work_checkin", "work_checkout", "referral_sent", "referral_confirmed", "onsite_quote", "applicant_quote"];
                const CHAT_TYPES = ["chat"];
                const NOTICE_TYPES = ["point", "grade_up", "pro_approval", "pro_rejection", "notice"];

                let category = null;
                if (ORDER_TYPES.includes(type)) category = "order";
                else if (CHAT_TYPES.includes(type)) category = "chat";
                else if (NOTICE_TYPES.includes(type)) category = "notice";

                if (category && settings[category] === false) {
                    await snap.ref.set({ sent: true, skipped: true, skipReason: `${category} disabled` }, { merge: true });
                    return;
                }
            }
        } catch (e) {
            console.warn("알림 설정 확인 실패 (발송 진행):", e.message);
        }

        // FCM 토큰 조회
        const tokens = [];
        for (const uid of targetUids) {
            const q = db.collection("fcmTokens").where("uid", "==", uid);
            const tokenSnap = await q.get();
            tokenSnap.forEach((doc) => {
                const t = doc.data().token;
                if (t) tokens.push({ token: t, docRef: doc.ref });
            });
        }

        if (tokens.length === 0) {
            await snap.ref.set({ sent: true, sentAt: admin.firestore.FieldValue.serverTimestamp(), tokenCount: 0 }, { merge: true });
            return;
        }

        // (점검 C8) FCM data 는 문자열 값만 받는다 — 숫자(amount)·null(paymentId 등)이 섞이면
        // "data must only contain string values" 로 발송 전체가 실패한다(포인트 적립·보험 결제·청구 푸시).
        // → null/undefined 는 빼고, 나머지는 전부 문자열로. 객체·배열은 JSON 문자열로.
        const fcmData = {};
        const extra = data.data && typeof data.data === "object" ? data.data : {};
        const merged = { type: data.type || "general", notifId: event.params.notifId || "", ...extra };
        const FCM_RESERVED = ["from", "notification", "message_type", "collapse_key"];
        for (const [k, v] of Object.entries(merged)) {
            if (v === null || v === undefined) continue;
            if (FCM_RESERVED.includes(k) || k.startsWith("google.") || k.startsWith("gcm.")) continue; // FCM 예약 키는 넣으면 거절된다
            if (typeof v === "object") {
                if (v && typeof v.toDate === "function") { fcmData[k] = v.toDate().toISOString(); continue; } // Firestore Timestamp
                try { fcmData[k] = JSON.stringify(v); } catch { /* 직렬화 못 하는 값은 뺀다 */ }
                continue;
            }
            fcmData[k] = String(v);
        }

        const message = {
            notification: {
                title: String(data.title || "홈프로"),
                body: String(data.body || ""),
            },
            data: fcmData,
        };

        // 알림 종류별 음성 (대표 리뷰 11/21 · 음성 파일 11/23 전달) — 견적 도착 = "견적서가 도착했습니다"
        //  · 앱이 꺼져 있거나 뒤에 있을 때: 안드로이드는 같은 이름의 알림 채널(소리가 채널에 묶여 있다), 아이폰은 앱 안의 <이름>.caf
        //    그 채널 · 파일이 없는 옛 앱에서는 기본 채널 · 기본음으로 울린다(안 울리는 일은 없다).
        //  · 앱을 보고 있을 때: 웹이 data.sound 를 보고 직접 튼다 (src/bridge/pushSound.js)
        const sound = PUSH_SOUNDS[data.type];
        if (sound) {
            fcmData.sound = sound;
            message.android = { notification: { channelId: sound, sound } };
            message.apns = { payload: { aps: { sound: `${sound}.caf` } } };
        }

        const result = await admin.messaging().sendEachForMulticast({
            tokens: tokens.map((t) => t.token),
            ...message,
        });

        // 실패 토큰 삭제
        const failedTokens = [];
        result.responses.forEach((resp, idx) => {
            if (!resp.success) {
                const code = resp.error?.code || "";
                if (code === "messaging/registration-token-not-registered" || code === "messaging/invalid-registration-token") {
                    failedTokens.push(tokens[idx].docRef);
                }
            }
        });

        for (const ref of failedTokens) {
            try { await ref.delete(); } catch {}
        }

        await snap.ref.set({
            sent: true,
            sentAt: admin.firestore.FieldValue.serverTimestamp(),
            tokenCount: tokens.length,
            successCount: result.successCount,
            failureCount: result.failureCount,
        }, { merge: true });
    }
);

// ─── 역지오코딩 프록시 (카카오 CORS 우회) ───
exports.reverseGeocode = onRequest({ region: "asia-northeast3", cors: true }, async (req, res) => {
    const { x, y } = req.query;
    if (!x || !y) return res.status(400).json({ error: "x, y 필수" });

    const KAKAO_KEY = kakaoRestKey();
    try {
        const response = await fetch(
            `https://dapi.kakao.com/v2/local/geo/coord2regioninfo.json?x=${x}&y=${y}`,
            { headers: { Authorization: `KakaoAK ${KAKAO_KEY}` } }
        );
        const data = await response.json();
        res.json(data);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ─── 관리자 계정 초기 생성 ───
exports.seedAdmin = onRequest({ region: "asia-northeast3", cors: true }, async (req, res) => {
    const ref = db.collection("admin").doc("superadmin");
    const snap = await ref.get();
    if (snap.exists) {
        res.status(200).json({ ok: true, message: "이미 존재합니다" });
        return;
    }
    await ref.set({
        loginId: "admin",
        password: "admin1234",
        name: "관리자",
        rank: "superadmin",
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });
    res.status(200).json({ ok: true, message: "관리자 계정 생성 완료" });
});

// ─── 즉시 푸시 발송 테스트용 ───
exports.sendTestPush = onRequest({ region: "asia-northeast3", cors: true }, async (req, res) => {
    if (req.method !== "POST") {
        res.status(405).json({ error: "Method not allowed" });
        return;
    }

    const { uid, title, body } = req.body || {};

    if (!uid) {
        res.status(400).json({ ok: false, error: "uid 필수" });
        return;
    }

    try {
        const q = db.collection("fcmTokens").where("uid", "==", uid);
        const tokenSnap = await q.get();
        const tokens = [];
        tokenSnap.forEach((doc) => {
            const t = doc.data().token;
            if (t) tokens.push(t);
        });

        if (tokens.length === 0) {
            res.status(404).json({ ok: false, error: "FCM 토큰 없음" });
            return;
        }

        // type 을 같이 주면(예: "quote") 그 알림 종류의 음성 설정으로 보낸다 — 음성 시험용
        const testType = String(req.body?.type || "test");
        const testSound = PUSH_SOUNDS[testType];
        const result = await admin.messaging().sendEachForMulticast({
            tokens,
            notification: {
                title: title || "테스트 푸시",
                body: body || "테스트 메시지입니다.",
            },
            data: testSound ? { type: testType, sound: testSound } : { type: testType },
            ...(testSound ? {
                android: { notification: { channelId: testSound, sound: testSound } },
                apns: { payload: { aps: { sound: `${testSound}.caf` } } },
            } : {}),
        });

        res.status(200).json({
            ok: true,
            tokenCount: tokens.length,
            successCount: result.successCount,
            failureCount: result.failureCount,
        });
    } catch (err) {
        console.error("sendTestPush error:", err.message);
        res.status(500).json({ ok: false, error: err.message });
    }
});

// ============================================
// 알림 트리거 시스템
// ============================================

/**
 * 공통 알림 문서 생성
 */
async function createNotification(type, title, body, targetUids, data = {}) {
    if (!targetUids || targetUids.length === 0) return;
    await db.collection("notifications").add({
        type,
        title,
        body,
        targetUids,
        data,
        sent: false,
        createdAt: admin.firestore.Timestamp.now(),
    });
}

// ─── 1. 주문 생성 알림 (해당 카테고리 Pro에게) ───
exports.onOrderCreated = onDocumentCreated(
    { document: "homepro_orders/{orderId}", region: "asia-northeast3" },
    async (event) => {
        const snap = event.data;
        if (!snap) return;

        const order = snap.data();
        const categoryId = order.categoryId;
        if (!categoryId) return;
        // 구인 모집 묶음 — 같은 내용의 오더가 모집 인원만큼 한꺼번에 올라온다(RecruitService). 알림은 첫 자리에서 한 번만 (대표 리뷰 11/24)
        if (order.recruit && Number(order.recruit.slot) > 1) return;

        // 해당 카테고리의 승인된 Pro 조회
        const prosSnap = await db.collection("homepro_pros")
            .where("categoryId", "==", categoryId)
            .where("status", "==", "approved")
            .get();

        const targetUids = [];
        prosSnap.forEach((doc) => {
            const uid = doc.data().uid;
            // 주문 작성자 본인은 제외
            if (uid && uid !== order.createdBy) {
                targetUids.push(uid);
            }
        });

        const categoryName = order.categoryName || "";
        const address = order.address || "";

        await createNotification(
            "order",
            "새 요청이 들어왔습니다",
            `${categoryName}${address ? " · " + address : ""}`,
            targetUids,
            { orderId: event.params.orderId, categoryId }
        );
    }
);

// ─── 2. 주문 상태 변경 알림 ───
exports.onOrderUpdated = onDocumentUpdated(
    { document: "homepro_orders/{orderId}", region: "asia-northeast3" },
    async (event) => {
        const before = event.data.before.data();
        const after = event.data.after.data();

        // 상태가 변경된 경우만
        if (before.orderStatus === after.orderStatus) return;

        // 취소 · 완료 · 배정은 앱(OrderNotifyService)이 "오더가 취소되었습니다 · 사유" 처럼 구체 문구로 이미 보낸다 (대표 리뷰 11/02).
        // 여기서도 보내면 같은 일로 두 번 울리므로 나머지 상태 변화(접수 · 대기 · 선정대기 등)만 범용 문구로 알린다.
        const CLIENT_NOTIFIED = ["취소", "완료", "리뷰", "정산", "배정"];
        if (CLIENT_NOTIFIED.includes(after.orderStatus)) return;

        const targetUids = [];
        // (점검 C9) 바꾼 사람(updatedBy · actorUid)은 이번 쓰기에서 새로 적힌 값일 때만 믿는다.
        // 예전 쓰기의 값이 남아 있는 채로 다른 경로(관리자 화면 등)가 상태만 바꾸면, 엉뚱한 사람이 알림에서 빠지기 때문.
        // 같은 사람이 연달아 바꿔 값이 그대로면 못 믿는 쪽으로 — 본인에게 한 번 더 가는 편이 상대가 못 받는 것보다 낫다.
        const pickActor = (key) => (after[key] && after[key] !== before[key] ? after[key] : null);
        const updatedBy = pickActor("updatedBy") || pickActor("actorUid") || null;

        // 주문자에게 알림 (본인이 변경한 게 아니면)
        if (after.createdBy && after.createdBy !== updatedBy) {
            targetUids.push(after.createdBy);
        }

        // 배정된 Pro에게 알림 (본인이 변경한 게 아니면)
        // (전수검사 7/29) assignedPro 는 앱이 쓰지 않는 필드 — 실제 배정 필드는 matchedProUid
        if (after.matchedProUid && after.matchedProUid !== updatedBy && after.matchedProUid !== after.createdBy) {
            targetUids.push(after.matchedProUid);
        }

        const categoryName = after.categoryName || "";

        await createNotification(
            "order",
            "주문 상태가 변경되었습니다",
            `${categoryName} ${before.orderStatus} → ${after.orderStatus}`,
            targetUids,
            { orderId: event.params.orderId, orderStatus: after.orderStatus }
        );
    }
);

// ─── 채팅 응답 속도 측정 (프로 첫 응답만) ───
exports.onChatMessageResponseTime = onDocumentCreated(
    { document: "chatRooms/{roomId}/messages/{messageId}", region: "asia-northeast3" },
    async (event) => {
        const snap = event.data;
        if (!snap) return;

        const msg = snap.data();
        const roomId = event.params.roomId;
        const senderId = msg.senderId;
        if (!senderId || !msg.createdAt) return;

        // 채팅방 참여자 조회
        const roomDoc = await db.collection("chatRooms").doc(roomId).get();
        if (!roomDoc.exists) return;
        const room = roomDoc.data();
        const participants = room.participants || [];
        if (participants.length < 2) return;

        // senderId가 프로인지 확인
        const userDoc = await db.collection("users").doc(senderId).get();
        if (!userDoc.exists) return;
        const userData = userDoc.data();
        const isPro = userData.role === "pro" || userData.isPro === true;
        if (!isPro) return;

        // 상대방(고객) uid
        const customerUid = participants.find((uid) => uid !== senderId);
        if (!customerUid) return;

        // 해당 방의 메시지를 최신순으로 조회 (현재 메시지 이전)
        const messagesRef = db.collection("chatRooms").doc(roomId).collection("messages");
        const recentMsgs = await messagesRef
            .orderBy("createdAt", "desc")
            .limit(20)
            .get();

        const msgs = [];
        recentMsgs.forEach((d) => {
            if (d.id !== event.params.messageId) {
                msgs.push({ id: d.id, ...d.data() });
            }
        });

        // 직전 메시지가 프로 메시지면 연속 메시지 → 무시
        if (msgs.length > 0 && msgs[0].senderId === senderId) return;

        // 직전 고객 메시지 찾기 (프로가 아닌 첫 메시지)
        let lastCustomerMsg = null;
        for (const m of msgs) {
            if (m.senderId === customerUid && m.createdAt) {
                lastCustomerMsg = m;
                break;
            }
        }
        if (!lastCustomerMsg) return;

        // 응답 시간 계산 (초)
        const proTime = msg.createdAt.toDate ? msg.createdAt.toDate() : new Date(msg.createdAt);
        const custTime = lastCustomerMsg.createdAt.toDate
            ? lastCustomerMsg.createdAt.toDate()
            : new Date(lastCustomerMsg.createdAt);
        const responseTimeSec = Math.floor((proTime - custTime) / 1000);
        if (responseTimeSec < 0) return;

        // users/{proUid} 업데이트
        const proRef = db.collection("users").doc(senderId);
        await db.runTransaction(async (tx) => {
            const proSnap = await tx.get(proRef);
            const proData = proSnap.data() || {};
            const newSum = (proData.responseTimeSum || 0) + responseTimeSec;
            const newCount = (proData.responseCount || 0) + 1;
            const newAvg = Math.round(newSum / newCount);
            tx.update(proRef, {
                responseTimeSum: admin.firestore.FieldValue.increment(responseTimeSec),
                responseCount: admin.firestore.FieldValue.increment(1),
                avgResponseTime: newAvg,
            });
        });
    }
);

// ─── 3. 채팅 메시지 알림 ───
exports.onChatMessageCreated = onDocumentCreated(
    { document: "chatRooms/{roomId}/messages/{messageId}", region: "asia-northeast3" },
    async (event) => {
        const snap = event.data;
        if (!snap) return;

        const msg = snap.data();
        const roomId = event.params.roomId;
        const senderId = msg.senderId;
        const senderName = msg.senderName || "알 수 없음";

        // (점검 C9) 시스템 메시지(상태 변경·결제 완료·작업 완료 안내 — ChatService.sendSystemMessage)는 채팅 푸시를 보내지 않는다.
        // 상태 변경은 onOrderUpdated 가 따로 알리므로, 여기서도 보내면 같은 일로 두 번 울리고 바꾼 본인에게도 간다.
        if (senderId === "system") return;

        // 채팅방 참여자 조회
        const roomDoc = await db.collection("chatRooms").doc(roomId).get();
        if (!roomDoc.exists) return;

        const room = roomDoc.data();
        const actorUid = msg.actorUid || null; // 메시지를 일으킨 사람이 따로 적혀 있으면 그 사람도 뺀다
        const targetUids = (room.participants || []).filter((uid) => uid !== senderId && (!actorUid || uid !== actorUid));
        if (targetUids.length === 0) return;

        // 메시지 본문 결정
        let body;
        if (msg.type === "image") {
            body = "사진을 보냈습니다";
        } else if (msg.type === "file") {
            body = `파일: ${msg.fileName || "파일"}`;
        } else if (msg.type === "schedule") {
            body = `일정: ${msg.schedule?.title || "일정 공유"}`;
        } else {
            body = (msg.text || "").substring(0, 100) || "새 메시지";
        }

        await createNotification(
            "chat",
            senderName,
            body,
            targetUids,
            { roomId, senderId }
        );
    }
);

// ─── 앱 업데이트 알림 (모든 사용자에게 푸시) ───
exports.onAppUpdate = onDocumentCreated(
    { document: "app_updates/{updateId}", region: "asia-northeast3" },
    async (event) => {
        const snap = event.data;
        if (!snap) return;

        const data = snap.data();
        const version = data.version || "";
        const content = data.content || "";

        // 모든 fcmTokens에서 고유 uid 수집
        const tokenSnap = await db.collection("fcmTokens").get();
        const uidSet = new Set();
        tokenSnap.forEach((doc) => {
            const uid = doc.data().uid;
            if (uid) uidSet.add(uid);
        });

        const targetUids = [...uidSet];
        if (targetUids.length === 0) return;

        await createNotification(
            "update",
            `홈프로 v${version} 업데이트`,
            content || "새로운 버전이 출시되었습니다",
            targetUids,
            { version, updateId: event.params.updateId }
        );
    }
);

/* ─── 테스트 시드/정리 함수 (functions/seed.js) ─── */
// ─── 전화번호 인증 (서버 발급/검증) ───
const phoneAuthFns = require("./phoneAuth");
exports.requestPhoneCode = phoneAuthFns.requestPhoneCode;
exports.verifyPhoneCode = phoneAuthFns.verifyPhoneCode;
exports.linkPhoneToAccount = phoneAuthFns.linkPhoneToAccount;
exports.findAccountByPhone = phoneAuthFns.findAccountByPhone;
exports.resetPasswordWithPhone = phoneAuthFns.resetPasswordWithPhone;

// ─── AI 견적 (Vertex AI, 서버 호출) ───
exports.aiEstimate = require("./aiEstimate").aiEstimate;

const seedFns = require("./seed");
// (점검 B1) cleanAllTestData(컬렉션 통째 + Auth 회원 전부 삭제)는 공개된 시드 비밀값 하나로 불릴 수 있어 배포에서 뺀다.
//   함수 본문은 seed.js 에 남겨 둔다 — 꼭 필요하면 에뮬레이터에서만 잠깐 export 해서 쓴다.
//   배포된 옛 함수를 지우는 대신 같은 이름으로 "막힘" 응답만 두어, 누가 불러도 아무것도 지우지 못하게 한다 (10/25).
exports.cleanAllTestData = onRequest({ region: "asia-northeast3" }, (req, res) => {
    res.status(410).json({ ok: false, error: "disabled" });
});
exports.seedTestData = seedFns.seedTestData;
exports.getSeedLoginToken = seedFns.getSeedLoginToken; // seed_ 계정 전용 (seed.js SEED_UID_RE)

// ─── 토스 결제(보험·구독) + 보험 스케줄·트리거 (functions/tossPay.js · functions/insurance.js) ───
const tossPayFns = require("./tossPay");
exports.tossPrepare = tossPayFns.tossPrepare;
exports.tossConfirm = tossPayFns.tossConfirm;
exports.tossBillingIssue = tossPayFns.tossBillingIssue;
exports.tossBillingCancel = tossPayFns.tossBillingCancel;

// ─── 결제 링크(/pg/:id) 카드 결제 — 로그인 없이 여는 화면이라 따로 둔다 (functions/payLink.js) ───
const payLinkFns = require("./payLink");
exports.payLinkPrepare = payLinkFns.payLinkPrepare;
exports.payLinkConfirm = payLinkFns.payLinkConfirm;
exports.payLinkSend = payLinkFns.payLinkSend; // 사업자도구 결제링크 문자 발송 (대표 리뷰 11/28)

const insuranceFns = require("./insurance");
exports.insuranceMonthlyCharge = insuranceFns.insuranceMonthlyCharge;
exports.insuranceExpireSweep = insuranceFns.insuranceExpireSweep;
exports.subscriptionAutoCharge = insuranceFns.subscriptionAutoCharge;
exports.subscriptionExpireSweep = insuranceFns.subscriptionExpireSweep;
exports.onInsuranceClaimCreated = insuranceFns.onInsuranceClaimCreated;

// ─── 공개 '최근 오더' 목록 + RSS (대표 리뷰 11/13) — tryhomepro.com/recent-orders ───
exports.publicOrders = require("./publicOrders").publicOrders;
