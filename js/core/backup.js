// 주간 스냅샷 보관 규칙과 복원 (순수 함수). CLAUDE.md 8.7장.
// 최근 N개(기본 12)만 남기고 오래된 것부터 삭제한다.

import { mergeWeekLog, resolveWeeks } from "./weeks.js?v=46";

export const MAX_SNAPSHOTS = 12;

// 스냅샷 ID
//  - 주간 스냅샷: 주차 ID 그대로 (예: "2026-09-14")
//  - 복원·가져오기 직전 등 특별 스냅샷: "2026-09-14_restore-153012" (주차_이유-시분초)
// ID를 사전순으로 정렬하면 시간순이 된다.
export const SNAPSHOT_REASONS = {
  restore: "복원 전",
  import: "가져오기 전",
  migrate: "업데이트 전",
};

/** 스냅샷 ID 만들기. reason이 없으면 주간 스냅샷(주차 ID). */
export function snapshotId(weekId, reason = null, now = new Date()) {
  if (!reason) return weekId;
  const p = (n) => String(n).padStart(2, "0");
  return `${weekId}_${reason}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
}

/** 스냅샷 파일 이름. 예: backup-2026-09-14.json */
export function snapshotName(id) {
  return `backup-${id}.json`;
}

/** 파일 이름 해석. 형식이 아니면 null. → { id, weekId, reason, time } */
export function snapshotInfo(name) {
  const m = /^backup-((\d{4}-\d{2}-\d{2})(?:_([a-z]+)-(\d{6}))?)\.json$/.exec(name || "");
  if (!m) return null;
  return { id: m[1], weekId: m[2], reason: m[3] || null, time: m[4] || null };
}

/** 파일 이름에서 주차 ID 추출. 형식이 아니면 null. */
export function weekIdFromSnapshotName(name) {
  const info = snapshotInfo(name);
  return info ? info.weekId : null;
}

/**
 * 보관/삭제 대상 판정. snapshots: 스냅샷 ID 문자열 배열(또는 {id}/{weekId} 객체 배열).
 * 최근(ID 큰) 순으로 keep개를 남기고 나머지를 remove로.
 * 반환: { keep: [id...], remove: [id...] } — 각각 최신순 정렬.
 */
export function pruneSnapshots(snapshots, keep = MAX_SNAPSHOTS) {
  const ids = snapshots
    .map((s) => (typeof s === "string" ? s : s.id || s.weekId))
    .filter((w) => typeof w === "string");
  const uniqueSortedDesc = [...new Set(ids)].sort().reverse();
  return {
    keep: uniqueSortedDesc.slice(0, keep),
    remove: uniqueSortedDesc.slice(keep),
  };
}

/**
 * 복원·가져오기용 "확정 교체". current를 incoming 내용으로 바꾸되,
 * 다른 기기와 병합해도 되돌아가지 않도록
 *  - incoming의 모든 레코드는 updatedAt을 지금으로 올리고
 *  - current에만 있는 레코드는 묘비(deleted:true)로 남긴다.
 * 주차 목록은 병합 규칙(합집합)과 같게 합친다.
 */
export function replaceAuthoritative(current, incoming, nowIso = new Date().toISOString()) {
  const cur = current || {};
  const inc = JSON.parse(JSON.stringify(incoming || {}));
  const stamp = (r) => ({ ...r, updatedAt: nowIso });
  const tomb = (r) => ({ ...r, deleted: true, updatedAt: nowIso });

  const tasks = (inc.tasks || []).map(stamp);
  const incIds = new Set(tasks.map((t) => t.id));
  for (const t of cur.tasks || []) if (!incIds.has(t.id)) tasks.push(tomb(t));

  const byKey = (incObj = {}, curObj = {}) => {
    const out = {};
    for (const [k, v] of Object.entries(incObj)) out[k] = stamp(v);
    for (const [k, v] of Object.entries(curObj)) if (!(k in out)) out[k] = tomb(v);
    return out;
  };

  const out = {
    ...inc,
    meta: { ...(inc.meta || {}), updatedAt: nowIso },
    settings: { departments: [], ...(inc.settings || {}), updatedAt: nowIso },
    weeks: [...new Set([...(cur.weeks || []), ...(inc.weeks || [])])].sort(),
    weekLog: mergeWeekLog(cur.weekLog, inc.weekLog),
    tasks,
    entries: byKey(inc.entries, cur.entries),
    notes: byKey(inc.notes, cur.notes),
  };
  out.weeks = resolveWeeks(out.weeks, out.weekLog, out);
  return out;
}

/** 의미 있는 기록이 있는지(업무·메모·주차 기록 중 하나라도). */
export function hasContent(data) {
  if (!data) return false;
  const live = (o) => Object.values(o || {}).some((r) => r && !r.deleted);
  return (data.tasks || []).some((t) => !t.deleted) || live(data.notes) || live(data.entries);
}
