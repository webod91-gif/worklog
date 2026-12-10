// 이 기기 저장(IndexedDB). 두 가지를 제공한다.
//  - cache: 모든 모드에서 쓰는 로컬 사본(데이터 + 동기화 정보). 빠른 로딩·오프라인 편집용.
//  - LocalAdapter: "이 기기에만 저장" 모드의 저장 어댑터(백업 목록·저장·복원).
import * as idb from "./idb.js?v=37";
import { pruneSnapshots } from "../core/backup.js?v=37";

export const cache = {
  loadData: () => idb.get("kv", "data").then((v) => v || null),
  saveData: (data) => idb.set("kv", "data", data),
  loadMeta: () => idb.get("kv", "sync").then((v) => v || {}),
  saveMeta: (meta) => idb.set("kv", "sync", meta),
  /** 데이터와 동기화 정보만 지운다(계정 전환). */
  async clearData() { await idb.del("kv", "data"); await idb.del("kv", "sync"); },
  /** 앱 설정·데이터·이 기기 스냅샷을 모두 지운다(연결 해제·완전 삭제). */
  async clearAll() { await idb.clear("kv"); await idb.clear("snapshots"); },
};

/** 이 기기 설정(저장 방식, 연결 계정, 기기 이름 등). 동기화하지 않는다. */
export const prefs = {
  load: () => idb.get("kv", "prefs").then((v) => v || {}),
  save: (p) => idb.set("kv", "prefs", p),
};

/** 저장 어댑터 공통 인터페이스: load, save, getRemoteVersion, listBackups, saveBackup, restoreBackup */
export class LocalAdapter {
  constructor() { this.isRemote = false; }
  load() { return cache.loadData(); }
  async save(data) { await cache.saveData(data); return null; }
  async getRemoteVersion() { return null; }

  /** → [{ id, savedAt }] 최신순 */
  async listBackups() {
    const ids = await idb.keys("snapshots");
    const out = [];
    for (const id of ids) {
      const s = await idb.get("snapshots", id);
      out.push({ id, savedAt: s && s.savedAt });
    }
    return out.sort((a, b) => (a.id < b.id ? 1 : -1));
  }
  async saveBackup(id, data) {
    await idb.set("snapshots", id, { savedAt: new Date().toISOString(), data: JSON.parse(JSON.stringify(data)) });
    const { remove } = pruneSnapshots(await idb.keys("snapshots"));
    for (const r of remove) await idb.del("snapshots", r);
  }
  async restoreBackup(id) {
    const s = await idb.get("snapshots", id);
    if (!s) throw new Error("백업을 찾을 수 없습니다.");
    return s.data;
  }
}
