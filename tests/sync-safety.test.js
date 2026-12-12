// 동기화 안전장치 회귀 테스트(1.7.1): 첫 연결 저장 실패 후 재시작, 동시 첫 생성, 중복 파일, 로그인 재발급.
// 가짜 Google 응답만 쓴다. 실제 계정·네트워크는 쓰지 않는다.
import { test } from "node:test";
import assert from "node:assert/strict";

const clone = (x) => (x == null ? x : JSON.parse(JSON.stringify(x)));
const EMAIL = "sync-test@example.invalid";

let gisConfig = null;
globalThis.window = { google: { accounts: { oauth2: {
  initTokenClient(c) { gisConfig = c; return { requestAccessToken() {} }; },
  hasGrantedAllScopes() { return true; },
} } } };

// 가짜 드라이브: appDataFolder의 파일들
const drive = { files: new Map(), seq: 0, failAll: false, beforeCreate: null };
const res = (d, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => clone(d), text: async () => JSON.stringify(d) });
function putFile(data) { const id = "f" + (++drive.seq); drive.files.set(id, { id, name: "worklog.json", version: 1, data: clone(data) }); return id; }
globalThis.fetch = async (url, opts = {}) => {
  if (url.includes("/userinfo")) return res({ email: EMAIL, email_verified: true });
  if (drive.failAll) return res({ error: { status: "INTERNAL" } }, 500);
  const method = opts.method || "GET";
  const path = url.split("?")[0];
  if (method === "POST") {
    if (drive.beforeCreate) { const f = drive.beforeCreate; drive.beforeCreate = null; await f(); }
    const raw = opts.body.split("\r\n\r\n")[2].split("\r\n--")[0];
    const id = putFile(JSON.parse(raw));
    return res({ id, version: 1 });
  }
  if (path.endsWith("/files")) {
    const q = decodeURIComponent((url.match(/[?&]q=([^&]*)/) || [])[1] || "");
    let list = [...drive.files.values()];
    if (q.includes("name='worklog.json'")) list = list.filter((f) => f.name === "worklog.json");
    if (q.includes("name contains 'backup-'")) list = list.filter((f) => f.name.startsWith("backup-"));
    return res({ files: list.map(({ data, ...f }) => f) });
  }
  const id = path.split("/").pop();
  const f = drive.files.get(id);
  if (!f) return res({}, 404);
  if (method === "PATCH") { f.data = JSON.parse(opts.body); f.version++; return res({ id, version: f.version }); }
  if (method === "DELETE") { drive.files.delete(id); return res(null, 204); }
  if (url.includes("alt=media")) return res(f.data);
  return res({ id, version: f.version, trashed: false });
};

const auth = await import("../js/storage/auth.js?v=61");
const { DriveAdapter } = await import("../js/storage/gdrive.js?v=61");
const { SyncEngine } = await import("../js/storage/sync.js?v=61");
const { emptyData } = await import("../js/core/schema.js?v=61");

function fakeCache() {
  const s = { data: null, meta: {} };
  return { s, loadData: async () => clone(s.data), saveData: async (d) => { s.data = clone(d); },
    loadMeta: async () => clone(s.meta), saveMeta: async (m) => { s.meta = clone(m); } };
}
function task(id) {
  return { id, type: "adhoc", title: id, memo: "", status: "todo", department: "", dueDate: null, dueHistory: [],
    waitingFor: "", waitingSince: null, sourceNoteId: null, doneWeek: null, doneDate: null,
    createdWeek: "2026-12-07", createdAt: "2026-12-10T00:00:00.000Z", updatedAt: "2026-12-10T00:00:00.000Z" };
}
/** controller.openDrive가 원격이 없을 때 만드는 엔진과 같은 상태 */
function firstConnectEngine(cache, ...taskIds) {
  const ad = new DriveAdapter(EMAIL);
  ad.allowInitialCreate();
  const e = new SyncEngine({ cache, adapter: ad });
  e.data = emptyData();
  for (const t of taskIds) e.data.tasks.push(task(t));
  e.meta = { lastVersion: null, remoteFileId: null, remoteMissing: false, pendingCreate: true, dirty: true, lastSyncAt: null };
  return e;
}
const reset = () => { drive.files.clear(); drive.failAll = false; drive.beforeCreate = null; };
const remoteTaskIds = () => [...drive.files.values()].filter((f) => f.name === "worklog.json").map((f) => f.data.tasks.map((t) => t.id).sort());

async function login() {
  const p = auth.requestToken();
  gisConfig.callback({ access_token: "tok-" + Math.random(), expires_in: 3600 });
  await p;
  await auth.fetchEmail();
}
await login();

test("첫 연결의 첫 저장이 실패한 뒤 앱을 다시 열어도 드라이브 기록을 이어서 만든다", async () => {
  reset();
  const cache = fakeCache();
  const e1 = firstConnectEngine(cache, "a");
  await e1.commit();
  drive.failAll = true;
  await e1.syncNow();
  drive.failAll = false;
  await e1.dispose();

  const e2 = new SyncEngine({ cache, adapter: new DriveAdapter(EMAIL) }); // 재시작: 메모리 상태는 사라짐
  await e2.init();
  assert.equal(await e2.syncNow(), "pushed");
  assert.equal(e2.meta.remoteMissing, false);
  assert.equal(e2.meta.pendingCreate, false);
  assert.deepEqual(remoteTaskIds(), [["a"]]);
  await e2.dispose();
});

test("명시적 첫 연결이 아닌 기기는 여전히 지워진 드라이브 기록을 다시 만들지 않는다", async () => {
  reset();
  const cache = fakeCache();
  cache.s.data = { ...emptyData(), tasks: [task("old")] };
  cache.s.meta = { lastVersion: "3", remoteFileId: "gone", remoteMissing: false, dirty: true };
  const e = new SyncEngine({ cache, adapter: new DriveAdapter(EMAIL) });
  await e.init();
  assert.equal(await e.syncNow(), "remote-missing");
  assert.equal(drive.files.size, 0);
  await e.dispose();
});

test("두 기기가 동시에 처음 연결해도 덮어쓰지 않고 합친다", async () => {
  reset();
  const cache = fakeCache();
  const e = firstConnectEngine(cache, "mine");
  await e.commit();
  // 이 기기가 파일을 만들기 직전에 다른 기기가 먼저 만든다
  let n = 0;
  const realList = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    if ((opts?.method || "GET") === "GET" && url.includes("name%3D'worklog.json'") && ++n === 2) putFile({ ...emptyData(), tasks: [task("other")] });
    return realList(url, opts);
  };
  try {
    const first = await e.syncNow();
    assert.notEqual(first, "remote-missing");
    assert.equal(e.meta.remoteMissing, false);
    assert.equal(await e.syncNow(), "pushed"); // 다음 동기화에서 받아 합친 뒤 저장
  } finally { globalThis.fetch = realList; }
  assert.deepEqual(remoteTaskIds(), [["mine", "other"]]);
  await e.dispose();
});

test("드라이브에 기록 파일이 둘이면 새 연결에서 합쳐 하나로 정리한다(8.2)", async () => {
  reset();
  putFile({ ...emptyData(), tasks: [task("x")] });
  putFile({ ...emptyData(), tasks: [task("y")] });
  const raw = await new DriveAdapter(EMAIL).load();
  assert.deepEqual(raw.tasks.map((t) => t.id).sort(), ["x", "y"]);
  assert.deepEqual(remoteTaskIds(), [["x", "y"]]);
});

test("로그인 재발급: 요청을 시작해도 지금 토큰은 유지되고, 응답 없는 요청이 다음 요청을 막지 않는다", async () => {
  await login();
  assert.ok(auth.getTokenForAccount(EMAIL));
  const stuck = auth.requestToken({ prompt: "" }); // 창 닫힘 신호가 오지 않는 요청
  assert.ok(auth.getTokenForAccount(EMAIL), "재발급 요청 중에도 확인된 토큰으로 저장할 수 있어야 한다");
  const next = auth.requestToken({ prompt: "" });
  await assert.rejects(stuck, (e) => e.code === "closed");
  gisConfig.callback({ access_token: "tok-new", expires_in: 3600 });
  await next;
  assert.equal(auth.getTokenForAccount(EMAIL), null, "새 토큰은 계정 확인 전에는 쓰지 않는다");
  assert.equal(await auth.fetchEmail(), EMAIL);
  assert.ok(auth.getTokenForAccount(EMAIL));
});
