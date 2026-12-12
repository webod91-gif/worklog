// 저장 방식·Google 연결·백업을 다루는 앱 제어부. CLAUDE.md 8장·17.1장.
// 화면(main.js)은 이 모듈의 함수만 부르고, 어떤 저장 방식인지는 몰라도 된다.
import * as idb from "./storage/idb.js?v=60";
import { cache, prefs as prefStore, LocalAdapter } from "./storage/local.js?v=60";
import { DriveAdapter } from "./storage/gdrive.js?v=60";
import { SyncEngine } from "./storage/sync.js?v=60";
import * as auth from "./storage/auth.js?v=60";
import { emptyData, migrate, validateBackup } from "./core/schema.js?v=60";
import { mergeData } from "./core/merge.js?v=60";
import { snapshotId, replaceAuthoritative, hasContent } from "./core/backup.js?v=60";
import { todayStr, weekIdOf } from "./core/dates.js?v=60";
import { el, dialog, confirmDialog, toast, downloadText, pickFile } from "./ui/dom.js?v=60";

const DAY = 86400000;
const hooks = { onData: () => {}, onStatus: () => {}, canApply: () => true, onReset: () => {} };
export function setHooks(h) { Object.assign(hooks, h); }

/** mode: null(첫 실행) | "local" | "gdrive" | "sample" */
export const ctl = { mode: null, email: "", device: "", status: { kind: "local" }, engine: null, idbOk: true, prefs: {} };

let prefs = {};
async function savePrefs(patch) {
  prefs = { ...prefs, ...patch };
  ctl.prefs = prefs;
  ctl.email = prefs.email || "";
  ctl.device = prefs.device || "";
  if (ctl.engine) ctl.engine.device = ctl.device;
  await prefStore.save(prefs);
}

export function guessDevice() {
  const ua = navigator.userAgent || "";
  if (/iPhone/.test(ua)) return "아이폰";
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return "아이패드";
  if (/Macintosh/.test(ua)) return "맥";
  if (/Windows/.test(ua)) return "윈도우 PC";
  if (/Android/.test(ua)) return "안드로이드";
  return "이 기기";
}

const thisWeek = () => weekIdOf(todayStr());
/** 첫 실행 데이터: 비어 있고 이번 주 주차만 있다(5.2). */
export function freshData() {
  const d = emptyData(new Date().toISOString(), prefs.device || "");
  d.weeks = [thisWeek()];
  return d;
}
function ensureWeeks(d) {
  if (!d.weeks || d.weeks.length === 0) d.weeks = [thisWeek()];
  return d;
}
const backupAdapter = () => (ctl.engine ? ctl.engine.adapter : new LocalAdapter());

// ── 엔진 ──
let silentFailed = false;
let refreshTimer = null;

function makeEngine(adapter) {
  return new SyncEngine({
    cache, adapter, device: prefs.device || "",
    canApply: () => hooks.canApply(),
    onApply: (d) => hooks.onData(d),
    onStatus: (s) => {
      ctl.status = s;
      if (ctl.mode === "gdrive" && s.kind === "auth" && !silentFailed) armSilent();
      hooks.onStatus(s);
    },
    beforeMigrate: (raw) => adapter.saveBackup(snapshotId(thisWeek(), "migrate"), raw),
  });
}

let wired = false;
function wireLifecycle() {
  if (wired) return;
  wired = true;
  document.addEventListener("visibilitychange", () => {
    const e = ctl.engine;
    if (!e || ctl.mode !== "gdrive") return;
    if (document.visibilityState === "hidden") { e.flush(); e.stop(); }
    else { e.start(); e.syncNow(); renewEarlyIfLow(); }
  });
  window.addEventListener("online", () => { if (ctl.mode === "gdrive") ctl.engine?.syncNow(); });
  window.addEventListener("offline", () => { if (ctl.mode === "gdrive" && ctl.engine) ctl.engine._status("pending", { offline: true }); });
}

function scheduleRefresh() {
  clearTimeout(refreshTimer);
  const ms = auth.msUntilExpiry() - 5 * 60000; // 만료 5분 전부터 다음 조작 때 조용히 재발급
  refreshTimer = setTimeout(() => {
    if (ctl.mode === "gdrive") { silentFailed = false; armSilent(); }
  }, Math.max(ms, 10000));
}

/**
 * 앱을 열거나 다시 화면으로 돌아왔을 때 출입증이 30분도 안 남았으면, 그 첫 터치에 미리 새로 받는다.
 * Google 창이 잠깐 뜨는 순간을 '업무 도중'이 아니라 '앱을 연 직후'로 모으기 위해서다.
 * (서버 없이 쓰는 Google 로그인은 1시간마다 창을 거쳐야만 새 출입증을 받을 수 있다)
 */
const EARLY_RENEW_MS = 30 * 60000;
function renewEarlyIfLow() {
  if (ctl.mode !== "gdrive" || !auth.getTokenForAccount(prefs.email)) return; // 출입증이 없으면 원래대로 첫 터치에 연결
  if (auth.msUntilExpiry() >= EARLY_RENEW_MS) return;
  // Google 창이 열렸다 닫히면 앱이 다시 화면에 나타나는데, 그 응답(새 출입증)이 도착하기 전이라
  // 여기서 또 갱신을 걸면 다음 터치마다 창이 반복해서 뜬다. 방금 시도했으면 건너뛴다.
  if (Date.now() - lastSilentAt < SILENT_GAP_MS) return;
  silentFailed = false;
  armSilent();
}

// ── 조용한 재연결: 정말 필요할 때만, 잦지 않게 ──
const SILENT_GAP_MS = 2 * 60000;
let lastSilentAt = 0;
let silentRetryT = 0;
function needsRenewal() {
  if (ctl.mode !== "gdrive") return false;
  return !auth.getTokenForAccount(prefs.email) || auth.msUntilExpiry() < EARLY_RENEW_MS;
}
function silentReconnect() {
  if (!needsRenewal()) return; // 그사이 새 출입증이 도착했으면 창을 열지 않는다
  const wait = SILENT_GAP_MS - (Date.now() - lastSilentAt);
  if (wait > 0) { // 방금 시도했다: 쉬었다가 다음 터치를 기다린다
    clearTimeout(silentRetryT);
    silentRetryT = setTimeout(() => { if (needsRenewal() && !silentFailed) armSilent(); }, wait);
    return;
  }
  lastSilentAt = Date.now();
  reconnect({ silent: true });
}
function armSilent() { auth.armSilentReconnect(silentReconnect); }

// ── 시작 ──
/** 저장된 설정으로 앱을 연다. 첫 실행이면 null. */
export async function boot() {
  ctl.idbOk = await idb.ready();
  prefs = await prefStore.load();
  await savePrefs(prefs.device ? {} : { device: guessDevice() });
  if (!prefs.mode) return null;
  ctl.mode = prefs.mode;
  ctl.engine = makeEngine(prefs.mode === "gdrive" ? new DriveAdapter(prefs.email) : new LocalAdapter());
  let data = await ctl.engine.init();
  if (!data) { data = freshData(); ctl.engine.data = data; await ctl.engine.commit(); }
  else if (!data.weeks.length) { ensureWeeks(data); await ctl.engine.commit(); }
  if (prefs.mode === "gdrive") {
    auth.loadGis().catch(() => {});
    wireLifecycle();
    ctl.engine.start();
    if (auth.getTokenForAccount(prefs.email)) {
      // 보관해 둔 출입증이 아직 유효하면 Google 창 없이 바로 동기화한다
      scheduleRefresh();
      renewEarlyIfLow();
      if (!ctl.engine.meta.remoteMissing) ctl.engine.syncNow().then(() => weeklySnapshot()).catch(() => {});
    } else {
      if (auth.getToken()) auth.clearToken(); // 다른 계정의 토큰은 쓰지 않는다
      if (!ctl.engine.meta.remoteMissing) ctl.engine._status("auth", { waiting: true }); // 첫 조작 때 조용히 연결
    }
  } else {
    weeklySnapshot();
  }
  return data;
}

export async function startLocal() {
  await savePrefs({ mode: "local", email: "", localSince: new Date().toISOString() });
  ctl.mode = "local";
  ctl.engine = makeEngine(new LocalAdapter());
  ctl.engine.data = freshData();
  await ctl.engine.commit();
  weeklySnapshot();
  return ctl.engine.data;
}

export function startSample(sample) {
  ctl.mode = "sample";
  ctl.engine = null;
  return JSON.parse(JSON.stringify(sample));
}
export function endSample() { ctl.mode = null; hooks.onReset(); }

/** 화면에서 데이터를 바꾼 뒤 호출 */
export function commit() {
  if (ctl.engine && ctl.mode !== "sample") return ctl.engine.commit();
}
export function syncNow() { return ctl.engine?.syncNow(); }

// ── Google 연결 ──
// 팝업은 클릭 처리 중에만 열 수 있으므로, 아래 함수들은 클릭 핸들러에서 "바로" 불러야 한다.
function tokenFromClick({ consent = false } = {}) {
  if (!auth.gisReady()) {
    auth.loadGis().catch(() => {});
    return Promise.reject(new auth.AuthError("notready", "Google 로그인 준비 중입니다. 잠시 후 다시 눌러 주세요."));
  }
  auth.disarmSilentReconnect();
  return auth.requestToken({ prompt: consent ? "consent" : "", hint: prefs.email || "" });
}
export function preloadGoogle() { return auth.loadGis().catch(() => {}); }

/** 연결이 끊겼을 때 다시 연결(8.1). silent: 첫 조작 때 자동 시도 */
export function reconnect({ silent = false, consent = false } = {}) {
  const p = tokenFromClick({ consent });
  if (ctl.engine) ctl.engine._status("saving", { connecting: true });
  return p.then(async () => {
    silentFailed = false;
    auth.disarmSilentReconnect(); // 새 출입증을 받았으니 걸어 둔 갱신은 거둔다(다음 터치에 창이 또 뜨지 않게)
    const email = await auth.fetchEmail();
    if (email !== prefs.email) return switchAccount(email);
    await savePrefs({ email });
    scheduleRefresh();
    if (ctl.engine.meta.remoteMissing) {
      ctl.engine.showRemoteMissing();
      if (!silent) toast("Google에 연결했습니다. 드라이브 기록이 없어 자동 동기화는 멈춘 상태입니다.");
      return;
    }
    await ctl.engine.syncNow();
    weeklySnapshot();
  }).catch((e) => authFailed(e, { silent, retry: (o) => reconnect(o) }));
}

function authFailed(e, { silent = false, retry } = {}) {
  // 첫 탭이 Google 로그인 스크립트 준비 전이었으면 실패로 보지 않고, 준비되면 다음 탭을 다시 기다린다.
  if (silent && e && e.code === "notready") {
    lastSilentAt = 0; // 창을 열지 못했으니 시도로 치지 않는다
    auth.loadGis().then(() => { if (ctl.mode === "gdrive" && !auth.getToken()) armSilent(); }).catch(() => {});
    if (ctl.engine && ctl.mode === "gdrive") ctl.engine._status("auth", { waiting: true });
    return;
  }
  if (silent) { silentFailed = true; auth.disarmSilentReconnect(); }
  if (ctl.engine && ctl.mode === "gdrive") {
    if (ctl.engine.meta.remoteMissing) ctl.engine.showRemoteMissing();
    else ctl.engine._status("auth");
  }
  const code = e && e.code;
  if (code === "scope") return scopeDialog(retry);
  if (silent || code === "closed" || code === "denied") return;
  if (code === "popup") return popupDialog();
  if (code === "notready") return toast(e.message);
  if (e && e.name === "NewerSchemaError") return dialog({ title: "앱 업데이트가 필요합니다", body: e.message });
  if (code === "offline") return toast("인터넷에 연결되어 있지 않습니다. 연결 후 다시 시도하세요.");
  if (code === "quota") return dialog({ title: "Google 드라이브 저장 공간이 부족합니다", body: "드라이브의 필요 없는 파일을 지우거나 저장 공간을 늘린 뒤 다시 시도하세요." });
  return toast("Google에 연결하지 못했습니다. 잠시 후 다시 시도하세요.");
}

function scopeDialog(retry) {
  return dialog({
    title: "드라이브 저장 권한이 필요합니다",
    body: "Google 동의 화면에서 'Google Drive에서 이 앱의 구성 데이터 보기 및 관리' 항목에 체크해야 기록을 저장할 수 있습니다.\n[다시 연결]을 누르고 그 항목을 켠 뒤 [계속]을 누르세요.",
    actions: [
      { label: "나중에", value: false },
      { label: "다시 연결", value: true, primary: true, attrs: { "data-auth": "" }, onClick: () => retry && retry({ consent: true }) },
    ],
  });
}

function popupDialog() {
  const ua = navigator.userAgent || "";
  const ios = /iPhone|iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const safari = /Safari/.test(ua) && !/Chrome|Edg\//.test(ua);
  const how = ios ? "아이폰·아이패드: 설정 앱 → Safari → '팝업 차단'을 끈 뒤 다시 누르세요."
    : safari ? "Safari: 메뉴 막대의 Safari → 설정 → 웹사이트 → 팝업 윈도우에서 이 사이트를 '허용'으로 바꾼 뒤 다시 누르세요."
    : "Chrome·Edge: 주소창 오른쪽의 팝업 차단 아이콘을 눌러 '항상 허용'을 고른 뒤 다시 누르세요.";
  return dialog({ title: "로그인 창이 차단되었습니다", body: "Google 로그인은 작은 창(팝업)으로 열립니다.\n" + how });
}

/** 연결된 계정에 드라이브 데이터를 연다. localData가 있으면 합칠지 묻는다(17.1). */
async function openDrive(email, localData) {
  const previous = ctl.engine;
  const adapter = new DriveAdapter(email);
  const raw = await adapter.load();
  const remote = raw ? migrate(raw) : null;
  let data;
  if (!remote) {
    if (localData && hasContent(localData)) {
      const proceed = await confirmDialog("새 드라이브 기록을 만들까요?", "드라이브에 기록이 없습니다. 이전에 삭제된 기록일 수도 있습니다. 이 기기의 기록을 새로 올리려는 경우에만 계속하세요.", "새로 올리기");
      if (!proceed) return false;
    }
    adapter.allowInitialCreate();
    data = localData || freshData();
  }
  else if (localData && hasContent(localData) && hasContent(remote)) {
    const choice = await dialog({
      title: "드라이브에 이미 기록이 있습니다",
      body: [
        el("p", { text: `${email} 계정의 드라이브 기록과 이 기기의 기록을 어떻게 할까요?` }),
        el("ul", { class: "dlg-list" },
          el("li", { text: "합치기: 양쪽 기록을 모두 남깁니다." }),
          el("li", { text: "드라이브 데이터 사용: 이 기기 기록 대신 드라이브 기록을 씁니다." }),
          el("li", { text: "이 기기 데이터 사용: 드라이브 기록을 이 기기 기록으로 바꿉니다." })),
      ],
      actions: [
        { label: "취소", value: null },
        { label: "이 기기 데이터 사용", value: "local" },
        { label: "드라이브 데이터 사용", value: "drive" },
        { label: "합치기 (권장)", value: "merge", primary: true },
      ],
    });
    if (!choice) return false;
    const now = new Date().toISOString();
    data = choice === "merge" ? mergeData(localData, remote) : choice === "drive" ? remote : replaceAuthoritative(remote, localData, now);
  } else data = localData && hasContent(localData) ? mergeData(localData, remote) : remote;
  ensureWeeks(data);

  if (previous !== ctl.engine || !auth.getTokenForAccount(email)) throw new auth.AuthError("other", "연결 상태가 바뀌었습니다. 다시 시도하세요.");
  const changingAccount = ctl.mode === "gdrive" && prefs.email !== email;
  if (previous) await previous.dispose();
  // 새 계정 확인·읽기 성공 후에만 기존 캐시를 비운다.
  // 새 계정 설정이 먼저 기록되어 이전 계정 캐시를 읽는 일을 막는다.
  if (changingAccount) await cache.clearData();
  await savePrefs({ mode: "gdrive", email });
  ctl.mode = "gdrive";
  ctl.engine = makeEngine(adapter);
  ctl.engine.data = data;
  ctl.engine.meta = { lastVersion: null, remoteFileId: adapter.fileId, remoteMissing: false, pendingCreate: !adapter.fileId, dirty: true, lastSyncAt: null };
  hooks.onData(data);
  await ctl.engine.commit();
  wireLifecycle();
  ctl.engine.start();
  scheduleRefresh();
  snapDone = null;
  // 첫 동기화는 기다리지 않는다: 읽어 온 기록으로 바로 화면을 연다(로그인 뒤 시작 화면이 한참 남아 있지 않게).
  // 저장·재시도는 동기화 엔진이 이어서 하고, 상태는 동기화 표시에 나온다.
  ctl.engine.syncNow().then(() => weeklySnapshot()).catch(() => {});
  return true;
}

/** 첫 화면 [Google 계정으로 시작]. onStep("load"): 로그인 창이 닫히고 드라이브를 읽기 시작할 때 */
export function startGoogle({ consent = false, onStep = () => {} } = {}) {
  return tokenFromClick({ consent }).then(async () => {
    onStep("load");
    const email = await auth.fetchEmail();
    return openDrive(email, null);
  }).catch((e) => { authFailed(e, { retry: (o) => startGoogle({ ...o, onStep }) }); return false; });
}

/** 설정 [Google 드라이브로 전환] — 이 기기 기록을 드라이브로 올린다 */
export function switchToGoogle({ consent = false } = {}) {
  return tokenFromClick({ consent }).then(async () => {
    const email = await auth.fetchEmail();
    const ok = await openDrive(email, ctl.engine.data);
    if (ok) toast("Google 드라이브로 전환했습니다");
    else auth.clearToken();
    return ok;
  }).catch((e) => { authFailed(e, { retry: (o) => switchToGoogle(o) }); return false; });
}

/** 다른 계정으로 로그인한 경우: 섞지 않고 캐시를 비운 뒤 새 계정 데이터를 받는다(17.1) */
async function switchAccount(email) {
  const dirty = ctl.engine && ctl.engine.meta.dirty;
  const actions = [{ label: "취소", value: null }];
  if (dirty) actions.push({ label: "JSON 내보내고 계속", value: "export" });
  actions.push({ label: "계속", value: "go", primary: !dirty, danger: !!dirty });
  const c = await dialog({
    title: "다른 Google 계정으로 연결되었습니다",
    body: `이 기기에는 ${prefs.email} 계정의 기록이 있습니다. ${email} 계정으로 바꾸면 이 기기의 기록을 비우고 새 계정의 기록을 불러옵니다.` +
      (dirty ? "\n아직 드라이브에 저장되지 않은 변경이 있습니다. 먼저 JSON으로 내보내 두는 것을 권합니다." : ""),
    actions,
  });
  if (!c) { auth.clearToken(); ctl.engine._status("auth"); return; }
  if (c === "export") exportJson(ctl.engine.data);
  // 새 계정 읽기가 실패하면 기존 로컬 기록을 지우지 않는다.
  await openDrive(email, null);
  toast(`${email} 계정으로 바꿨습니다`);
}

/** 설정 [이 기기에만 저장으로 전환] */
export async function switchToLocal() {
  const dirty = ctl.engine.meta.dirty;
  const ok = await confirmDialog("이 기기에만 저장으로 전환할까요?",
    "Google 연결을 끊고 지금 기록을 이 기기에만 저장합니다. 드라이브에 저장된 기록은 지우지 않습니다." +
    (dirty ? "\n드라이브에 아직 저장되지 않은 변경은 이 기기에만 남습니다." : ""), "전환");
  if (!ok) return false;
  const data = ctl.engine.data;
  await ctl.engine.dispose();
  auth.disarmSilentReconnect();
  auth.clearToken();
  clearTimeout(refreshTimer);
  await savePrefs({ mode: "local", email: "", localSince: new Date().toISOString() });
  ctl.mode = "local";
  ctl.engine = makeEngine(new LocalAdapter());
  ctl.engine.data = data;
  ctl.engine.meta = { lastVersion: null, dirty: false, lastSyncAt: null };
  await ctl.engine.commit();
  hooks.onData(data);
  snapDone = null;
  weeklySnapshot();
  toast("이 기기에만 저장으로 전환했습니다");
  return true;
}

async function resetAll({ revoke }) {
  if (ctl.engine) await ctl.engine.dispose();
  ctl.engine = null;
  auth.disarmSilentReconnect();
  clearTimeout(refreshTimer);
  if (revoke) await auth.revoke(); else auth.clearToken();
  const device = prefs.device;
  await cache.clearAll();
  prefs = {};
  await savePrefs({ device });
  ctl.mode = null;
  snapDone = null;
  hooks.onReset();
}

/** 설정 [연결 해제]: 연결을 끊고 이 기기 캐시를 지운다. 드라이브 데이터는 유지(7.4) */
export async function disconnect() {
  const dirty = ctl.engine && ctl.engine.meta.dirty;
  const actions = [{ label: "취소", value: null }];
  if (dirty) actions.push({ label: "JSON 내보내고 해제", value: "export" });
  actions.push({ label: "연결 해제", value: "go", danger: true });
  const c = await dialog({
    title: "Google 연결을 해제할까요?",
    body: "이 기기에서 Google 연결을 끊고, 이 기기에 남아 있는 기록 사본을 지웁니다. 드라이브의 기록은 그대로 남아 다시 연결하면 불러올 수 있습니다." +
      (dirty ? "\n아직 드라이브에 저장되지 않은 변경이 있습니다. 해제하면 이 변경은 사라집니다." : ""),
    actions,
  });
  if (!c) return;
  if (c === "export") exportJson(ctl.engine.data);
  await resetAll({ revoke: true });
  toast("Google 연결을 해제했습니다");
}

/** 설정 [데이터 완전 삭제]: 두 번 확인(7.4) */
export async function wipeAll() {
  const drive = ctl.mode === "gdrive";
  const first = await confirmDialog("데이터를 완전히 삭제할까요?",
    drive ? "Google 드라이브에 저장된 이 앱의 기록과 주간 백업, 이 기기의 기록을 모두 삭제합니다. 삭제한 기록은 되돌릴 수 없습니다."
      : "이 기기에 저장된 기록과 주간 백업을 모두 삭제합니다. 삭제한 기록은 되돌릴 수 없습니다.",
    "계속", { danger: true });
  if (!first) return;
  const second = await confirmDialog("정말 삭제할까요?", "마지막 확인입니다. 필요한 기록은 먼저 JSON으로 내보내 두세요.", "영구 삭제", { danger: true });
  if (!second) return;
  if (drive) {
    const engine = ctl.engine;
    if (!auth.getTokenForAccount(prefs.email)) {
      await dialog({ title: "Google 연결이 필요합니다", body: "드라이브의 기록을 지우려면 먼저 [Google 다시 연결]로 연결한 뒤 다시 시도하세요." });
      return;
    }
    try {
      await engine.holdRemote();
      if (engine !== ctl.engine) return;
      await engine.adapter.deleteAll();
    } catch (_) {
      await dialog({ title: "삭제가 완료되지 않았습니다", body: "일부 드라이브 기록은 이미 삭제되었을 수 있습니다. 자동 동기화를 중단했으며 이 기기의 기록은 남겨 두었습니다. 연결 상태를 확인한 뒤 다시 삭제하세요." });
      return;
    }
    if (engine !== ctl.engine) return;
  }
  await resetAll({ revoke: drive });
  await dialog({
    title: "삭제했습니다",
    body: drive ? "Google 계정 관리 → 보안 → '타사 앱 및 서비스'(연결된 앱)에서 이 앱에 준 권한도 직접 삭제할 수 있습니다." : "이 기기의 기록을 모두 지웠습니다.",
  });
}

// ── 백업 (8.7) ──
let snapDone = null;
/** 이번 주 스냅샷이 없으면 만든다. 연결 전이면 다음 기회에. */
export async function weeklySnapshot(weekId = thisWeek()) {
  if (!ctl.engine || ctl.engine.meta.remoteMissing || ctl.mode === "sample" || snapDone === weekId) return;
  try {
    const engine = ctl.engine;
    const ad = engine.adapter;
    const list = await ad.listBackups();
    if (engine !== ctl.engine || engine.disposed || engine.meta.remoteMissing) return;
    if (!list.some((b) => b.id === weekId)) await ad.saveBackup(weekId, engine.data);
    if (engine === ctl.engine && !engine.disposed) snapDone = weekId;
  } catch (_) { /* 다음 연결 때 다시 시도 */ }
}
/** 새 주차를 만들 때 스냅샷 */
export function snapshotNewWeek(weekId) {
  if (!ctl.engine || ctl.engine.meta.remoteMissing || ctl.mode === "sample") return;
  backupAdapter().saveBackup(weekId, ctl.engine.data).catch(() => {});
}

export function listBackups() { return backupAdapter().listBackups(); }

export async function restoreBackup(id, label) {
  const engine = ctl.engine;
  const ok = await confirmDialog("이 시점으로 복원할까요?",
    `${label} 상태로 되돌립니다. 지금 기록은 복원 전에 백업으로 한 번 더 저장되므로 다시 되돌릴 수 있습니다.`, "복원");
  if (!ok || !engine || engine !== ctl.engine || engine.disposed || engine.meta.remoteMissing) return false;
  try {
    const ad = engine.adapter;
    const cur = engine.data;
    const restored = validateBackup(await ad.restoreBackup(id));
    await ad.saveBackup(snapshotId(thisWeek(), "restore"), cur);
    if (engine !== ctl.engine || engine.disposed || engine.meta.remoteMissing) return false;
    await engine.replaceData(replaceAuthoritative(cur, restored, new Date().toISOString()));
    engine.syncNow();
    toast("복원했습니다");
    return true;
  } catch (e) {
    authFailed(e, {});
    if (!e || !e.code) await dialog({ title: "복원하지 못했습니다", body: String(e && e.message || e) });
    return false;
  }
}

// ── JSON 내보내기·가져오기 ──
export function exportJson(data) {
  if (!data) return;
  downloadText(`worklog-${todayStr()}.json`, JSON.stringify(data, null, 2));
  if (ctl.mode !== "sample") savePrefs({ lastExportAt: new Date().toISOString(), snoozeUntil: null });
  toast("JSON 파일로 내보냈습니다");
}

export async function importJson() {
  const engine = ctl.engine;
  const file = await pickFile("application/json,.json");
  if (!file) return false;
  let incoming;
  try { incoming = validateBackup(JSON.parse(await file.text())); }
  catch (e) {
    await dialog({ title: "가져올 수 없는 파일입니다", body: e && e.name === "NewerSchemaError" ? e.message : "이 앱에서 내보낸 JSON 파일인지 확인하세요." });
    return false;
  }
  const n = incoming.tasks.filter((t) => !t.deleted).length;
  const m = Object.values(incoming.notes).filter((x) => !x.deleted).length;
  const ok = await confirmDialog("이 파일로 바꿀까요?",
    `${file.name}\n업무 ${n}개, 회의·연수 메모 ${m}개가 들어 있습니다.\n지금 기록을 이 파일 내용으로 바꿉니다. 바꾸기 전 지금 기록은 백업으로 저장됩니다.`, "가져오기");
  if (!ok || !engine || engine !== ctl.engine || engine.disposed || engine.meta.remoteMissing) return false;
  try { await engine.adapter.saveBackup(snapshotId(thisWeek(), "import"), engine.data); }
  catch (_) {
    await dialog({ title: "백업을 저장하지 못했습니다", body: "현재 기록을 보호하기 위해 가져오기를 중단했습니다. 연결과 저장 상태를 확인한 뒤 다시 시도하세요." });
    return false;
  }
  if (engine !== ctl.engine || engine.disposed || engine.meta.remoteMissing) return false;
  await engine.replaceData(replaceAuthoritative(engine.data, incoming, new Date().toISOString()));
  engine.syncNow();
  toast("가져왔습니다");
  return true;
}

// ── 이 기기 설정 ──
export function setDeviceName(name) { return savePrefs({ device: (name || "").trim() || guessDevice() }); }

/** 이 기기에만 저장 모드: 7일마다 JSON 백업 권유(17.1) */
export function backupReminderDue(data) {
  if (ctl.mode !== "local" || !hasContent(data)) return false;
  const now = Date.now();
  if (prefs.snoozeUntil && Date.parse(prefs.snoozeUntil) > now) return false;
  const since = Date.parse(prefs.lastExportAt || prefs.localSince || "") || now;
  return now - since > 7 * DAY;
}
export function snoozeBackupReminder() { return savePrefs({ snoozeUntil: new Date(Date.now() + 7 * DAY).toISOString() }); }

// ── 동기화 상태 문구 (7.1) ──
export function syncLabel(s = ctl.status) {
  const hhmm = (iso) => { if (!iso) return ""; const d = new Date(iso); return `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`; };
  if (ctl.mode === "sample") return { text: "샘플 둘러보기 중", tone: "muted" };
  if (s.kind === "error") return { text: "⚠ 동기화 오류", tone: "seal", clickable: true };
  if (ctl.mode === "local") return { text: "이 기기에만 저장 중", tone: "muted" };
  switch (s.kind) {
    case "synced": return { text: `✓ 동기화됨 ${hhmm(s.at)}`.trim(), tone: "ok" };
    case "saving": return { text: s.connecting ? "↻ 연결 중…" : "↻ 저장 중…", tone: "muted" };
    case "pending": return { text: s.offline ? "● 저장 대기 (오프라인)" : s.retrying ? "● 저장 대기 (재시도 중)" : "● 저장 대기", tone: "ct" };
    // 토큰은 메모리에만 두므로 앱을 열 때마다 첫 탭에서 조용히 다시 연결한다.
    // 그 자동 연결이 실패했을 때만 [Google 다시 연결] 버튼을 보인다.
    case "auth": return silentFailed
      ? { text: "● 저장 대기", tone: "ct", reconnect: true }
      : { text: "↻ 누르면 동기화", tone: "muted" };
    default: return { text: "", tone: "muted" };
  }
}
