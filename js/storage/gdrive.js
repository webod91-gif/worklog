// Google 드라이브 저장 어댑터 (appDataFolder). CLAUDE.md 8.2~8.4, 8.7, 8.8장.
import { getTokenForAccount, clearToken } from "./auth.js?v=74";
import { StorageError } from "./sync.js?v=74";
import { mergeData } from "../core/merge.js?v=74";
import { migrate } from "../core/schema.js?v=74";
import { snapshotName, snapshotInfo, pruneSnapshots } from "../core/backup.js?v=74";

const API = "https://www.googleapis.com";
const DATA_FILE = "worklog.json";

async function api(account, path, opts = {}, { raw = false } = {}) {
  const t = getTokenForAccount(account);
  if (!t) throw new StorageError("auth", "Google 연결이 필요합니다.");
  let res;
  try {
    res = await fetch(API + path, { ...opts, headers: { Authorization: "Bearer " + t, ...(opts.headers || {}) } });
  } catch (_) {
    throw new StorageError("offline", "인터넷에 연결되어 있지 않습니다.");
  }
  if (res.ok) {
    if (res.status === 204) return null;
    return raw ? res.text() : res.json();
  }
  let reason = "";
  try { const j = await res.json(); reason = (j.error && (j.error.errors?.[0]?.reason || j.error.status)) || ""; } catch (_) {}
  if (res.status === 401) { clearToken(t); throw new StorageError("auth", "Google 연결이 만료되었습니다.", 401); }
  if (res.status === 403) {
    if (/storageQuotaExceeded|quotaExceeded/i.test(reason)) throw new StorageError("quota", "저장 공간 부족", 403);
    if (/rateLimit/i.test(reason)) throw new StorageError("retry", "요청이 많습니다", 403);
    throw new StorageError("permission", "드라이브 권한 부족", 403);
  }
  if (res.status === 404) throw new StorageError("notfound", "파일 없음", 404);
  if (res.status === 429 || res.status >= 500) throw new StorageError("retry", "일시적 오류 " + res.status, res.status);
  throw new StorageError("other", `HTTP ${res.status} ${reason}`, res.status);
}

const q = (s) => encodeURIComponent(s);

async function listFiles(account, query = "") {
  const files = [];
  let page = "";
  do {
    const r = await api(account, "/drive/v3/files?spaces=appDataFolder&pageSize=100&fields=nextPageToken,files(id,name,version,createdTime,modifiedTime)" +
      (query ? "&q=" + q(query) : "") + (page ? "&pageToken=" + q(page) : ""));
    files.push(...(r.files || []));
    page = r.nextPageToken || "";
  } while (page);
  return files;
}
function listByName(account, name) { return listFiles(account, "name='" + name + "' and trashed=false"); }

async function createFile(account, name, bodyText) {
  const boundary = "wl" + Math.random().toString(16).slice(2);
  const meta = { name, parents: ["appDataFolder"], mimeType: "application/json" };
  const body =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n` +
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${bodyText}\r\n--${boundary}--`;
  return api(account, `/upload/drive/v3/files?uploadType=multipart&fields=id,version`,
    { method: "POST", headers: { "Content-Type": `multipart/related; boundary=${boundary}` }, body });
}

function updateFile(account, id, bodyText) {
  return api(account, `/upload/drive/v3/files/${id}?uploadType=media&fields=id,version`,
    { method: "PATCH", headers: { "Content-Type": "application/json; charset=UTF-8" }, body: bodyText });
}

const readJson = async (account, id) => JSON.parse(await api(account, `/drive/v3/files/${id}?alt=media`, {}, { raw: true }));
const toText = (data) => JSON.stringify(data, null, 2);

export class DriveAdapter {
  constructor(account, { allowCreate = false } = {}) {
    this.isRemote = true; this.fileId = null; this.account = account;
    this.allowCreate = allowCreate; this.deleting = false; this.activeWrites = new Set();
  }
  bindFileId(id) { if (id) { this.fileId = id; this.allowCreate = false; } }
  allowInitialCreate() { if (!this.fileId && !this.deleting) this.allowCreate = true; }
  _missing() { return new StorageError("remote-missing", "이전에 연결한 드라이브 기록이 없거나 변경되었습니다."); }
  _checkActive() {
    if (this.deleting) throw this._missing();
    if (!getTokenForAccount(this.account)) throw new StorageError("auth", "Google 연결이 필요합니다.");
  }
  async _write(run) {
    this._checkActive();
    const p = run();
    this.activeWrites.add(p);
    try { return await p; } finally { this.activeWrites.delete(p); }
  }

  /** 새 연결만 이름으로 검색한다. 기존 파일 ID를 잃으면 다른 파일로 갈아타지 않는다. */
  async _find() {
    this._checkActive();
    const files = await listByName(this.account, DATA_FILE);
    this._checkActive();
    if (files.length === 0) return null;
    if (files.length > 1) {
      // 여러 기기가 동시에 처음 만든 경우(8.2): 모두 합쳐 가장 먼저 만든 파일에 저장하고 나머지는 지운다.
      // 이 경로는 아직 파일에 묶이지 않은 연결에서만 쓰인다. 이미 묶인 기기는 _find를 거치지 않는다.
      let merged = null;
      for (const f of files) {
        const d = migrate(await readJson(this.account, f.id));
        this._checkActive();
        merged = merged ? mergeData(merged, d) : d;
      }
      const r = await this._write(() => updateFile(this.account, files[0].id, toText(merged)));
      for (const f of files.slice(1)) {
        this._checkActive();
        await api(this.account, `/drive/v3/files/${f.id}`, { method: "DELETE" }).catch(() => {});
      }
      this.bindFileId(files[0].id);
      return { id: this.fileId, version: String(r.version) };
    }
    this.bindFileId(files[0].id);
    return { id: this.fileId, version: String(files[0].version) };
  }

  async getRemoteVersion() {
    this._checkActive();
    if (this.fileId) {
      try {
        const m = await api(this.account, `/drive/v3/files/${this.fileId}?fields=id,version,trashed`);
        this._checkActive();
        if (m.trashed || m.id !== this.fileId) throw this._missing();
        return String(m.version);
      } catch (e) {
        if (e.code === "notfound") throw this._missing();
        throw e;
      }
    }
    const f = await this._find();
    return f ? f.version : null;
  }

  async load() {
    this._checkActive();
    if (!this.fileId && !(await this._find())) return null;
    try {
      const data = await readJson(this.account, this.fileId);
      this._checkActive();
      return data;
    } catch (e) { if (e.code === "notfound") throw this._missing(); throw e; }
  }

  /** 파일이 삭제된 뒤 PATCH 실패를 POST로 바꾸지 않는다. */
  async save(data) {
    return this._write(async () => {
      const body = toText(data);
      if (!this.fileId) {
        if (!this.allowCreate) throw this._missing();
        // 최초 명시적 연결만 생성한다. 그 사이 다른 기기가 파일을 만들었으면
        // 덮어쓰지 않고, 다음 동기화에서 그 파일을 받아 합친 뒤 저장한다.
        if (await this._find()) throw new StorageError("retry", "다른 기기가 먼저 드라이브 기록을 만들었습니다. 합친 뒤 다시 저장합니다.");
        this._checkActive();
        this.allowCreate = false;
        const r = await createFile(this.account, DATA_FILE, body);
        this.bindFileId(r.id);
        return String(r.version);
      }
      try { return String((await updateFile(this.account, this.fileId, body)).version); }
      catch (e) { if (e.code === "notfound") throw this._missing(); throw e; }
    });
  }

  async _backupFiles() {
    this._checkActive();
    const files = await listFiles(this.account, "name contains 'backup-' and trashed=false");
    return files.map((f) => ({ ...f, info: snapshotInfo(f.name) })).filter((f) => f.info);
  }

  /** → [{ id, savedAt }] 최신순 */
  async listBackups() {
    return (await this._backupFiles())
      .map((f) => ({ id: f.info.id, savedAt: f.modifiedTime }))
      .sort((a, b) => (a.id < b.id ? 1 : -1));
  }

  /** 스냅샷 저장 후 최근 12개만 남긴다(8.7). */
  async saveBackup(id, data) {
    return this._write(async () => {
    if (!this.fileId) throw this._missing();
    await this.getRemoteVersion();
    const text = toText(data);
    const files = await this._backupFiles();
    // 삭제가 목록 확인 중에 진행되었는지 다시 확인한다.
    await this.getRemoteVersion();
    this._checkActive();
    const same = files.find((f) => f.info.id === id);
    if (same) await updateFile(this.account, same.id, text);
    else await createFile(this.account, snapshotName(id), text);
    const all = same ? files : [...files, { info: { id } }];
    const { remove } = pruneSnapshots(all.map((f) => f.info.id));
    for (const f of files) {
      this._checkActive();
      if (remove.includes(f.info.id)) await api(this.account, `/drive/v3/files/${f.id}`, { method: "DELETE" }).catch(() => {});
    }
    });
  }

  /** 스냅샷 본문(가공 전 JSON). */
  async restoreBackup(id) {
    const f = (await this._backupFiles()).find((x) => x.info.id === id);
    if (!f) throw new StorageError("notfound", "백업을 찾을 수 없습니다.");
    return readJson(this.account, f.id);
  }

  /** 앱 공간의 파일을 모두 삭제(데이터 완전 삭제). */
  async deleteAll() {
    this.deleting = true;
    this.allowCreate = false;
    await Promise.allSettled([...this.activeWrites]);
    // 페이지 전체 수집 후 본 파일부터 삭제한다. 다른 기기의 쓰기가 남아 있으면 재확인한다.
    for (let attempt = 0; attempt < 3; attempt++) {
      const files = await listFiles(this.account);
      if (!files.length) return;
      files.sort((a, b) => Number(b.name === DATA_FILE) - Number(a.name === DATA_FILE));
      for (const f of files) {
        try { await api(this.account, `/drive/v3/files/${f.id}`, { method: "DELETE" }); }
        catch (e) { if (e.code !== "notfound") throw e; }
      }
    }
    if ((await listFiles(this.account)).length) throw new StorageError("other", "일부 드라이브 파일이 남아 있습니다. 다시 삭제하세요.");
  }
}
