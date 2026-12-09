/**
 * 토스 결제창 · 카드 등록창을 다녀온 뒤 '뒤로'가 토스 화면으로 들어가지 않게 (대표 제보 12/09)
 *
 * 토스 창은 페이지를 통째로 넘기는 방식이라, 돌아온 뒤 뒤로 기록에 토스 화면이 남는다.
 * 결과 화면에서 뒤로를 누르면 이미 끝난 토스 화면("이미 종료된 세션입니다")으로 들어가 앱 화면으로 못 돌아온다.
 *
 * 처방:
 *  ① 토스로 떠나기 직전 history.length 를 적어 둔다(markPayStart).
 *  ② 결과 화면을 떠날 때 그만큼 한 번에 거슬러 올라가 토스 앞 화면으로 돌아가고(history.go(-N)),
 *     원래 가려던 주소는 적어 두었다가 그 화면이 다시 뜰 때 옮겨 준다(PayAfterRedirect).
 *  ③ 결과 화면에서는 기기 뒤로 버튼도 ②로 보낸다(usePayExit 이 막이 기록 하나를 얹어 둔다).
 * 적어 둔 값이 없거나 이상하면 예전처럼 navigate(replace) 로 간다.
 */
import { useCallback, useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";

const START_KEY = "homepro.pay.histStart";
const AFTER_KEY = "homepro.pay.after";
const FRESH_MS = 60 * 60 * 1000; // 한 시간 넘은 기록은 쓰지 않는다

const readJson = (k) => {
  try { const raw = localStorage.getItem(k); return raw ? JSON.parse(raw) : null; } catch (_) { return null; }
};
const drop = (k) => { try { localStorage.removeItem(k); } catch (_) { /* 무시 */ } };

/** 토스로 떠나기 직전에 부른다 */
export function markPayStart() {
  try { localStorage.setItem(START_KEY, JSON.stringify({ len: window.history.length, at: Date.now() })); } catch (_) { /* 무시 */ }
}

/**
 * 결과 화면에서 쓴다. 돌려준 leave(path) 로 떠난다. 기기 뒤로 버튼은 onBack 주소로 보낸다.
 * onBackPath: 뒤로 눌렀을 때 갈 주소(함수 또는 문자열)
 */
export function usePayExit(onBackPath) {
  const navigate = useNavigate();
  const leaving = useRef(false);
  const guard = useRef({ pushed: false, popped: false });
  const backRef = useRef(onBackPath);
  backRef.current = onBackPath;

  const leave = useCallback((path) => {
    if (leaving.current) return;
    leaving.current = true;
    const m = readJson(START_KEY);
    drop(START_KEY);
    const fresh = m && Number(m.len) > 0 && Date.now() - Number(m.at || 0) < FRESH_MS;
    // 지금 서 있는 칸: 막이 기록을 뒤로 눌러 빠져나온 뒤라면 끝에서 한 칸 앞
    const cur = window.history.length - 1 - (guard.current.pushed && guard.current.popped ? 1 : 0);
    const steps = fresh ? cur - (Number(m.len) - 1) : 0;
    if (steps > 0 && steps < 40) {
      try { localStorage.setItem(AFTER_KEY, JSON.stringify({ path, at: Date.now() })); } catch (_) { /* 무시 */ }
      window.history.go(-steps);
      // 같은 문서 안에서 돌아온 경우(토스가 페이지를 안 넘긴 경우)엔 문서가 안 바뀌니 여기서 옮긴다
      const onPop = () => {
        window.removeEventListener("popstate", onPop);
        setTimeout(() => {
          if (!readJson(AFTER_KEY)) return;
          drop(AFTER_KEY);
          navigate(path, { replace: true });
        }, 0);
      };
      window.addEventListener("popstate", onPop);
      return;
    }
    navigate(path, { replace: true });
  }, [navigate]);

  // 기기 뒤로 버튼 — 막이 기록을 하나 얹고, 그게 빠지면(뒤로) leave 로 보낸다
  useEffect(() => {
    if (!readJson(START_KEY)) return undefined;
    try { window.history.pushState({ ...(window.history.state || {}), payGuard: 1 }, ""); guard.current.pushed = true; } catch (_) { return undefined; }
    const onPop = () => {
      if (leaving.current) return;
      guard.current.popped = true;
      const p = typeof backRef.current === "function" ? backRef.current() : backRef.current;
      leave(p || "/MobileMain");
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [leave]);

  return leave;
}

/** 라우터 안에 하나 둔다 — 결과 화면이 history.go 로 돌아온 뒤 원래 가려던 주소로 옮긴다 */
export function PayAfterRedirect() {
  const navigate = useNavigate();
  useEffect(() => {
    const run = () => {
      const a = readJson(AFTER_KEY);
      if (!a) return;
      drop(AFTER_KEY);
      if (!a.path || Date.now() - Number(a.at || 0) > 5 * 60 * 1000) return;
      const here = `${window.location.pathname}${window.location.search}`;
      if (here !== a.path) navigate(a.path, { replace: true });
    };
    run();
    // 뒤로 캐시(bfcache)로 되살아난 문서는 효과가 다시 안 돈다 — pageshow 로도 본다
    const onShow = (e) => { if (e.persisted) run(); };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}
