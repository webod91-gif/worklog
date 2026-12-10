// 충돌 병합 (순수 함수). CLAUDE.md 8.6장.
// 레코드 단위로 합친다. 같은 레코드가 양쪽에 있으면 updatedAt이 최신인 쪽,
// 같으면 remote를 채택. 삭제는 묘비(deleted:true)로 남아 병합 후에도 유지된다.
import { mergeWeekLog, resolveWeeks } from "./weeks.js?v=39";

/** 두 레코드 중 채택할 것. updatedAt 최신 우선, 같으면 remote(b). */
function pick(a, b) {
  if (!a) return b;
  if (!b) return a;
  const ua = a.updatedAt || "";
  const ub = b.updatedAt || "";
  if (ua > ub) return a;
  if (ub > ua) return b;
  return b; // 동률 → remote
}

/** id 기준 배열 병합. a=local, b=remote. */
export function mergeById(localArr = [], remoteArr = []) {
  const map = new Map();
  for (const r of localArr) map.set(r.id, r);
  for (const r of remoteArr) map.set(r.id, pick(map.get(r.id), r));
  return [...map.values()];
}

/** 키 기준 객체 병합(entries, notes). a=local, b=remote. */
export function mergeByKey(localObj = {}, remoteObj = {}) {
  const out = {};
  for (const k of new Set([...Object.keys(localObj), ...Object.keys(remoteObj)])) {
    out[k] = pick(localObj[k], remoteObj[k]);
  }
  return out;
}

/** 주차 배열: 합집합, 오름차순 정렬, 중복 제거. */
export function mergeWeeks(localWeeks = [], remoteWeeks = []) {
  return [...new Set([...localWeeks, ...remoteWeeks])].sort();
}

/** settings/meta처럼 updatedAt 하나로 최신 채택하는 객체. */
function pickByUpdatedAt(a, b) {
  return pick(a || {}, b || {});
}

/** 키를 정렬한 결정적 직렬화. 배열 순서는 유지한다. */
function stable(v) {
  if (Array.isArray(v)) return v.map(stable);
  if (v && typeof v === "object") {
    const o = {};
    for (const k of Object.keys(v).sort()) if (v[k] !== undefined) o[k] = stable(v[k]);
    return o;
  }
  return v;
}

/**
 * 비교용 정규 JSON. 객체 키 순서와 tasks 배열 순서에 영향받지 않는다.
 * (표시 순서는 task.order로 정하므로 배열 순서 차이는 같은 데이터로 본다.)
 */
export function canonicalJson(data) {
  const d = data || {};
  const tasks = [...(d.tasks || [])].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return JSON.stringify(stable({ ...d, tasks }));
}

/** 두 데이터가 내용상 같은지. */
export function sameData(a, b) {
  return canonicalJson(a) === canonicalJson(b);
}

/**
 * 전체 데이터 병합. local(이 기기), remote(원격).
 * tasks: id 기준 / entries·notes: 키·id 기준 / weeks: 합집합 − 삭제(weekLog) / settings·meta: updatedAt 최신.
 */
export function mergeData(local, remote) {
  const L = local || {};
  const R = remote || {};
  const out = {
    schemaVersion: Math.max(L.schemaVersion || 0, R.schemaVersion || 0),
    meta: pickByUpdatedAt(L.meta, R.meta),
    settings: pickByUpdatedAt(L.settings, R.settings),
    weeks: mergeWeeks(L.weeks, R.weeks),
    weekLog: mergeWeekLog(L.weekLog, R.weekLog),
    tasks: mergeById(L.tasks, R.tasks),
    entries: mergeByKey(L.entries, R.entries),
    notes: mergeByKey(L.notes, R.notes),
  };
  // 삭제한 주차는 합집합에서 뺀다(weekLog 최신 기준). 삭제 후 다른 기기가 기록을 남긴 주차는 유지.
  out.weeks = resolveWeeks(out.weeks, out.weekLog, out);
  return out;
}
