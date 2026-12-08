// Phase 0 연결 테스트 로직. CSP(script-src 'self')를 지키려고 외부 파일로 둡니다.
const TEST_FILE = "worklog-conntest.json";
const CID_KEY = "worklog_test_client_id"; // 클라이언트 ID는 비밀이 아니므로 기억 허용

function input(id){ return document.getElementById(id); }

// --- config.js에서 클라이언트 ID를 불러오되, 없으면 무시 ---
let cfgScopes = "https://www.googleapis.com/auth/drive.appdata openid email";
try {
  const mod = await import("./config.js?v=22");
  if (mod?.CONFIG?.GOOGLE_CLIENT_ID) input("cid").value = mod.CONFIG.GOOGLE_CLIENT_ID;
  if (mod?.CONFIG?.SCOPES) cfgScopes = mod.CONFIG.SCOPES;
} catch (_) { /* config.js가 아직 없으면 무시 */ }

// 저장해 둔 클라이언트 ID가 있으면 채움 (config.js 값이 우선)
try {
  const saved = localStorage.getItem(CID_KEY);
  if (saved && !input("cid").value) input("cid").value = saved;
} catch (_) {}

let accessToken = null;        // 메모리에만 보관. 절대 콘솔 출력·영구 저장 금지
let tokenClient = null;
let currentClientId = null;

const btn = {
  login: input("btnLogin"), revoke: input("btnRevoke"),
  write: input("btnWrite"), read: input("btnRead"),
  list: input("btnList"), reauth: input("btnReauth"), clean: input("btnClean"),
};

// ---------- 유틸 ----------
function log(msg, kind){
  const el = document.getElementById("log");
  const line = document.createElement("div");
  const tag = document.createElement("span");
  tag.className = "tag " + (kind || "info");
  tag.textContent = kind === "ok" ? "✓" : kind === "err" ? "✕" : "·";
  line.appendChild(tag);
  line.appendChild(document.createTextNode(msg)); // textContent 사용 — innerHTML 금지
  el.appendChild(line);
  el.scrollTop = el.scrollHeight;
}
function setLoggedInUI(on){
  btn.write.disabled = btn.read.disabled = btn.list.disabled =
    btn.reauth.disabled = btn.clean.disabled = !on;
}

// ---------- GIS 로딩 대기 ----------
function waitGis(){
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    (function poll(){
      if (window.google?.accounts?.oauth2) return resolve();
      if (Date.now() - t0 > 8000) return reject(new Error("Google 로그인 스크립트를 불러오지 못했습니다(네트워크 확인)."));
      setTimeout(poll, 100);
    })();
  });
}

// ---------- 토큰 발급 (Promise 래핑) ----------
function getToken(prompt){
  return new Promise((resolve, reject) => {
    if (!tokenClient) return reject(new Error("먼저 로그인을 초기화하세요."));
    tokenClient.callback = (resp) => {
      if (resp.error) return reject(new Error(resp.error + (resp.error_description ? " — " + resp.error_description : "")));
      accessToken = resp.access_token;
      resolve(resp);
    };
    try { tokenClient.requestAccessToken({ prompt }); }
    catch (e){ reject(e); }
  });
}

// ---------- Drive/Google API 호출 (401 시 조용히 재발급 1회) ----------
async function api(path, opts = {}, { raw = false, retried = false } = {}){
  const res = await fetch("https://www.googleapis.com" + path, {
    ...opts,
    headers: { Authorization: "Bearer " + accessToken, ...(opts.headers || {}) },
  });
  if (res.status === 401 && !retried){
    log("토큰 만료(401) 감지 → 조용히 재발급 시도", "info");
    await getToken("");                      // prompt:'' = 팝업 없이 재발급
    return api(path, opts, { raw, retried: true });
  }
  if (!res.ok){
    const body = await res.text().catch(() => "");
    throw new Error(`HTTP ${res.status} ${res.statusText} ${body.slice(0,200)}`);
  }
  return raw ? res.text() : res.json();
}

async function findId(name){
  const q = encodeURIComponent(`name='${name}'`);
  const r = await api(`/drive/v3/files?spaces=appDataFolder&q=${q}&fields=files(id,name,modifiedTime)`);
  return (r.files && r.files[0]) ? r.files[0].id : null;
}

async function upsert(name, obj){
  const id = await findId(name);
  const body = JSON.stringify(obj, null, 2);
  if (id){
    const r = await api(`/upload/drive/v3/files/${id}?uploadType=media&fields=id`,
      { method: "PATCH", headers: { "Content-Type": "application/json; charset=UTF-8" }, body });
    return r.id;
  }
  const boundary = "wlbound" + Math.random().toString(16).slice(2);
  const meta = { name, parents: ["appDataFolder"], mimeType: "application/json" };
  const multipart =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
    JSON.stringify(meta) +
    `\r\n--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
    body + `\r\n--${boundary}--`;
  const r = await api(`/upload/drive/v3/files?uploadType=multipart&fields=id`,
    { method: "POST", headers: { "Content-Type": `multipart/related; boundary=${boundary}` }, body: multipart });
  return r.id;
}

async function readFile(name){
  const id = await findId(name);
  if (!id) return null;
  const txt = await api(`/drive/v3/files/${id}?alt=media`, {}, { raw: true });
  return JSON.parse(txt);
}

// ---------- 버튼 동작 ----------
function initTokenClient(clientId){
  tokenClient = window.google.accounts.oauth2.initTokenClient({
    client_id: clientId, scope: cfgScopes, callback: () => {},
  });
  currentClientId = clientId;
}

input("remember").addEventListener("click", () => {
  const v = input("cid").value.trim();
  try { localStorage.setItem(CID_KEY, v); input("cidState").textContent = "기억했습니다."; }
  catch (_) { input("cidState").textContent = "이 브라우저에서는 저장할 수 없습니다."; }
});

function revokeCurrent(){
  return new Promise((resolve) => {
    if (accessToken && window.google?.accounts?.oauth2?.revoke){
      window.google.accounts.oauth2.revoke(accessToken, () => resolve());
    } else resolve();
  });
}

async function doLogin(revokeFirst){
  const clientId = input("cid").value.trim();
  if (!clientId){ log("클라이언트 ID를 먼저 입력하세요.", "err"); return; }
  try {
    if (!tokenClient || currentClientId !== clientId) initTokenClient(clientId);
    if (revokeFirst){
      await revokeCurrent();
      accessToken = null;
      log("이전 권한을 초기화했습니다. 이번 동의 화면에서 'Google Drive' 항목을 꼭 켜 주세요.", "info");
    }
    log("로그인 창을 여는 중…", "info");
    const resp = await getToken("consent");
    const granted = resp.scope || "";
    const me = await api("/oauth2/v3/userinfo");
    const who = document.getElementById("who");
    who.textContent = "";
    const b = document.createElement("b"); b.textContent = me.email || "(이메일 확인 불가)";
    who.appendChild(document.createTextNode("로그인됨: ")); who.appendChild(b);
    log("허용된 권한: " + (granted || "(정보 없음)"), "info");

    if (!granted.includes("drive.appdata")){
      log("⚠ 드라이브(appdata) 권한이 허용되지 않았습니다.", "err");
      log("→ [권한 초기화 후 다시 로그인]을 누르고, 동의 화면에서 'Google Drive의 앱 데이터' 체크박스를 켠 뒤 [계속]을 누르세요.", "err");
      setLoggedInUI(false);
      return;
    }
    log("로그인 성공: " + (me.email || "(이메일 없음)") + " — 드라이브 권한 OK", "ok");
    setLoggedInUI(true);
  } catch (e){
    log("로그인 실패: " + e.message, "err");
    document.getElementById("who").textContent = "로그인 전";
  }
}

btn.login.addEventListener("click", () => doLogin(false));
btn.revoke.addEventListener("click", () => doLogin(true));

btn.write.addEventListener("click", async () => {
  try {
    const payload = {
      schemaVersion: 0,
      note: "한글 저장 테스트 ✅ 이모지 🟢🟡🔴",
      multiline: "첫째 줄\n둘째 줄\n셋째 줄",
      ts: new Date().toISOString(),
    };
    window.__lastPayload = payload;
    const id = await upsert(TEST_FILE, payload);
    log("저장 완료 (파일 id …" + id.slice(-6) + ")", "ok");
  } catch (e){ log("저장 실패: " + e.message, "err"); }
});

btn.read.addEventListener("click", async () => {
  try {
    const got = await readFile(TEST_FILE);
    if (!got){ log("읽을 파일이 없습니다. 먼저 ②를 실행하세요.", "err"); return; }
    const same = JSON.stringify(got) === JSON.stringify(window.__lastPayload || {});
    log("읽기 내용: " + got.note + " / " + got.multiline.replace(/\n/g, "⏎"), "info");
    if (window.__lastPayload)
      log(same ? "대조 결과: 저장한 값과 완전히 일치 (한글·이모지·줄바꿈 보존)" : "대조 결과: 값이 다릅니다(주의)", same ? "ok" : "err");
  } catch (e){ log("읽기 실패: " + e.message, "err"); }
});

btn.list.addEventListener("click", async () => {
  try {
    const r = await api(`/drive/v3/files?spaces=appDataFolder&fields=files(id,name,modifiedTime)`);
    const files = r.files || [];
    log("앱 폴더 파일 " + files.length + "개:", "info");
    files.forEach(f => log("  • " + f.name + "  (" + (f.modifiedTime || "") + ")", "info"));
    if (files.length === 0) log("  (아직 없음)", "info");
  } catch (e){ log("목록 실패: " + e.message, "err"); }
});

btn.reauth.addEventListener("click", async () => {
  try {
    accessToken = null;
    log("현재 토큰을 버렸습니다. 조용히 재발급 시도…", "info");
    await getToken("");                       // 팝업 없이
    log("재발급 성공. 읽기로 확인…", "ok");
    const got = await readFile(TEST_FILE);
    log(got ? "재연결 후 읽기 성공" : "재연결됨(테스트 파일은 없음)", "ok");
  } catch (e){
    log("조용한 재발급 실패: " + e.message + " → ① 로그인을 다시 눌러 주세요.", "err");
  }
});

btn.clean.addEventListener("click", async () => {
  try {
    const id = await findId(TEST_FILE);
    if (!id){ log("삭제할 테스트 파일이 없습니다.", "info"); return; }
    await api(`/drive/v3/files/${id}`, { method: "DELETE" }, { raw: true });
    log("테스트 파일 삭제 완료.", "ok");
  } catch (e){ log("삭제 실패: " + e.message, "err"); }
});

// ---------- 초기화 ----------
try {
  await waitGis();
  btn.login.disabled = false;
  btn.revoke.disabled = false;
  log("준비 완료. 0번에 클라이언트 ID를 넣고 ① 로그인을 누르세요.", "ok");
  log("이 페이지 주소(출처): " + location.origin, "info");
} catch (e){
  log(e.message, "err");
}
