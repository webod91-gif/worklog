// '오늘' 묶음 계산 (순수 함수). CLAUDE.md 7.5 '오늘' 블록, 18.3 업무 매니저가 같이 쓴다.
// 새 데이터 없이 기존 업무·주차 기록만 읽는다.
import { weekIdOf, weekdayKey, addDays, diffDays, todayStr } from "./dates.js?v=64";
import { isVisible, entryKey } from "./rules.js?v=64";
import { dueSortKey } from "./due.js?v=64";

const WORKDAYS = ["mon", "tue", "wed", "thu", "fri"];

/** 다음 근무일(금요일이면 다음 주 월요일, 주말이면 월요일). */
export function nextWorkday(day) {
  const dk = weekdayKey(day);
  return addDays(day, dk === "fri" ? 3 : dk === "sat" ? 2 : 1);
}

/** 그 주 금요일. */
export function fridayOf(day) {
  return addDays(weekIdOf(day), 4);
}

/**
 * 오늘 기준 묶음.
 * - recurringDaily / recurringToday: 오늘 체크할 매일 업무, 수행 요일을 오늘로 정해 두고 이번 주 아직 안 한 업무
 * - dueTodayAll / overdueAll: 미완료 주간 업무 중 오늘 마감(마감 시간 순)·마감 초과(회신 대기 포함 — '오늘' 목록용)
 * - dueToday / overdue: 위에서 회신 대기를 뺀 것(매니저가 챙길 업무). overdue는 오래된 순
 * - waitingOld: 회신 대기 7일 이상
 * - dueNext: 다음 근무일 마감(회신 대기 제외)
 * - weekLeft: 오늘 다음부터 이번 주 금요일까지 마감인 업무 수(회신 대기 제외)
 * - resolvedToday: 오늘 완료했거나, 오늘 마감을 옮겼거나, 오늘 회신 대기로 둔 주간 업무가 있는지
 */
export function todayAgenda(data, today) {
  const weekId = weekIdOf(today);
  const dk = weekdayKey(today);
  const weekend = !WORKDAYS.includes(dk);
  const visible = (type) => data.tasks.filter((t) => t.type === type && !t.deleted && isVisible(t, weekId));
  const entryOf = (id) => { const e = data.entries[entryKey(id, weekId)]; return e && !e.deleted ? e : {}; };

  const rec = weekend ? [] : visible("recurring");
  const recurringDaily = rec.filter((t) => t.cycle === "daily" && !(entryOf(t.id).checks || {})[dk]);
  const recurringToday = rec.filter((t) => t.cycle !== "daily" && t.weekday === dk && !entryOf(t.id).doneDay);

  const open = visible("adhoc").filter((t) => t.status !== "done" && t.dueDate);
  const byDue = (a, b) => (a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : 0);
  // 오늘 마감은 이른 마감 시간 먼저, 시간 없는 업무는 뒤(v4.14)
  const dueTodayAll = open.filter((t) => t.dueDate === today).sort((a, b) => (dueSortKey(a) < dueSortKey(b) ? -1 : dueSortKey(a) > dueSortKey(b) ? 1 : 0));
  const overdueAll = open.filter((t) => t.dueDate < today).sort(byDue);
  const active = (t) => t.status !== "waiting";
  const next = nextWorkday(today);
  const fri = fridayOf(today);

  const adhocAll = data.tasks.filter((t) => t.type === "adhoc" && !t.deleted);
  const changedToday = (t) => (t.dueHistory || []).some((h) => h.changedAt && todayStr(new Date(h.changedAt)) === today);
  return {
    today, weekId, dk, weekend,
    recurringDaily, recurringToday,
    dueTodayAll, overdueAll,
    dueToday: dueTodayAll.filter(active),
    overdue: overdueAll.filter(active),
    waitingOld: visible("adhoc").filter((t) => t.status === "waiting" && t.waitingSince && diffDays(t.waitingSince, today) >= 7)
      .sort((a, b) => (a.waitingSince < b.waitingSince ? -1 : 1)),
    dueNext: open.filter((t) => active(t) && t.dueDate === next),
    weekLeft: open.filter((t) => active(t) && t.dueDate > today && t.dueDate <= fri).length,
    resolvedToday: adhocAll.some((t) => t.doneDate === today || t.waitingSince === today || changedToday(t)),
  };
}
