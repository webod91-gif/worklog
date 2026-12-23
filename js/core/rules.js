// 표시·이월·마감 규칙 (순수 함수). CLAUDE.md 3장·4장·5.3~5.4장 기준.
import {
  weekIdOf, weeksBetween, addWeeks, thursdayInfo, diffDays, toDate,
} from "./dates.js?v=87";
import { timeMin } from "./due.js?v=87";
import { readLeaves, workdayKeys } from "./leave.js?v=87";

const DAY_KEYS = ["mon", "tue", "wed", "thu", "fri"];

/**
 * 반복업무가 해당 주차에 표시되는 주기인지. (CLAUDE.md 4.2)
 * daily/weekly: 매 주차. biweekly: 시작 주차로부터 짝수 주. monthly: 그 달의 N주차/마지막.
 */
export function matchesCycle(task, weekId) {
  const startWk = weekIdOf(task.startDate);
  switch (task.cycle) {
    case "daily":
    case "weekly":
      return true;
    case "biweekly":
      return weeksBetween(startWk, weekId) % 2 === 0;
    case "monthly": {
      const info = thursdayInfo(weekId);
      if (task.monthlyWeek === "last") {
        return thursdayInfo(addWeeks(weekId, 1)).month !== info.month;
      }
      return info.nth === Number(task.monthlyWeek);
    }
    default:
      return false;
  }
}

/** 해당 주차에 이 업무를 보여줄지. (CLAUDE.md 5.3) 주차 비교는 YYYY-MM-DD 사전순 = 시간순. */
export function isVisible(task, weekId) {
  if (task.deleted) return false;
  if (task.type === "recurring") {
    if (weekId < weekIdOf(task.startDate)) return false;
    if (task.stoppedWeek && weekId > task.stoppedWeek) return false;
    return matchesCycle(task, weekId);
  }
  // project & adhoc(주간 업무)
  if (weekId < task.createdWeek) return false;
  if (task.doneWeek && weekId > task.doneWeek) return false;
  return true;
}

/**
 * 이번 주 주기에 해당하지 않아 주간 화면 본 목록에 없는 반복 업무의 다음 차례 주차(1.18.1).
 * 등록한 주(createdWeek)부터 보이고, 중단했거나 삭제했으면 null. 그 주에 보이는 업무도 null.
 * 다음 차례가 2년 안에 없으면 null.
 */
export function nextCycleWeek(task, weekId) {
  if (task.type !== "recurring" || task.deleted || task.status === "stopped" || task.stoppedWeek) return null;
  if (task.createdWeek && weekId < task.createdWeek) return null;
  if (isVisible(task, weekId)) return null;
  const startWk = weekIdOf(task.startDate);
  let w = startWk > weekId ? startWk : addWeeks(weekId, 1);
  for (let i = 0; i < 110; i++, w = addWeeks(w, 1)) if (isVisible(task, w)) return w;
  return null;
}

/** N주째 배지 값. (CLAUDE.md 5.4) 등록 주차=1주째. */
export function weekOrdinal(task, weekId) {
  return weeksBetween(task.createdWeek, weekId) + 1;
}

/**
 * 마감 표시 상태. (CLAUDE.md 3장 표) 완료됐거나 마감일이 없으면 null.
 * 반환: { kind, label, tone, display }
 *  tone: "seal"(지연) | "caution"(주의) | "muted"(보조)
 *  display: "badge" | "text"
 */
export function dueStatus(dueDate, today, { done = false, dueTime = null, now = null } = {}) {
  if (done || !dueDate) return null;
  const diff = diffDays(today, dueDate); // 마감 - 오늘
  if (diff < 0) return { kind: "overdue", label: `${-diff}일 초과`, tone: "seal", display: "badge" };
  // 마감 시간(v4.14): 오늘 마감이고 그 시각이 지났으면 '시간 초과'. now = 자정부터 분
  if (diff === 0 && dueTime && now != null && timeMin(dueTime) != null && now >= timeMin(dueTime)) {
    return { kind: "late", label: "시간 초과", tone: "seal", display: "badge" };
  }
  if (diff === 0) return { kind: "today", label: "오늘 마감", tone: "seal", display: "badge" };
  if (diff === 1) return { kind: "tomorrow", label: "내일 마감", tone: "caution", display: "badge" };
  // 오늘이 금요일이고 마감이 다음 주 월요일(주말 사이)
  if (diff === 3 && toDate(today).getDay() === 5) {
    return { kind: "monday", label: "월요일 마감", tone: "caution", display: "badge" };
  }
  if (diff <= 3) return { kind: "soon", label: `D-${diff}`, tone: "caution", display: "text" };
  return { kind: "far", label: `D-${diff}`, tone: "muted", display: "text" };
}

/**
 * 완료(취소선) 여부. (CLAUDE.md 4.4)
 * project/adhoc: status==="done". recurring-daily: 5일 모두 체크. 그 외 반복: doneDay 있음.
 */
export function isStruck(task, entry) {
  if (task.type === "project" || task.type === "adhoc") return task.status === "done";
  if (task.type === "recurring") {
    if (!entry) return false;
    if (task.cycle === "daily") {
      const c = entry.checks || {};
      return DAY_KEYS.every((k) => c[k] === true);
    }
    return entry.doneDay != null;
  }
  return false;
}

/** entries 객체에서 키를 만든다. */
export function entryKey(taskId, weekId) {
  return `${taskId}|${weekId}`;
}

/**
 * 마감 예정일 변경 기록을 추가한다. (CLAUDE.md 4.3) 순수 함수: 새 dueHistory 배열 반환.
 * 날짜·시간이 모두 같으면 변화 없음으로 보고 그대로 반환.
 * 마감 시간(v4.14)이 앞뒤 어느 쪽에라도 있으면 fromTime·toTime도 남긴다. 같은 날 안에서
 * 시간만 바꾼 기록은 from === to라 연기 횟수(deferralCount)에 들지 않는다.
 */
export function recordDueChange(dueHistory, from, to, changedAt, fromTime = null, toTime = null) {
  const hist = Array.isArray(dueHistory) ? dueHistory.slice() : [];
  const ft = from ? fromTime || null : null, tt = to ? toTime || null : null;
  if ((from ?? null) === (to ?? null) && ft === tt) return hist;
  const rec = { from: from ?? null, to: to ?? null, changedAt };
  if (ft || tt) Object.assign(rec, { fromTime: ft, toTime: tt });
  hist.push(rec);
  return hist;
}

/** 연기 횟수: from·to가 모두 있고 "더 늦은 날짜"로 바꾼 경우만 센다. (CLAUDE.md 4.3) */
export function deferralCount(dueHistory) {
  if (!Array.isArray(dueHistory)) return 0;
  return dueHistory.filter((h) => h.from && h.to && h.to > h.from).length;
}

/** 최초 마감 예정일: 첫 기록의 from(있으면), 없으면 첫 기록의 to, 기록 없으면 current. */
export function originalDue(dueHistory, current = null) {
  if (!Array.isArray(dueHistory) || dueHistory.length === 0) return current;
  return dueHistory[0].from ?? dueHistory[0].to ?? current;
}

/**
 * weekId보다 "이전" 주차 중, filterFn을 만족하는 가장 최근 entry.
 * (지난주 진척사항·차주 계획·직전 신호등·직전 미수행 판정에 사용. CLAUDE.md 5.4)
 * entriesByKey: { "taskId|weekId": Entry }, weeks: 생성된 주차 ID 배열(정렬 무관).
 * 반환: { weekId, entry } 또는 null.
 */
export function latestPriorEntry(entriesByKey, weeks, taskId, beforeWeekId, filterFn = () => true) {
  const prior = weeks
    .filter((w) => w < beforeWeekId)
    .sort()
    .reverse();
  for (const w of prior) {
    const e = entriesByKey[entryKey(taskId, w)];
    if (e && !e.deleted && filterFn(e, w)) return { weekId: w, entry: e };
  }
  return null;
}

// ── 표시 순서 (드래그 정렬) ──
// 배열 순서 대신 task.order 숫자로 순서를 정한다. 없으면 등록 시각(ms).
// 순서를 바꾼 업무 하나만 order·updatedAt이 바뀌므로 기기 간 병합에서도 순서가 유지된다.

/** 정렬 키. */
export function orderKey(task) {
  if (typeof task.order === "number") return task.order;
  return Date.parse(task.createdAt || "") || 0;
}

/** order 순(동률은 id 순)으로 정렬한 새 배열. */
export function sortByOrder(list) {
  return list.slice().sort((a, b) => orderKey(a) - orderKey(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * dragId 업무를 targetId 업무 바로 앞으로 옮길 때의 새 order 값.
 * list: 같은 구분의 업무 목록(순서 무관). 옮길 수 없으면 null.
 */
export function orderBefore(list, dragId, targetId) {
  if (!dragId || dragId === targetId) return null;
  const rest = sortByOrder(list.filter((t) => t.id !== dragId));
  const ti = rest.findIndex((t) => t.id === targetId);
  if (ti < 0) return null;
  const next = orderKey(rest[ti]);
  const prev = ti > 0 ? orderKey(rest[ti - 1]) : next - 60000;
  return (prev + next) / 2;
}

// ── 상태 변경 (4.3 회신 대기, 5.3 완료·중단 주차) ──
/**
 * 상태를 바꾸고 따라오는 값을 맞춘다. task를 직접 바꾸고 돌려준다(updatedAt은 호출하는 쪽에서).
 * - 완료(project·adhoc): doneWeek=weekId, doneDate=today / 되돌리면 null
 * - 중단(recurring): stoppedWeek·stoppedDate / 되돌리면 null
 * - 회신 대기(adhoc): waitingSince=today / 다른 상태로 바꾸면 null (대기 대상 텍스트는 유지)
 */
export function applyStatus(task, status, { weekId, today }) {
  if (!status || task.status === status) return task;
  task.status = status;
  if (task.type === "project" || task.type === "adhoc") {
    const done = status === "done";
    task.doneWeek = done ? weekId : null;
    task.doneDate = done ? today : null;
  }
  if (task.type === "recurring") {
    const stopped = status === "stopped";
    task.stoppedWeek = stopped ? weekId : null;
    task.stoppedDate = stopped ? today : null;
  }
  if (task.type === "adhoc") task.waitingSince = status === "waiting" ? today : null;
  return task;
}

// ── 직전 미수행 (4.2, 5.4) ──
/** weekId 이전의 생성된 주차 중, 이 반복업무가 표시되는(주기상 해당) 가장 최근 주차. 없으면 null. */
export function prevCycleWeek(task, weeks, weekId) {
  const prior = weeks.filter((w) => w < weekId).sort().reverse();
  return prior.find((w) => isVisible(task, w)) || null;
}

/**
 * 휴가를 뺀 수행 여부(18.12): 매일 주기는 그 주 근무일(종일 휴가가 아닌 평일)만 체크했으면 수행,
 * 매주·격주·매월은 그 주 근무일이 하루도 없으면 수행 대상이 아니다(수행으로 본다).
 */
export function doneExceptLeave(task, entry, weekId, leaves) {
  if (task.type !== "recurring" || !leaves || !leaves.length) return isStruck(task, entry);
  const days = workdayKeys(leaves, weekId);
  if (!days.length) return true;
  if (task.cycle === "daily") { const c = (entry && entry.checks) || {}; return days.every((k) => c[k] === true); }
  return isStruck(task, entry);
}

/** 직전 해당 주차에 수행하지 않았는지. 직전 해당 주차가 없으면 false. 휴가일은 수행 대상에서 뺀다. */
export function missedPrev(task, data, weekId) {
  const w = prevCycleWeek(task, data.weeks || [], weekId);
  if (!w) return false;
  const e = (data.entries || {})[entryKey(task.id, w)];
  return !doneExceptLeave(task, e && !e.deleted ? e : undefined, w, readLeaves(data.settings));
}
