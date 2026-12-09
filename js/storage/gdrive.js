// Google 드라이브 저장 어댑터 (appDataFolder). CLAUDE.md 8.2~8.4, 8.7, 8.8장.
import { getTokenForAccount, clearToken } from "./auth.js?v=35";
import { StorageError } from "./sync.js?v=35";
import { mergeData } from "../core/merge.js?v=35";
import { migrate } from "../core/schema.js?v=35";
import { snapshotName, snapshotInfo, pruneSnapshots } from "../core/backup.js?v=35";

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

async function listByName(account, name) {
  const r = await api(account, `/drive/v3/files?spaces=appDataFolder&q=${q(`name='${name}' and trashed=false`)}&orderBy=createdTime&fields=files(id,name,version,createdTime)`);
  return r.files || [];
}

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
  constructor(account) { this.isRemote = true; this.fileId = null; this.account = account; }

  /** worklog.json을 찾는다. 여러 개면 병합해 가장 먼저 만든 파일에 저장하고 나머지는 삭제(8.2). */
  async _find() {
    const files = await listByName(this.account, DATA_FILE);
    if (files.length === 0) { this.fileId = null; return null; }
    if (files.length > 1) {
      let merged = null;
      for (const f of files) {
        const d = migrate(await readJson(this.account, f.id));
        merged = merged ? mergeData(merged, d) : d;
      }
      const r = await updateFile(this.account, files[0].id, toText(merged));
      for (const f of files.slice(1)) await api(this.account, `/drive/v3/files/${f.id}`, { method: "DELETE" }).catch(() => {});
      this.fileId = files[0].id;
      return { id: files[0].id, version: String(r.version) };
    }
    this.fileId = files[0].id;
    return { id: files[0].id, version: String(files[0].version) };
  }

  /** 원격 버전. 파일이 없으면 null. */
  async getRemoteVersion() {
    if (this.fileId) {
      try {
        const m = await api(this.account, `/drive/v3/files/${this.fileId}?fields=id,version,trashed`);
        if (!m.trashed) return String(m.version);
      } catch (e) {
        if (e.code !== "notfound") throw e;
      }
    }
    const f = await this._find();
    return f ? f.version : null;
  }

  /** 원격 본문(가공 전 JSON). 파일이 없으면 null. */
  async load() {
    if (!this.fileId && !(await this._find())) return null;
    try { return await readJson(this.account, this.fileId); }
    catch (e) {
      if (e.code !== "notfound") throw e;
      return (await this._find()) ? readJson(this.account, this.fileId) : null;
    }
  }

  /** 저장하고 새 버전을 돌려준다. 파일이 없으면 만든다. */
  async save(data) {
    const text = toText(data); // 호출 시점 내용으로 고정
    if (!this.fileId) await this._find();
    if (this.fileId) {
      try { return String((await updateFile(this.account, this.fileId, text)).version); }
      catch (e) { if (e.code !== "notfound") throw e; this.fileId = null; }
    }
    const r = await createFile(this.account, DATA_FILE, text);
    this.fileId = r.id;
    return String(r.version);
  }

  async _backupFiles() {
    const r = await api(this.account, `/drive/v3/files?spaces=appDataFolder&q=${q("name contains 'backup-' and trashed=false")}&fields=files(id,name,modifiedTime)&pageSize=100`);
    return (r.files || []).map((f) => ({ ...f, info: snapshotInfo(f.name) })).filter((f) => f.info);
  }

  /** → [{ id, savedAt }] 최신순 */
  async listBackups() {
    return (await this._backupFiles())
      .map((f) => ({ id: f.info.id, savedAt: f.modifiedTime }))
      .sort((a, b) => (a.id < b.id ? 1 : -1));
  }

  /** 스냅샷 저장 후 최근 12개만 남긴다(8.7). */
  async saveBackup(id, data) {
    const text = toText(data);
    const files = await this._backupFiles();
    const same = files.find((f) => f.info.id === id);
    if (same) await updateFile(this.account, same.id, text);
    else await createFile(this.account, snapshotName(id), text);
    const all = same ? files : [...files, { info: { id } }];
    const { remove } = pruneSnapshots(all.map((f) => f.info.id));
    for (const f of files) if (remove.includes(f.info.id)) await api(this.account, `/drive/v3/files/${f.id}`, { method: "DELETE" }).catch(() => {});
  }

  /** 스냅샷 본문(가공 전 JSON). */
  async restoreBackup(id) {
    const f = (await this._backupFiles()).find((x) => x.info.id === id);
    if (!f) throw new StorageError("notfound", "백업을 찾을 수 없습니다.");
    return readJson(this.account, f.id);
  }

  /** 앱 공간의 파일을 모두 삭제(데이터 완전 삭제). */
  async deleteAll() {
    const r = await api(this.account, `/drive/v3/files?spaces=appDataFolder&fields=files(id)&pageSize=200`);
    for (const f of r.files || []) await api(this.account, `/drive/v3/files/${f.id}`, { method: "DELETE" });
    this.fileId = null;
  }
}
