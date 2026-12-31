// '오늘' 묶음 계산 (순수 함수). CLAUDE.md 7.5 '오늘' 블록, 18.3 업무 매니저가 같이 쓴다.
// 새 데이터 없이 기존 업무·주차 기록만 읽는다.
import { weekIdOf, weekdayKey, addDays, diffDays, todayStr } from "./dates.js?v=95";
import { isVisible, entryKey, doneExceptLeave } from "./rules.js?v=95";
import { dueSortKey } from "./due.js?v=95";
import { readLeaves, leaveOn, leavePhase, isWorkday } from "./leave.js?v=95";
import { isHoliday } from "./holidays.js?v=95";
import { scoped } from "./modules.js?v=95";
import { staleProjects } from "./projects.js?v=95";

const WORKDAYS = ["mon", "tue", "wed", "thu", "fri"];

/**
 * 미리 볼 날: 내일부터 다음 근무일까지의 평일(이른 순). 맨 끝이 다음 근무일이다.
 * 평소엔 하루(금요일이면 다음 주 월요일)이고, 사이에 낀 공휴일·종일 휴가도 넣어 그날 마감을 놓치지 않게 한다(1.21.10).
 */
export function previewDays(day, leaves = []) {
  const out = [];
  let d = day;
  for (let i = 0; i < 400; i++) {
    d = addDays(d, 1);
    if (!WORKDAYS.includes(weekdayKey(d))) continue;
    out.push(d);
    if (isWorkday(leaves, d) && !isHoliday(d)) break;
  }
  return out;
}

/** 다음 근무일(주말·공휴일·종일 휴가를 건너뜀). */
export const nextWorkday = (day, leaves = []) => previewDays(day, leaves).pop();

/** 그 주 금요일. */
export function fridayOf(day) {
  return addDays(weekIdOf(day), 4);
}

/** 이번 주 종료 예정일을 그날보다 뒤로 정했는지 — 수행 요일보다 종료 예정일이 우선한다(1.21.8). */
const postponed = (e, day) => !!e.endDate && e.endDate > day;

/**
 * 지난 주차에서 종료 예정일을 이번 주 이후로 미뤘고 아직 안 한 매주·격주·매월 업무(1.21.9).
 * [{ task, weekId: 미룬 주차, endDate }] — 종료 예정일 이른 순. 중단·삭제한 업무는 뺀다.
 */
export function carriedRecurring(data, today) {
  const weekId = weekIdOf(today);
  const byId = new Map(data.tasks.filter((t) => t.type === "recurring" && !t.deleted && t.status !== "stopped" && t.cycle !== "daily").map((t) => [t.id, t]));
  return Object.values(data.entries)
    .filter((e) => e && !e.deleted && e.weekId < weekId && e.endDate && e.endDate >= weekId && !e.doneDay && byId.has(e.taskId))
    .map((e) => ({ task: byId.get(e.taskId), weekId: e.weekId, endDate: e.endDate }))
    .sort((a, b) => (a.endDate < b.endDate ? -1 : a.endDate > b.endDate ? 1 : 0));
}

/**
 * 오늘 기준 묶음.
 * - recurringDaily / recurringToday: 오늘 체크할 매일 업무, 수행 요일을 오늘로 정해 두고 이번 주 아직 안 한 업무
 *   (이번 주 종료 예정일을 오늘보다 뒤로 정했으면 미룬 것이므로 뺀다, 1.21.8)
 * - recurringEnd: 이번 주 종료 예정일이 오늘이거나 지났는데 아직 안 한 반복 업무(위 두 묶음에 이미 있으면 뺀다).
 *   종료 예정일 이른 순. 휴가일은 수행 대상에서 뺀다(doneExceptLeave). 수행 요일을 정해 둔 날이 지나 종료 예정일로 미룬 업무를 놓치지 않게(1.15.2)
 * - recurringCarry / recurringCarryNext: 지난 주차에서 미룬 업무 중 종료 예정일이 오늘이거나 지난 것 / 미리 볼 날인 것(carriedRecurring, 1.21.9)
 * - days: 미리 볼 날(previewDays) — 내일부터 다음 근무일까지. 공휴일·종일 휴가를 건너뛴다(1.21.10). 아래 '다음 근무일'은 모두 이 날들을 뜻한다
 * - recurringNext: 이번 주 종료 예정일이 다음 근무일(금요일이면 월요일)인데 아직 안 한 반복 업무 — '오늘' 목록 내일 미리 보기(1.17.2)
 * - recurringNextPlan: 수행 요일이 다음 근무일인데 그 주에 아직 안 한 매주·격주·매월 업무(1.18.1). [{ task, day: 그날 }]
 * - dueTodayAll / overdueAll: 미완료 주간 업무 중 오늘 마감(마감 시간 순)·마감 초과(회신 대기 포함 — '오늘' 목록용)
 * - dueToday / overdue: 매니저가 챙길 업무 — 위와 같다. 마감이 온 업무는 회신 대기여도 내 마감이라 챙긴다(v4.14, 사용자 결정).
 *   overdue는 오래된 순. 마감이 아직인 회신 대기는 재촉하지 않는다(dueNext·weekLeft에서 뺀다)
 * - waitingOld: 회신 대기 7일 이상
 * - dueNext: 다음 근무일 마감(회신 대기 제외 — 매니저용)
 * - dueNextAll: 다음 근무일(금요일이면 월요일) 마감인 미완료 주간 업무, 회신 대기 포함, 마감 시간 순 — '오늘' 목록 미리 보기용(1.17.1)
 * - weekLeft: 오늘 다음부터 이번 주 금요일까지 마감인 업무 수(회신 대기 제외)
 * - resolvedToday: 오늘 완료했거나 오늘 마감을 옮긴 주간 업무가 있는지(회신 대기로 바꾼 것은 정리가 아니다)
 * - stale: 짚을 프로젝트(core/projects.js staleProjects) — 목표일 지남·3주 넘게 기록 없음·6주 넘은 보류
 * 휴가(18.12, v4.14):
 * - leaveToday: 오늘의 휴가(종일·반차) 또는 null / leave: 휴가 시점(core/leave.js leavePhase) 또는 null
 * - preLeave: 휴가 전 시점에 정할 업무 — 마감이 휴가 전 마지막 근무일 뒤 ~ 복귀일 전(휴가 중)인 미완료(회신 대기 포함).
 *   복귀 뒤 마감은 다녀와서 하면 되므로 묻지 않는다. [그대로 두기]를 고른 업무(leave.keep)도 뺀다(1.14.3, 사용자 결정)
 * - backOverdue / backWaiting: 복귀 첫날, 휴가 중 마감이 지난 업무 수 / 휴가 전부터 회신 대기였던 업무 수(앞에 센 것 제외)
 * - backWaitingList: 위 회신 대기 업무(오래 기다린 순). 복귀 첫날 [살펴보기]에서 회신이 왔는지 하나씩 확인한다(1.16.0)
 */
export function todayAgenda(data, today) {
  data = scoped(data); // 끈 구분(반복 업무 등)은 오늘 묶음·매니저에서 뺀다(1.18.0)
  const weekId = weekIdOf(today);
  const dk = weekdayKey(today);
  const weekend = !WORKDAYS.includes(dk);
  const visible = (type) => data.tasks.filter((t) => t.type === type && !t.deleted && isVisible(t, weekId));
  const entryOf = (id) => { const e = data.entries[entryKey(id, weekId)]; return e && !e.deleted ? e : {}; };

  const rec = weekend ? [] : visible("recurring");
  const recurringDaily = rec.filter((t) => t.cycle === "daily" && !(entryOf(t.id).checks || {})[dk]);
  const recurringToday = rec.filter((t) => t.cycle !== "daily" && t.weekday === dk && !entryOf(t.id).doneDay && !postponed(entryOf(t.id), today));
  const leaves = readLeaves(data.settings);
  const listed = new Set([...recurringDaily, ...recurringToday].map((t) => t.id));
  const recurringEnd = rec.filter((t) => {
    const e = entryOf(t.id);
    return e.endDate && e.endDate <= today && !listed.has(t.id) && !doneExceptLeave(t, e, weekId, leaves);
  }).sort((a, b) => (entryOf(a.id).endDate < entryOf(b.id).endDate ? -1 : 1));
  // 내일 미리 보기(1.17.2): 이번 주 종료 예정일이 다음 근무일(금요일이면 월요일)인데 아직 안 한 반복 업무
  const days = previewDays(today, leaves);
  const recurringNext = rec.filter((t) => {
    const e = entryOf(t.id);
    return days.includes(e.endDate) && !listed.has(t.id) && !doneExceptLeave(t, e, weekId, leaves);
  }).sort((a, b) => (entryOf(a.id).endDate < entryOf(b.id).endDate ? -1 : entryOf(a.id).endDate > entryOf(b.id).endDate ? 1 : 0));
  // 내일 미리 보기(1.18.1): 수행 요일이 다음 근무일인 매주·격주·매월 업무 중 그 주에 아직 안 한 것.
  // 금요일이면 다음 주 월요일 — 다음 주 주기에 해당하는 업무만(그날이 다음 주면 화면에서 오늘 체크칸을 두지 않는다)
  const nextShown = new Set([...listed, ...recurringNext.map((t) => t.id)]);
  const recurringNextPlan = [];
  if (!weekend) for (const day of days) {
    const wk = weekIdOf(day), key = weekdayKey(day);
    for (const t of data.tasks) {
      if (t.type !== "recurring" || t.deleted || t.cycle === "daily" || t.weekday !== key || nextShown.has(t.id) || !isVisible(t, wk)) continue;
      const e = data.entries[entryKey(t.id, wk)];
      if (e && !e.deleted && (e.doneDay || postponed(e, day))) continue;
      nextShown.add(t.id); // 긴 휴가로 같은 요일이 두 번 들어와도 한 번만
      recurringNextPlan.push({ task: t, day });
    }
  }

  const carried = weekend ? [] : carriedRecurring(data, today);
  const recurringCarry = carried.filter((c) => c.endDate <= today);
  const recurringCarryNext = carried.filter((c) => days.includes(c.endDate));

  const open = visible("adhoc").filter((t) => t.status !== "done" && t.dueDate);
  const byDue = (a, b) => (a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : 0);
  // 오늘 마감은 이른 마감 시간 먼저, 시간 없는 업무는 뒤(v4.14)
  const dueTodayAll = open.filter((t) => t.dueDate === today).sort((a, b) => (dueSortKey(a) < dueSortKey(b) ? -1 : dueSortKey(a) > dueSortKey(b) ? 1 : 0));
  const overdueAll = open.filter((t) => t.dueDate < today).sort(byDue);
  const active = (t) => t.status !== "waiting";
  const fri = fridayOf(today);

  const adhocAll = data.tasks.filter((t) => t.type === "adhoc" && !t.deleted);
  const changedToday = (t) => (t.dueHistory || []).some((h) => h.changedAt && todayStr(new Date(h.changedAt)) === today);
  const leave = leavePhase(leaves, today);
  let preLeave = [], backOverdue = 0, backWaitingList = [];
  if (leave && leave.phase === "before") {
    const keep = new Set(leave.keep || []);
    preLeave = open.filter((t) => t.dueDate > leave.lastDay && t.dueDate < leave.returnDay && !keep.has(t.id))
      .sort((a, b) => (dueSortKey(a) < dueSortKey(b) ? -1 : 1));
  }
  if (leave && leave.phase === "return") {
    const back = overdueAll.filter((t) => t.dueDate >= leave.start);
    backOverdue = back.length;
    backWaitingList = visible("adhoc").filter((t) => t.status === "waiting" && t.waitingSince && t.waitingSince < leave.start && !back.includes(t))
      .sort((a, b) => (a.waitingSince < b.waitingSince ? -1 : a.waitingSince > b.waitingSince ? 1 : 0));
  }
  return {
    stale: staleProjects(data, today, weekId), // ② 멈춘 프로젝트(1.20.0) — 언제 말할지는 manager.js가 정한다
    leaveToday: leaveOn(leaves, today), leave, preLeave, backOverdue, backWaiting: backWaitingList.length, backWaitingList,
    today, weekId, dk, weekend,
    recurringDaily, recurringToday, recurringEnd, recurringNext, recurringNextPlan, days, recurringCarry, recurringCarryNext,
    dueTodayAll, overdueAll,
    dueToday: dueTodayAll,
    overdue: overdueAll,
    waitingOld: visible("adhoc").filter((t) => t.status === "waiting" && t.waitingSince && diffDays(t.waitingSince, today) >= 7)
      .sort((a, b) => (a.waitingSince < b.waitingSince ? -1 : 1)),
    dueNext: open.filter((t) => active(t) && days.includes(t.dueDate)),
    dueNextAll: open.filter((t) => days.includes(t.dueDate)).sort((a, b) => (dueSortKey(a) < dueSortKey(b) ? -1 : dueSortKey(a) > dueSortKey(b) ? 1 : 0)),
    weekLeft: open.filter((t) => active(t) && t.dueDate > today && t.dueDate <= fri).length,
    resolvedToday: adhocAll.some((t) => t.doneDate === today || changedToday(t)),
  };
}
