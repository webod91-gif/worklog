// Google 로그인(GIS 토큰 방식). CLAUDE.md 8.1장.
// 접근 토큰은 이 모듈의 변수(메모리)에 두고, 계정 확인이 끝난 토큰만 만료 시각까지 이 기기에 보관한다
// (2026-12-10 사용자 결정: 아이폰 홈 화면 앱을 다시 열 때마다 Google 창이 뜨지 않게). 최대 약 1시간,
// 만료·연결 해제·계정 전환 때 지운다. 콘솔 출력 금지.
import { CONFIG } from "../config.js?v=50";

const GIS_SRC = "https://accounts.google.com/gsi/client";
const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.appdata";

let token = null;
let verifiedEmail = null;
let expiresAt = 0;
let client = null;
let pending = null; // { resolve, reject }
let gisPromise = null;

// ── 만료 시각까지 이 기기에 보관 ──
const KEEP_KEY = "worklog.gtoken";
function keep() {
  try {
    if (token && verifiedEmail && Date.now() < expiresAt) localStorage.setItem(KEEP_KEY, JSON.stringify({ t: token, e: verifiedEmail, x: expiresAt }));
  } catch (_) { /* 보관하지 못하면 메모리에만 둔다 */ }
}
function forget() { try { localStorage.removeItem(KEEP_KEY); } catch (_) {} }
(function restore() {
  try {
    const raw = localStorage.getItem(KEEP_KEY);
    if (!raw) return;
    const k = JSON.parse(raw);
    if (k && typeof k.t === "string" && typeof k.e === "string" && Number(k.x) - 60000 > Date.now()) {
      token = k.t; verifiedEmail = k.e; expiresAt = Number(k.x);
    } else forget();
  } catch (_) { forget(); }
})();

export class AuthError extends Error {
  /** code: popup(팝업 차단) | closed(창 닫음) | scope(드라이브 권한 미허용) | denied | notready | other */
  constructor(code, message) { super(message || code); this.name = "AuthError"; this.code = code; }
}

/** Google 로그인 스크립트를 한 번만 불러온다. */
export function loadGis() {
  if (gisPromise) return gisPromise;
  gisPromise = new Promise((resolve, reject) => {
    if (window.google?.accounts?.oauth2) return resolve();
    const s = document.createElement("script");
    s.src = GIS_SRC;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => { gisPromise = null; reject(new AuthError("notready", "Google 로그인 스크립트를 불러오지 못했습니다. 인터넷 연결을 확인하세요.")); };
    document.head.append(s);
  });
  return gisPromise;
}
export function gisReady() { return !!window.google?.accounts?.oauth2; }

function ensureClient() {
  if (client) return client;
  client = window.google.accounts.oauth2.initTokenClient({
    client_id: CONFIG.GOOGLE_CLIENT_ID,
    scope: CONFIG.SCOPES,
    callback: (resp) => {
      const p = pending; pending = null;
      if (!p) return;
      if (resp.error) return p.reject(new AuthError(resp.error === "access_denied" ? "denied" : "other", resp.error_description || resp.error));
      if (!window.google.accounts.oauth2.hasGrantedAllScopes(resp, DRIVE_SCOPE)) {
        return p.reject(new AuthError("scope", "드라이브 저장 권한이 허용되지 않았습니다."));
      }
      verifiedEmail = null;
      token = resp.access_token;
      expiresAt = Date.now() + (Number(resp.expires_in) || 3600) * 1000;
      p.resolve();
    },
    error_callback: (err) => {
      const p = pending; pending = null;
      if (!p) return;
      const t = err && err.type;
      if (t === "popup_failed_to_open") p.reject(new AuthError("popup", "로그인 창이 차단되었습니다."));
      else if (t === "popup_closed") p.reject(new AuthError("closed", "로그인 창이 닫혔습니다."));
      else p.reject(new AuthError("other", "로그인하지 못했습니다."));
    },
  });
  return client;
}

/**
 * 접근 토큰 요청. 팝업이 열리므로 반드시 사용자 조작(클릭·키 입력) 처리 중에 "동기적으로" 호출한다.
 * prompt: "" = 이미 허용했으면 조용히 재발급, "consent" = 동의 화면 다시 표시
 */
export function requestToken({ prompt = "", hint = "" } = {}) {
  if (!gisReady()) return Promise.reject(new AuthError("notready", "Google 로그인 준비 중입니다. 잠시 후 다시 눌러 주세요."));
  // 응답 없이 끝난 이전 요청(창 닫힘 신호 누락 등)이 다음 연결을 막지 않도록 새 요청으로 대체한다.
  // 지금 토큰은 지우지 않는다: 새 토큰이 도착하기 전까지 확인된 계정으로 계속 저장할 수 있다.
  if (pending) pending.reject(new AuthError("closed", "새 로그인 요청으로 대체되었습니다."));
  const c = ensureClient();
  const p = new Promise((resolve, reject) => { pending = { resolve, reject }; });
  const cfg = { prompt };
  if (hint) cfg.login_hint = hint;
  try { c.requestAccessToken(cfg); }
  catch (e) { pending = null; return Promise.reject(new AuthError("other", String(e && e.message || e))); }
  return p;
}

/** 유효한 토큰이 있는지(만료 1분 전부터는 없는 것으로 본다). */
export function hasToken() { return !!token && Date.now() < expiresAt - 60000; }
/** 만료까지 남은 시간(ms). 토큰이 없으면 0. */
export function msUntilExpiry() { return token ? Math.max(0, expiresAt - Date.now()) : 0; }
export function getToken() {
  if (token && !hasToken()) forget(); // 만료된 토큰은 보관함에서도 지운다
  return hasToken() && verifiedEmail ? token : null;
}
/** Drive 요청은 검증된 계정과 어댑터 계정이 일치할 때만 허용한다. */
export function getTokenForAccount(email) {
  return typeof email === "string" && email && email === verifiedEmail ? getToken() : null;
}
export function clearToken(expected) {
  if (expected !== undefined && expected !== token) return;
  token = null; expiresAt = 0; verifiedEmail = null;
  forget();
}

/** 앱의 권한을 Google에서 회수(연결 해제·데이터 삭제 때). */
export function revoke() {
  return new Promise((resolve) => {
    const t = token;
    clearToken();
    if (t && window.google?.accounts?.oauth2?.revoke) window.google.accounts.oauth2.revoke(t, () => resolve());
    else resolve();
  });
}

/** 로그인한 계정 이메일. */
export async function fetchEmail() {
  const t = hasToken() ? token : null;
  if (!t) throw new AuthError("other", "로그인이 필요합니다.");
  try {
    const res = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", { headers: { Authorization: "Bearer " + t } });
    if (!res.ok) throw new AuthError("other", "계정 정보를 읽지 못했습니다.");
    const me = await res.json();
    if (token !== t || !hasToken() || typeof me.email !== "string" || !me.email.trim() || me.email_verified !== true)
      throw new AuthError("other", "Google 계정을 확인하지 못했습니다.");
    verifiedEmail = me.email.trim();
    keep();
    return verifiedEmail;
  } catch (e) {
    clearToken(t); // 그사이 새 토큰이 왔다면 그 토큰은 지우지 않는다
    throw e;
  }
}

// ── 다음 사용자 조작 때 조용히 재연결 ──
// 팝업은 사용자 조작 직후에만 열 수 있으므로, 토큰이 필요해지면 다음 클릭·키 입력을 기다렸다가 시도한다.
// 단, 글자를 입력하는 중(입력칸 안의 키 입력·입력칸을 누르는 터치)에는 시작하지 않는다.
// Google 창이 열렸다 닫히며 포커스를 빼앗으면 아이패드·아이폰의 한/영 입력 상태가 바뀌고 조합 중인 글자가 사라지기 때문이다.
const NON_TEXT_INPUT = new Set(["button", "submit", "reset", "checkbox", "radio", "range", "color", "file", "image", "hidden"]);
export function isTextEntry(node) {
  if (!node || !node.closest) return false;
  const f = node.closest("input, textarea, select, [contenteditable=''], [contenteditable='true'], label");
  if (!f) return false;
  if (f.tagName === "LABEL") { const c = f.control; return !!c && isTextEntry(c); } // 입력칸을 감싼 이름표를 누른 경우
  if (f.tagName === "INPUT") return !NON_TEXT_INPUT.has((f.type || "text").toLowerCase());
  return true;
}
let armed = null;
export function armSilentReconnect(run) {
  disarmSilentReconnect();
  const handler = (ev) => {
    if (ev.target && ev.target.closest && ev.target.closest("[data-auth]")) return; // 연결 버튼 자체는 제외
    if (ev.type === "keydown" && (ev.key === "Escape" || ev.key === "Tab" || ev.metaKey || ev.ctrlKey)) return;
    if (ev.isComposing || isTextEntry(ev.target)) return; // 입력 중에는 다음 기회로 미룬다
    disarmSilentReconnect();
    run();
  };
  armed = handler;
  document.addEventListener("click", handler, true);
  document.addEventListener("keydown", handler, true);
}
export function disarmSilentReconnect() {
  if (!armed) return;
  document.removeEventListener("click", armed, true);
  document.removeEventListener("keydown", armed, true);
  armed = null;
}
