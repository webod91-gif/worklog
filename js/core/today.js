// '오늘' 묶음 계산 (순수 함수). CLAUDE.md 7.5 '오늘' 블록, 18.3 업무 매니저가 같이 쓴다.
// 새 데이터 없이 기존 업무·주차 기록만 읽는다.
import { weekIdOf, weekdayKey, addDays, diffDays, todayStr } from "./dates.js?v=66";
import { isVisible, entryKey } from "./rules.js?v=66";
import { dueSortKey } from "./due.js?v=66";
import { readLeaves, leaveOn, leavePhase, nextWork } from "./leave.js?v=66";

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
 * - waitingDue: 오늘 마감이거나 마감이 지난 회신 대기 업무 수('오늘' 목록에는 '회신 대기'로 보임)
 * - resolvedToday: 오늘 완료했거나, 오늘 마감을 옮겼거나, 오늘 회신 대기로 둔 주간 업무가 있는지
 * 휴가(18.12, v4.14):
 * - leaveToday: 오늘의 휴가(종일·반차) 또는 null / leave: 휴가 시점(core/leave.js leavePhase) 또는 null
 * - preLeave: 휴가 전 시점에 정할 업무 — 마감이 휴가 전 마지막 근무일 뒤 ~ 복귀일 다음 근무일인 미완료(회신 대기 제외).
 *   휴가 전 시점에 [복귀 후로 옮기기]로 마감을 복귀일로 옮긴 업무는 이미 정한 것으로 보고 뺀다
 * - backOverdue / backWaiting: 복귀 첫날, 휴가 중 마감이 지난 업무 수 / 휴가 전부터 회신 대기였던 업무 수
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
  const leaves = readLeaves(data.settings);
  const leave = leavePhase(leaves, today);
  let preLeave = [], backOverdue = 0, backWaiting = 0;
  if (leave && leave.phase === "before") {
    const until = nextWork(leaves, leave.returnDay);
    // [복귀 후로 옮기기]로 이미 정한 업무: 휴가 전 시점에 마감을 복귀일로 옮긴 기록이 마지막이면 다시 묻지 않는다
    const decided = (t) => {
      const h = (t.dueHistory || [])[(t.dueHistory || []).length - 1];
      return !!h && t.dueDate === leave.returnDay && h.to === leave.returnDay && h.from !== h.to && !!h.changedAt && todayStr(new Date(h.changedAt)) >= leave.preStart;
    };
    preLeave = open.filter((t) => active(t) && t.dueDate > leave.lastDay && t.dueDate <= until && !decided(t))
      .sort((a, b) => (dueSortKey(a) < dueSortKey(b) ? -1 : 1));
  }
  if (leave && leave.phase === "return") {
    backOverdue = overdueAll.filter((t) => active(t) && t.dueDate >= leave.start).length;
    backWaiting = visible("adhoc").filter((t) => t.status === "waiting" && t.waitingSince && t.waitingSince < leave.start).length;
  }
  return {
    leaveToday: leaveOn(leaves, today), leave, preLeave, backOverdue, backWaiting,
    today, weekId, dk, weekend,
    recurringDaily, recurringToday,
    dueTodayAll, overdueAll,
    dueToday: dueTodayAll.filter(active),
    overdue: overdueAll.filter(active),
    waitingOld: visible("adhoc").filter((t) => t.status === "waiting" && t.waitingSince && diffDays(t.waitingSince, today) >= 7)
      .sort((a, b) => (a.waitingSince < b.waitingSince ? -1 : 1)),
    dueNext: open.filter((t) => active(t) && t.dueDate === next),
    weekLeft: open.filter((t) => active(t) && t.dueDate > today && t.dueDate <= fri).length,
    waitingDue: [...dueTodayAll, ...overdueAll].filter((t) => !active(t)).length,
    resolvedToday: adhocAll.some((t) => t.doneDate === today || t.waitingSince === today || changedToday(t)),
  };
}
