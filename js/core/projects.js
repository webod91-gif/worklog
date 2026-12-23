// 프로젝트 딸린 업무 (순수 함수). docs/PROJECT-CONCEPT.md ①
// 주간 업무·반복 업무의 projectId로 프로젝트에 딸린다. 새 업무 종류는 없다.
import { isVisible } from "./rules.js?v=86";
import { isOn } from "./modules.js?v=86";
import { addDays, diffDays, todayStr } from "./dates.js?v=86";
import { readLeaves, isFullLeave } from "./leave.js?v=86";

// 쓰는 기능에서 프로젝트를 끄면(1.18.0) 연결을 지우지 않고 숨긴다: 고르기·이름 꼬리표·미리 고르기가 모두 없는 것처럼 동작

/** 업무가 딸린 프로젝트. 연결이 없거나 프로젝트가 삭제(묘비)됐으면 null — 되살리면 연결도 돌아온다. */
export function projectOf(data, task) {
  if (!task || !task.projectId || task.type === "project" || !isOn(data, "project")) return null;
  const p = data.tasks.find((t) => t.id === task.projectId);
  return p && p.type === "project" && !p.deleted ? p : null;
}

/** 입력줄·편집 창에서 고를 수 있는 프로젝트: 진행중·보류(삭제·완료 제외). keep: 지금 연결된 프로젝트는 완료여도 남긴다 */
export function projectChoices(data, keep = null) {
  if (!isOn(data, "project")) return [];
  return data.tasks.filter((t) => t.type === "project" && !t.deleted && (t.status !== "done" || t.id === keep));
}

const isOpen = (t) => (t.type === "recurring" ? t.status !== "stopped" : t.status !== "done");

/**
 * 프로젝트에 딸린 업무(삭제 제외). weekId를 주면 그 주차에 보이는 업무(shown)와 그렇지 않은 업무(other)로 나눈다.
 * shown은 미완료 먼저, 그 안에서 주간 업무 → 반복 업무.
 */
export function linkedTasks(data, projectId, weekId = null) {
  const all = data.tasks.filter((t) => !t.deleted && t.type !== "project" && t.projectId === projectId);
  if (!weekId) return { all, shown: all, other: [] };
  const shown = all.filter((t) => isVisible(t, weekId));
  const other = all.filter((t) => !isVisible(t, weekId));
  const rank = (t) => (isOpen(t) ? 0 : 2) + (t.type === "adhoc" ? 0 : 1);
  shown.sort((a, b) => rank(a) - rank(b) || (a.dueDate || "9999").localeCompare(b.dueDate || "9999") || (a.createdAt || "").localeCompare(b.createdAt || ""));
  return { all, shown, other };
}

/**
 * 프로젝트 행 보조 줄 숫자: 그 주차에 보이는 미완료 딸린 업무 수, 그중 마감이 지난 주간 업무 수.
 * → { open, overdue }
 */
export function linkedSummary(data, projectId, weekId, today) {
  const { shown } = linkedTasks(data, projectId, weekId);
  const open = shown.filter(isOpen);
  const overdue = open.filter((t) => t.type === "adhoc" && t.dueDate && t.dueDate < today).length;
  return { open: open.length, overdue };
}

/** 회의·연수 메모의 관련 업무에 프로젝트가 하나뿐이면 그 프로젝트 id(후속 업무 추가 때 미리 고름) */
export function soleNoteProject(data, note) {
  if (!isOn(data, "project")) return null;
  const ids = ((note && note.relatedTaskIds) || []).filter((id) => {
    const t = data.tasks.find((x) => x.id === id);
    return t && t.type === "project" && !t.deleted;
  });
  return ids.length === 1 ? ids[0] : null;
}

// ── ② 멈춘 프로젝트 챙기기 (docs/PROJECT-CONCEPT.md 4장, 앱 1.20.0) ──
// 연결된 업무가 없어도 프로젝트 기록·딸린 업무·관련 메모 중 가장 최근에 고친 날로 판단한다.
// 다음 점검일(reviewAfter)은 프로젝트 레코드에 두어 모든 기기에서 같다. 새 칸은 모두 선택 칸이라 schemaVersion은 그대로.

export const STALE_DAYS = 21; // 진행중: 3주 넘게 기록 없음
export const HOLD_DAYS = 42;  // 보류: 6주 넘게 그대로

/**
 * 프로젝트 자체를 손댄 시각(ISO). [다시 보기]로 다음 점검일만 정한 것은 손댄 것으로 치지 않는다 —
 * 그러면 점검일이 지나도 '최근에 고침'이 되어 다시 짚지 못한다. 그때는 그 전에 손댄 시각(touchedAt)을 쓴다.
 */
export function ownTouch(p) {
  return p.reviewedAt && p.reviewedAt === p.updatedAt ? p.touchedAt || p.createdAt || null : p.updatedAt || p.createdAt || null;
}

/** 마지막으로 손댄 날("YYYY-MM-DD"): 프로젝트 자체·주차 기록·딸린 업무·관련 메모 중 가장 최근 */
export function lastTouched(data, p) {
  let max = ownTouch(p) || "";
  const up = (x) => { if (x && !x.deleted && x.updatedAt && x.updatedAt > max) max = x.updatedAt; };
  const pre = p.id + "|";
  for (const k in data.entries || {}) if (k.startsWith(pre)) up(data.entries[k]);
  data.tasks.forEach((t) => { if (t.projectId === p.id && t.type !== "project") up(t); });
  Object.values(data.notes || {}).forEach((n) => { if (n && (n.relatedTaskIds || []).includes(p.id)) up(n); });
  return max ? todayStr(new Date(max)) : null;
}

/** from 다음 날부터 to까지 지난 날 수. 종일 휴가인 평일은 세지 않는다(18.12 근무일 규칙) */
export function quietDays(from, to, leaves = []) {
  const n = diffDays(from, to);
  if (n <= 0 || !leaves.length) return Math.max(0, n);
  let off = 0;
  for (let d = addDays(from, 1); d <= to; d = addDays(d, 1)) if (isFullLeave(leaves, d)) off += 1;
  return n - off;
}

/**
 * 이번 주에 짚을 프로젝트. → [{ task, reason: "target" | "stale" | "hold", last, days }]
 * 목표일이 지난 진행중 → 3주 넘게 기록 없는 진행중 → 6주 넘게 그대로인 보류. 같은 묶음 안은 오래된 순.
 * 다음 점검일이 오늘보다 뒤면 뺀다. 프로젝트를 끈 동안에는 빈 배열.
 */
export function staleProjects(data, today, weekId) {
  if (!isOn(data, "project")) return [];
  const leaves = readLeaves(data.settings);
  const out = [];
  data.tasks.forEach((p) => {
    if (p.type !== "project" || p.deleted || p.status === "done" || !isVisible(p, weekId)) return;
    if (p.reviewAfter && p.reviewAfter > today) return;
    const last = lastTouched(data, p) || today;
    const days = quietDays(last, today, leaves);
    const reason = p.status === "active" && p.targetDate && p.targetDate < today ? "target"
      : p.status === "active" && days > STALE_DAYS ? "stale"
        : p.status === "hold" && days > HOLD_DAYS ? "hold" : null;
    if (reason) out.push({ task: p, reason, last, days });
  });
  const rank = { target: 0, stale: 1, hold: 2 };
  return out.sort((a, b) => rank[a.reason] - rank[b.reason] || (a.last < b.last ? -1 : a.last > b.last ? 1 : 0));
}
