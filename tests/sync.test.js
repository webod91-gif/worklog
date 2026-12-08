// 동기화 엔진 — 두 기기 시나리오를 메모리 원격으로 검증 (CLAUDE.md 14장 8~10, 15, 31)
import { test } from "node:test";
import assert from "node:assert/strict";
import { SyncEngine, StorageError } from "../js/storage/sync.js";
import { emptyData } from "../js/core/schema.js";

const clone = (x) => (x == null ? x : JSON.parse(JSON.stringify(x)));

function fakeCache() {
  const s = { data: null, meta: {} };
  return {
    s,
    loadData: async () => clone(s.data),
    saveData: async (d) => { s.data = clone(d); },
    loadMeta: async () => clone(s.meta),
    saveMeta: async (m) => { s.meta = clone(m); },
  };
}

/** 드라이브 흉내: 버전 번호가 저장할 때마다 오른다. */
function fakeRemote() {
  const s = { version: null, body: null, online: true, authOk: true };
  const check = () => {
    if (!s.online) throw new StorageError("offline");
    if (!s.authOk) throw new StorageError("auth");
  };
  const adapter = (hooks = {}) => ({
    isRemote: true,
    async getRemoteVersion() { check(); return s.version; },
    async load() { check(); return s.body ? JSON.parse(s.body) : null; },
    async save(d) {
      check();
      const body = JSON.stringify(d);
      if (hooks.beforeWrite) await hooks.beforeWrite();
      s.body = body;
      s.version = String((Number(s.version) || 0) + 1);
      return s.version;
    },
  });
  return { s, adapter };
}

let clock = Date.parse("2026-09-15T09:00:00Z");
const now = () => new Date((clock += 1000));

async function device(remote, name, hooks) {
  const cache = fakeCache();
  const eng = new SyncEngine({ cache, adapter: remote.adapter(hooks), device: name, now });
  eng.data = emptyData(now().toISOString(), name);
  return eng;
}

function addTask(eng, id, title) {
  const t = now().toISOString();
  eng.data.tasks.push({ id, type: "adhoc", title, status: "todo", createdWeek: "2026-09-14", createdAt: t, updatedAt: t });
  eng.commit();
}
const titles = (eng) => eng.data.tasks.filter((t) => !t.deleted).map((t) => t.title).sort();

test("시나리오 8: 한 기기에서 등록 → 다른 기기가 확인하면 같은 업무가 보인다", async () => {
  const R = fakeRemote();
  const mac = await device(R, "맥북"), phone = await device(R, "아이폰");
  addTask(mac, "t1", "연수 수요조사 회신");
  assert.equal(await mac.syncNow(), "pushed");
  await phone.syncNow();
  assert.deepEqual(titles(phone), ["연수 수요조사 회신"]);
  mac.stop(); phone.stop();
});

test("시나리오 9: 두 기기가 오프라인에서 각각 다른 업무 수정 → 둘 다 남는다", async () => {
  const R = fakeRemote();
  const a = await device(R, "맥북"), b = await device(R, "아이폰");
  addTask(a, "base", "공통"); await a.syncNow(); await b.syncNow();

  R.s.online = false;
  addTask(a, "a1", "A에서 추가");
  addTask(b, "b1", "B에서 추가");
  assert.equal(await a.syncNow(), "offline");
  assert.equal(a.status.kind, "pending");
  assert.equal(a.status.offline, true);

  R.s.online = true;
  await a.syncNow(); await b.syncNow(); await a.syncNow();
  assert.deepEqual(titles(a), ["A에서 추가", "B에서 추가", "공통"]);
  assert.deepEqual(titles(b), ["A에서 추가", "B에서 추가", "공통"]);
  assert.equal(a.meta.dirty, false);
  assert.equal(b.meta.dirty, false);
  a.stop(); b.stop();
});

test("시나리오 10: 삭제가 다른 기기에 반영되고, 이후 병합에서 되살아나지 않는다", async () => {
  const R = fakeRemote();
  const a = await device(R, "맥북"), b = await device(R, "아이폰");
  addTask(a, "x", "지울 업무"); await a.syncNow(); await b.syncNow();

  const t = a.data.tasks.find((x) => x.id === "x");
  t.deleted = true; t.updatedAt = now().toISOString(); a.commit();
  await a.syncNow(); await b.syncNow();
  assert.deepEqual(titles(b), []);

  // B가 다른 변경을 올려도 x는 묘비 그대로
  addTask(b, "y", "새 업무"); await b.syncNow(); await a.syncNow();
  assert.deepEqual(titles(a), ["새 업무"]);
  assert.equal(a.data.tasks.find((x) => x.id === "x").deleted, true);
  a.stop(); b.stop();
});

test("시나리오 15: 토큰 만료 중 수정 → 로컬 저장·재연결 표시, 재연결하면 대기 변경이 저장된다", async () => {
  const R = fakeRemote();
  const a = await device(R, "맥북");
  await a.syncNow();
  R.s.authOk = false;
  addTask(a, "t", "만료 중 입력");
  assert.equal(await a.syncNow(), "auth");
  assert.equal(a.status.kind, "auth");
  assert.equal(a.meta.dirty, true);
  assert.ok(a.cache.s.data.tasks.some((t) => t.id === "t"), "로컬 사본에는 저장됨");

  R.s.authOk = true;
  assert.equal(await a.syncNow(), "pushed");
  assert.ok(JSON.parse(R.s.body).tasks.some((t) => t.id === "t"));
  assert.equal(a.status.kind, "synced");
  a.stop();
});

test("시나리오 31: 거의 동시에 저장해 한쪽이 덮어써져도 다음 확인에서 두 변경이 모두 남는다", async () => {
  const R = fakeRemote();
  const a = await device(R, "맥북");
  // B는 버전 확인 뒤 실제 쓰기 직전에 A가 먼저 저장하는 상황
  let b;
  const hooks = { beforeWrite: async () => { if (hooks.once) { hooks.once = false; await a.syncNow(); } } };
  b = await device(R, "아이폰", hooks);
  await a.syncNow(); await b.syncNow();

  addTask(a, "a", "A 업무");
  addTask(b, "b", "B 업무");
  hooks.once = true;
  await b.syncNow(); // 이 사이에 A가 저장, B가 덮어씀 → 원격에는 B 것만
  assert.ok(!JSON.parse(R.s.body).tasks.some((t) => t.id === "a"), "A 변경이 덮어써진 상태");

  await a.syncNow(); // A의 다음 확인: 병합 후 다시 저장
  await b.syncNow();
  assert.deepEqual(titles(a), ["A 업무", "B 업무"]);
  assert.deepEqual(titles(b), ["A 업무", "B 업무"]);
  a.stop(); b.stop();
});

test("변경이 없으면 원격 확인만 하고 저장하지 않는다", async () => {
  const R = fakeRemote();
  const a = await device(R, "맥북");
  await a.syncNow();
  const v = R.s.version;
  assert.equal(await a.syncNow(), "nochange");
  assert.equal(R.s.version, v);
  a.stop();
});

test("입력 중이면 병합을 미룬다", async () => {
  const R = fakeRemote();
  const a = await device(R, "맥북");
  let busy = true;
  a.canApply = () => !busy;
  assert.equal(await a.syncNow(), "busy");
  busy = false;
  a.stop();
});

test("더 높은 schemaVersion을 받으면 저장을 멈춘다 (17.4)", async () => {
  const R = fakeRemote();
  R.s.body = JSON.stringify({ ...emptyData(), schemaVersion: 99 });
  R.s.version = "5";
  const a = await device(R, "맥북");
  addTask(a, "t", "x");
  assert.equal(await a.syncNow(), "blocked");
  assert.equal(R.s.version, "5");
  assert.equal(a.status.kind, "error");
  a.stop();
});
