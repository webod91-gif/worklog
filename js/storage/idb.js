// IndexedDB 얇은 래퍼. 저장소 2개: kv(데이터·동기화 정보), snapshots(이 기기 모드 스냅샷).
// IndexedDB를 쓸 수 없는 환경(일부 사생활 보호 모드)에서는 메모리로 대신하고 available=false.

import { CHANNEL } from "../config.js?v=61";

// 베타 주소는 이 기기 캐시를 따로 쓴다(같은 드라이브 기록을 "다른 기기"처럼 병합해 쓰도록).
const DB_NAME = CHANNEL === "beta" ? "worklog-beta" : "worklog";
const DB_VERSION = 1;
const STORES = ["kv", "snapshots"];

let dbPromise = null;
const memory = { kv: new Map(), snapshots: new Map() };
export let available = true;

function open() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    let req;
    try { req = indexedDB.open(DB_NAME, DB_VERSION); }
    catch (_) { available = false; resolve(null); return; }
    req.onupgradeneeded = () => {
      for (const s of STORES) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { available = false; resolve(null); };
    req.onblocked = () => { available = false; resolve(null); };
  });
  return dbPromise;
}

function run(store, mode, fn) {
  return open().then((db) => new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const req = fn(tx.objectStore(store));
    let result;
    req.onsuccess = () => { result = req.result; };
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error("저장이 취소되었습니다."));
  }));
}

export async function get(store, key) {
  await open();
  if (!available) return memory[store].get(key);
  return run(store, "readonly", (os) => os.get(key));
}
export async function set(store, key, value) {
  await open();
  if (!available) { memory[store].set(key, value); return; }
  return run(store, "readwrite", (os) => os.put(value, key));
}
export async function del(store, key) {
  await open();
  if (!available) { memory[store].delete(key); return; }
  return run(store, "readwrite", (os) => os.delete(key));
}
export async function keys(store) {
  await open();
  if (!available) return [...memory[store].keys()];
  return (await run(store, "readonly", (os) => os.getAllKeys())) || [];
}
export async function clear(store) {
  await open();
  if (!available) { memory[store].clear(); return; }
  return run(store, "readwrite", (os) => os.clear());
}
export async function ready() { await open(); return available; }
