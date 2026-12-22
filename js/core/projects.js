// 프로젝트 딸린 업무 (순수 함수). docs/PROJECT-CONCEPT.md ①
// 주간 업무·반복 업무의 projectId로 프로젝트에 딸린다. 새 업무 종류는 없다.
import { isVisible } from "./rules.js?v=80";
import { isOn } from "./modules.js?v=80";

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
