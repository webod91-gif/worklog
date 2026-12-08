// 충돌 병합 (순수 함수). CLAUDE.md 8.6장.
// 레코드 단위로 합친다. 같은 레코드가 양쪽에 있으면 updatedAt이 최신인 쪽,
// 같으면 remote를 채택. 삭제는 묘비(deleted:true)로 남아 병합 후에도 유지된다.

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

/**
 * 전체 데이터 병합. local(이 기기), remote(원격).
 * tasks: id 기준 / entries·notes: 키·id 기준 / weeks: 합집합 / settings·meta: updatedAt 최신.
 */
export function mergeData(local, remote) {
  const L = local || {};
  const R = remote || {};
  return {
    schemaVersion: Math.max(L.schemaVersion || 0, R.schemaVersion || 0),
    meta: pickByUpdatedAt(L.meta, R.meta),
    settings: pickByUpdatedAt(L.settings, R.settings),
    weeks: mergeWeeks(L.weeks, R.weeks),
    tasks: mergeById(L.tasks, R.tasks),
    entries: mergeByKey(L.entries, R.entries),
    notes: mergeByKey(L.notes, R.notes),
  };
}
