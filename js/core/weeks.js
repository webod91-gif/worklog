// 주차 생성·삭제 (순수 함수).
// 주차 삭제는 기록이 하나도 없는 주차만 허용한다(실수로 만든 주차 정리용).
// 여러 기기 병합에서 삭제가 되살아나지 않도록 weekLog에 주차별 마지막 생성·삭제 시각을 남긴다.
//   weekLog: { "<weekId>": { deleted: boolean, at: ISO } }

const ENTRY_FIELDS = ["comment", "progress", "nextPlan", "health", "doneDay", "endDate"];

/** 주차 기록(entry)에 의미 있는 내용이 있는지. */
export function entryHasContent(e) {
  if (!e || e.deleted) return false;
  if (ENTRY_FIELDS.some((f) => e[f] != null && String(e[f]).trim() !== "")) return true;
  return !!(e.checks && Object.values(e.checks).some(Boolean));
}

/** 주차에 남은 기록 수. 업무 등록·완료·중단, 주차별 입력, 회의·연수 메모. */
export function weekRecords(data, weekId) {
  const tasks = (data.tasks || []).filter((t) => !t.deleted &&
    (t.createdWeek === weekId || t.doneWeek === weekId || t.stoppedWeek === weekId)).length;
  const entries = Object.values(data.entries || {}).filter((e) => e && e.weekId === weekId && entryHasContent(e)).length;
  const notes = Object.values(data.notes || {}).filter((n) => n && !n.deleted && n.weekId === weekId).length;
  return { tasks, entries, notes, total: tasks + entries + notes };
}

/** 이 주차를 지울 수 있는지. → { ok, reason } */
export function canDeleteWeek(data, weekId, thisWeekId) {
  const weeks = data.weeks || [];
  if (!weeks.includes(weekId)) return { ok: false, reason: "없는 주차입니다." };
  if (weeks.length <= 1) return { ok: false, reason: "주차가 하나뿐이라 지울 수 없습니다." };
  if (weekId === thisWeekId) return { ok: false, reason: "이번 주는 지울 수 없습니다." };
  const r = weekRecords(data, weekId);
  if (r.total) {
    const parts = [];
    if (r.tasks) parts.push(`업무 ${r.tasks}건`);
    if (r.entries) parts.push(`주차 기록 ${r.entries}건`);
    if (r.notes) parts.push(`메모 ${r.notes}건`);
    return { ok: false, reason: `이 주차에 ${parts.join(", ")}이 있어 지울 수 없습니다. 기록이 없는 주차만 지울 수 있습니다.` };
  }
  return { ok: true, reason: "" };
}

/** 주차 추가(제자리 변경). */
export function addWeek(data, weekId, nowIso) {
  if (!data.weeks.includes(weekId)) data.weeks = [...data.weeks, weekId].sort();
  data.weekLog = { ...(data.weekLog || {}), [weekId]: { deleted: false, at: nowIso } };
  return data;
}

/** 주차 삭제(제자리 변경). canDeleteWeek로 먼저 확인한다. */
export function removeWeek(data, weekId, nowIso) {
  data.weeks = data.weeks.filter((w) => w !== weekId);
  data.weekLog = { ...(data.weekLog || {}), [weekId]: { deleted: true, at: nowIso } };
  return data;
}

/** weekLog 병합: 주차마다 at이 늦은 쪽, 같으면 원격. */
export function mergeWeekLog(local = {}, remote = {}) {
  const out = {};
  for (const k of new Set([...Object.keys(local || {}), ...Object.keys(remote || {})])) {
    const a = (local || {})[k], b = (remote || {})[k];
    out[k] = !a ? b : !b ? a : (a.at || "") > (b.at || "") ? a : b;
  }
  return out;
}

/**
 * 병합 후 주차 목록: 양쪽 합집합에서 삭제된 주차를 뺀다.
 * 단, 삭제된 주차에 다른 기기가 그사이 기록을 남겼다면 기록이 숨지 않도록 남긴다.
 */
export function resolveWeeks(weeks, weekLog, data) {
  return [...new Set(weeks)].filter((w) => {
    const l = weekLog && weekLog[w];
    return !(l && l.deleted) || weekRecords(data, w).total > 0;
  }).sort();
}
