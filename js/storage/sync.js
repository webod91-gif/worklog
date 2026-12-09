// 저장·동기화 엔진. CLAUDE.md 8.4~8.6장.
// 브라우저 API에 직접 기대지 않는다(타이머 제외). cache·adapter를 주입받아 node 테스트로 검증한다.
//
//  commit()  : 변경 즉시 로컬 사본(cache)에 저장하고 "저장 대기" → 3초 뒤 원격 저장
//  syncNow() : 원격 버전 확인 → 바뀌었으면 받아서 레코드 단위 병합 → 필요하면 저장
//
// 상태(kind): local | synced | saving | pending | auth | error
import { migrate, CURRENT_SCHEMA_VERSION, NewerSchemaError } from "../core/schema.js?v=35";
import { mergeData, sameData } from "../core/merge.js?v=35";

/** 저장 어댑터가 던지는 오류. code: auth | permission | quota | retry | offline | notfound | other */
export class StorageError extends Error {
  constructor(code, message, status) {
    super(message || code);
    this.name = "StorageError";
    this.code = code;
    this.status = status;
  }
}

const PUSH_DELAY = 3000;
const POLL_INTERVAL = 60000;

export class SyncEngine {
  /**
   * cache: { loadData, saveData, loadMeta, saveMeta }
   * adapter: 저장 어댑터. isRemote=false면 원격 동기화를 하지 않는다.
   * canApply(): 지금 화면에 원격 변경을 적용해도 되는지(입력 중이면 false)
   * onApply(data): 병합 결과를 화면에 반영
   * onStatus(status): 동기화 상태 표시
   * beforeMigrate(raw): 구버전 데이터를 올리기 직전(스냅샷 저장용)
   */
  constructor({ cache, adapter, device = "", now = () => new Date(),
    canApply = () => true, onApply = () => {}, onStatus = () => {}, beforeMigrate = null }) {
    Object.assign(this, { cache, adapter, device, now, canApply, onApply, onStatus, beforeMigrate });
    this.data = null;
    this.meta = { lastVersion: null, dirty: false, lastSyncAt: null };
    this.rev = 0;
    this.status = { kind: adapter && adapter.isRemote ? "pending" : "local" };
    this.blocked = false; // 더 최신 스키마를 만나면 저장 중지 (17.4)
    this.timers = {};
    this.backoff = 0;
    this.running = null;
    this.again = false;
    this.disposed = false;
    this.localWrites = new Set();
  }

  get isRemote() { return !!(this.adapter && this.adapter.isRemote); }

  /** 로컬 사본을 불러온다. 반환: 데이터 또는 null */
  async init() {
    const raw = await this.cache.loadData();
    const meta = await this.cache.loadMeta();
    this.meta = { ...this.meta, ...pickSyncMeta(meta) };
    this.data = raw ? await this._migrate(raw) : null;
    if (this.isRemote) this._status(this.meta.dirty ? "pending" : "synced");
    else this._status("local");
    return this.data;
  }

  async _migrate(raw) {
    if ((raw.schemaVersion || 1) < CURRENT_SCHEMA_VERSION && this.beforeMigrate) {
      try { await this.beforeMigrate(raw); } catch (_) { /* 스냅샷 실패해도 진행 */ }
    }
    return migrate(raw);
  }

  _saveMeta() {
    return this.cache.saveMeta({ ...this.meta });
  }

  _status(kind, extra = {}) {
    if (this.disposed) return;
    this.status = { kind, at: this.meta.lastSyncAt, ...extra };
    this.onStatus(this.status);
  }

  /** 화면에서 데이터를 바꾼 뒤 호출. */
  commit() {
    if (this.disposed || !this.data) return;
    this.rev++;
    const d = this.data;
    d.meta = d.meta || {};
    d.meta.updatedAt = this.now().toISOString();
    if (this.device) d.meta.lastDevice = this.device;
    this.meta.dirty = true;
    const saved = this.cache.saveData(d).then(() => this._saveMeta());
    this.localWrites.add(saved);
    saved.then(() => this.localWrites.delete(saved), () => this.localWrites.delete(saved));
    saved.catch((e) => this._status("error", {
      message: "이 기기에 저장하지 못했습니다.",
      help: "브라우저 저장 공간이 부족하거나 사생활 보호 모드일 수 있습니다. JSON 내보내기로 백업해 두세요.",
      detail: String(e && e.message || e),
    }));
    if (this.isRemote && !this.blocked) {
      if (this.status.kind !== "auth" && this.status.kind !== "error") this._status("pending", { offline: this.status.offline });
      this._schedulePush(PUSH_DELAY);
    } else if (!this.isRemote) this._status("local");
    return saved;
  }

  /** 데이터 전체를 바꾼다(복원·가져오기·모드 전환). */
  replaceData(data) {
    if (this.disposed) return;
    this.data = data;
    this.onApply(data);
    return this.commit();
  }

  _schedulePush(ms) {
    if (this.disposed) return;
    clearTimeout(this.timers.push);
    this.timers.push = setTimeout(() => this.syncNow(), ms);
    if (this.timers.push && this.timers.push.unref) this.timers.push.unref();
  }

  /** 대기 중인 변경을 바로 저장 시도(앱이 백그라운드로 갈 때). */
  flush() {
    clearTimeout(this.timers.push);
    if (this.isRemote && this.meta.dirty) return this.syncNow();
    return Promise.resolve();
  }

  /** 60초마다 원격 변경 확인. */
  start() {
    this.stop();
    if (this.disposed || !this.isRemote) return;
    this.timers.poll = setInterval(() => this.syncNow(), POLL_INTERVAL);
    if (this.timers.poll.unref) this.timers.poll.unref();
  }
  stop() {
    clearInterval(this.timers.poll);
    clearTimeout(this.timers.push);
    clearTimeout(this.timers.retry);
  }

  /** 계정/모드 전환용 영구 종료. stop()은 화면 숨김용 타이머 정지로 유지한다. */
  async dispose() {
    this.disposed = true;
    this.again = false;
    this.stop();
    await Promise.allSettled([this.running, ...this.localWrites]);
  }

  /** 원격과 맞추기. 이미 진행 중이면 끝난 뒤 한 번 더 돈다. */
  syncNow() {
    if (this.disposed || !this.isRemote || this.blocked || !this.data) return Promise.resolve("skip");
    if (this.running) { this.again = true; return this.running; }
    this.running = this._cycle().finally(() => {
      this.running = null;
      if (!this.disposed && this.again) { this.again = false; this.syncNow(); }
    });
    return this.running;
  }

  _busyRetry() {
    clearTimeout(this.timers.retry);
    this.timers.retry = setTimeout(() => this.syncNow(), 2000);
    if (this.timers.retry.unref) this.timers.retry.unref();
    return "busy";
  }

  async _cycle() {
    if (!this.canApply()) return this._busyRetry();
    try {
      const rv = await this.adapter.getRemoteVersion();
      if (this.disposed) return "disposed";
      let remote = null;
      if (rv !== null && rv !== this.meta.lastVersion) {
        const raw = await this.adapter.load();
        if (this.disposed) return "disposed";
        remote = raw ? await this._migrate(raw) : null;
        if (this.disposed) return "disposed";
        if (!this.canApply()) return this._busyRetry();
        // 병합은 "지금" 로컬 데이터 기준으로 (받는 동안 생긴 변경 포함)
        const merged = mergeData(this.data, remote);
        if (!sameData(merged, this.data)) {
          this.data = merged;
          await this.cache.saveData(merged);
          if (this.disposed) return "disposed";
          this.onApply(merged);
        }
        if (remote && sameData(merged, remote)) {
          this.meta.lastVersion = rv;
          this.meta.dirty = false;
          return this._ok("pulled");
        }
      } else if (rv !== null && !this.meta.dirty) {
        return this._ok("nochange");
      }
      // 원격이 없거나, 이 기기에만 있는 변경이 있으면 저장
      this._status("saving");
      const rev = this.rev;
      if (this.disposed) return "disposed";
      const v = await this.adapter.save(this.data);
      if (this.disposed) return "disposed";
      this.meta.lastVersion = v;
      if (this.rev === rev) this.meta.dirty = false;
      return this._ok("pushed");
    } catch (e) {
      if (this.disposed) return "disposed";
      return this._fail(e);
    }
  }

  async _ok(result) {
    this.backoff = 0;
    this.meta.lastSyncAt = this.now().toISOString();
    await this._saveMeta();
    if (this.disposed) return "disposed";
    if (this.meta.dirty) { this._status("pending"); this._schedulePush(PUSH_DELAY); }
    else this._status("synced");
    return result;
  }

  async _fail(e) {
    await this._saveMeta().catch(() => {});
    if (this.disposed) return "disposed";
    if (e instanceof NewerSchemaError) {
      this.blocked = true;
      this._status("error", { message: e.message, help: "앱을 새로고침하면 최신 버전으로 바뀝니다. 그동안 이 기기에서는 드라이브에 저장하지 않습니다." });
      return "blocked";
    }
    const code = e && e.code;
    if (code === "auth") { this._status("auth"); return "auth"; }
    if (code === "offline") { this._status("pending", { offline: true }); return "offline"; }
    if (code === "permission") {
      this._status("error", { code, message: "드라이브 저장 권한이 필요합니다.",
        help: "[다시 연결]을 누르고 Google 동의 화면에서 'Google Drive 앱 데이터' 항목을 켜 주세요.", reconnect: true });
      return "permission";
    }
    if (code === "quota") {
      this._status("error", { code, message: "Google 드라이브 저장 공간이 부족합니다.",
        help: "드라이브의 필요 없는 파일을 지우거나 저장 공간을 늘린 뒤 다시 시도하세요. 그동안 입력은 이 기기에 저장됩니다." });
      return "quota";
    }
    if (code === "retry") {
      this.backoff = Math.min(this.backoff + 1, 6);
      const delay = Math.min(60000, 1000 * 2 ** this.backoff);
      clearTimeout(this.timers.retry);
      this.timers.retry = setTimeout(() => this.syncNow(), delay);
      if (this.timers.retry.unref) this.timers.retry.unref();
      this._status("pending", { retrying: true });
      return "retry";
    }
    this._status("error", { message: "동기화하지 못했습니다.",
      help: "잠시 후 자동으로 다시 시도합니다. 계속되면 새로고침하세요. 입력은 이 기기에 저장되어 있습니다.",
      detail: String(e && e.message || e) });
    return "error";
  }
}

function pickSyncMeta(m) {
  const out = {};
  for (const k of ["lastVersion", "dirty", "lastSyncAt"]) if (m && k in m) out[k] = m[k];
  return out;
}
