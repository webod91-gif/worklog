// 주간 마감 점검 대상 판정 (순수 함수). CLAUDE.md 5.5장.
// [새 주차 생성] 시 직전 주차(prevWeekId)를 점검해 빠진 업무를 모은다.
import { addWeeks, addDays } from "./dates.js?v=77";
import { isVisible, entryKey, doneExceptLeave } from "./rules.js?v=77";
import { readLeaves } from "./leave.js?v=77";
import { scoped } from "./modules.js?v=77";

/**
 * 점검 항목 목록.
 * data: { tasks, entries }
 * prevWeekId: 직전(점검 대상) 주차
 * 반환: [{ category, taskId, task, entry }]
 *   category: "progressMissing" | "delayed" | "recurringMissed" | "dueImminent" | "waiting"
 */
export function reviewItems(data, prevWeekId) {
  data = scoped(data); // 끈 구분은 점검하지 않는다(1.18.0)
  const tasks = data.tasks || [];
  const entries = data.entries || {};
  const items = [];
  // "다음 주 금요일" = 만들려는 주차(prev+1)의 금요일
  const nextFriday = addDays(addWeeks(prevWeekId, 1), 4);
  const leaves = readLeaves(data.settings);

  for (const task of tasks) {
    if (task.deleted) continue;
    if (!isVisible(task, prevWeekId)) continue;
    const raw = entries[entryKey(task.id, prevWeekId)];
    const entry = raw && !raw.deleted ? raw : undefined;

    if (task.type === "project" && task.status === "active") {
      // 진척 미기재
      if (!entry || !(entry.progress || "").trim()) {
        items.push({ category: "progressMissing", taskId: task.id, task, entry });
      }
      // 지연 신호(직전 주차 신호등 red)
      if (entry && entry.health === "red") {
        items.push({ category: "delayed", taskId: task.id, task, entry });
      }
    }

    if (task.type === "recurring" && task.status === "active") {
      // 직전 주차가 해당 주기였는데 미수행(isVisible이 주기 포함)
      if (!doneExceptLeave(task, entry, prevWeekId, leaves)) { // 휴가일은 수행 대상에서 뺀다(18.12)
        items.push({ category: "recurringMissed", taskId: task.id, task, entry });
      }
    }

    if (task.type === "adhoc" && task.status !== "done") {
      // 마감 초과·임박(다음 주 금요일까지)
      if (task.dueDate && task.dueDate <= nextFriday) {
        items.push({ category: "dueImminent", taskId: task.id, task, entry });
      }
      // 회신 대기
      if (task.status === "waiting") {
        items.push({ category: "waiting", taskId: task.id, task, entry });
      }
    }
  }
  return items;
}

/** 카테고리별로 묶기. */
export function reviewByCategory(data, prevWeekId) {
  const grouped = { progressMissing: [], delayed: [], recurringMissed: [], dueImminent: [], waiting: [] };
  for (const it of reviewItems(data, prevWeekId)) grouped[it.category].push(it);
  return grouped;
}

/** 점검할 항목이 하나도 없는지. (있으면 점검 화면, 없으면 바로 주차 생성) */
export function hasNothingToReview(data, prevWeekId) {
  return reviewItems(data, prevWeekId).length === 0;
}
