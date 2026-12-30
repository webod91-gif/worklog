// '오늘' 묶음: 반복 업무 종료 예정일 (CLAUDE.md 7.5, 1.15.2)
import { test } from "node:test";
import assert from "node:assert/strict";
import { todayAgenda } from "../js/core/today.js";
import { managerSays, managerPrefs } from "../js/core/manager.js";

const W = "2026-12-14"; // 월요일
const THU = "2026-12-17";
const rec = (id, cycle, weekday = null) =>
  ({ id, type: "recurring", title: id, cycle, weekday, monthlyWeek: null, startDate: "2026-12-01", status: "active", createdWeek: "2026-11-30" });
const entry = (taskId, fields) => ({ taskId, weekId: W, updatedAt: "t", ...fields });
const data = (tasks, entries = {}, settings = {}) => ({ tasks, entries, weeks: [W], notes: {}, settings });

test("수요일로 정한 매주 업무를 종료 예정일 목요일로 미루면 목요일 '오늘'에 나온다", () => {
  const t = rec("teaMeeting", "weekly", "wed");
  const ag = todayAgenda(data([t], { [`teaMeeting|${W}`]: entry("teaMeeting", { endDate: THU }) }), THU);
  assert.deepEqual(ag.recurringToday.map((x) => x.id), []);
  assert.deepEqual(ag.recurringEnd.map((x) => x.id), ["teaMeeting"]);
});

test("종료 예정일이 지났는데 안 한 업무도 나오고, 이른 날짜 먼저", () => {
  const d = data([rec("a", "weekly", "mon"), rec("b", "biweekly", "tue")], {
    [`a|${W}`]: entry("a", { endDate: THU }),
    [`b|${W}`]: entry("b", { endDate: "2026-12-15" }),
  });
  assert.deepEqual(todayAgenda(d, THU).recurringEnd.map((x) => x.id), ["b", "a"]);
});

test("이미 했거나, 종료 예정일이 아직이거나, 없으면 나오지 않는다", () => {
  const d = data([rec("done", "weekly", "wed"), rec("later", "weekly", "wed"), rec("none", "weekly", "wed")], {
    [`done|${W}`]: entry("done", { endDate: THU, doneDay: "thu" }),
    [`later|${W}`]: entry("later", { endDate: "2026-12-18" }),
  });
  assert.deepEqual(todayAgenda(d, THU).recurringEnd, []);
});

test("수행 요일이 오늘이라 이미 목록에 있으면 두 번 넣지 않는다", () => {
  const d = data([rec("w", "weekly", "thu"), rec("d", "daily")], {
    [`w|${W}`]: entry("w", { endDate: THU }),
    [`d|${W}`]: entry("d", { endDate: THU, checks: { mon: true } }),
  });
  const ag = todayAgenda(d, THU);
  assert.deepEqual(ag.recurringToday.map((x) => x.id), ["w"]);
  assert.deepEqual(ag.recurringDaily.map((x) => x.id), ["d"]);
  assert.deepEqual(ag.recurringEnd, []);
});

test("매일 업무: 오늘은 했지만 앞선 근무일을 빠뜨렸으면 나오고, 휴가일은 빼고 본다", () => {
  const t = rec("d", "daily");
  const checks = { mon: true, tue: true, thu: true };
  const ents = { [`d|${W}`]: entry("d", { endDate: THU, checks }) };
  assert.deepEqual(todayAgenda(data([t], ents), THU).recurringEnd.map((x) => x.id), ["d"]);
  // 수요일 종일 휴가 + 금요일도 휴가 → 근무일(월·화·목) 모두 했으므로 나오지 않음
  const leaves = [{ id: "v", start: "2026-12-16", end: "2026-12-16", kind: "full" }, { id: "v2", start: "2026-12-18", end: "2026-12-18", kind: "full" }];
  assert.deepEqual(todayAgenda(data([t], ents, { leaves }), THU).recurringEnd, []);
});

test("주말에는 나오지 않는다", () => {
  const d = data([rec("w", "weekly", "wed")], { [`w|${W}`]: entry("w", { endDate: THU }) });
  assert.deepEqual(todayAgenda(d, "2026-12-19").recurringEnd, []);
});

test("꼼꼼히: 종료 예정일이 온 반복 업무도 '오늘 확인할 반복 업무' 수에 든다", () => {
  const d = data([rec("w", "weekly", "wed")], { [`w|${W}`]: entry("w", { endDate: THU }) });
  const say = managerSays(todayAgenda(d, THU), { now: 10 * 60, prefs: managerPrefs({ manager: { tone: "thorough" } }) });
  assert.equal(say.extra, "오늘 확인할 반복 업무는 1개예요.");
});

// '오늘' 목록 내일 마감 미리 보기 (1.17.1)
const adhoc = (id, dueDate, extra = {}) =>
  ({ id, type: "adhoc", title: id, department: "", status: "todo", dueDate, dueTime: null, createdWeek: W, dueHistory: [], ...extra });

test("내일 마감인 미완료 주간 업무가 dueNextAll에 마감 시간 순으로 나온다(회신 대기 포함, 완료 제외)", () => {
  const d = data([
    adhoc("late", "2026-12-18"),
    adhoc("early", "2026-12-18", { dueTime: "10:00" }),
    adhoc("wait", "2026-12-18", { status: "waiting", dueTime: "15:00" }),
    adhoc("done", "2026-12-18", { status: "done", doneWeek: W }),
    adhoc("today", THU), adhoc("after", "2026-12-21"),
  ]);
  const ag = todayAgenda(d, THU);
  assert.deepEqual(ag.dueNextAll.map((x) => x.id), ["early", "wait", "late"]);
  assert.deepEqual(ag.dueNext.map((x) => x.id).sort(), ["early", "late"]); // 매니저용은 그대로 회신 대기 제외
});

test("금요일에는 다음 주 월요일 마감을 미리 보여 준다(토요일 마감은 없음)", () => {
  const d = data([adhoc("mon", "2026-12-21"), adhoc("sat", "2026-12-19")]);
  assert.deepEqual(todayAgenda(d, "2026-12-18").dueNextAll.map((x) => x.id), ["mon"]);
});

// 내일 종료 예정 반복 업무 미리 보기 (1.17.2)
test("종료 예정일이 내일인데 안 한 반복 업무가 recurringNext에 나온다(이미 했으면 빼고, 수행 요일이 오늘이어도 미룬 것으로 본다)", () => {
  const d = data([rec("next", "weekly", "mon"), rec("done", "weekly", "mon"), rec("todayW", "weekly", "thu"), rec("later", "biweekly", "tue")], {
    [`next|${W}`]: entry("next", { endDate: "2026-12-18" }),
    [`done|${W}`]: entry("done", { endDate: "2026-12-18", doneDay: "wed" }),
    [`todayW|${W}`]: entry("todayW", { endDate: "2026-12-18" }),
    [`later|${W}`]: entry("later", { endDate: "2026-12-21" }),
  });
  const ag = todayAgenda(d, THU);
  assert.deepEqual(ag.recurringNext.map((x) => x.id), ["next", "todayW"]);
  assert.deepEqual(ag.recurringToday, []);
});

// 종료 예정일로 미룬 업무 (1.21.8)
test("수행 요일이 오늘이어도 종료 예정일을 더 뒤로 정했으면 '오늘 예정'이 아니고, 그날이 되면 나온다", () => {
  const WED = "2026-12-16", FRI = "2026-12-18";
  const d = data([rec("w", "weekly", "wed")], { [`w|${W}`]: entry("w", { endDate: FRI }) });
  const wed = todayAgenda(d, WED);
  assert.deepEqual([wed.recurringToday, wed.recurringEnd, wed.recurringNext], [[], [], []]);
  assert.deepEqual(todayAgenda(d, THU).recurringNext.map((x) => x.id), ["w"]);
  assert.deepEqual(todayAgenda(d, FRI).recurringEnd.map((x) => x.id), ["w"]);
});

test("수행 요일이 내일인 업무도 종료 예정일을 더 뒤로 정했으면 '내일 예정'에 넣지 않는다", () => {
  const d = data([rec("w", "weekly", "wed")], { [`w|${W}`]: entry("w", { endDate: "2026-12-18" }) });
  assert.deepEqual(todayAgenda(d, "2026-12-15").recurringNextPlan, []);
});

test("금요일에는 종료 예정일이 다음 주 월요일인 반복 업무를 미리 보여 준다", () => {
  const d = data([rec("m", "weekly", "tue")], { [`m|${W}`]: entry("m", { endDate: "2026-12-21" }) });
  assert.deepEqual(todayAgenda(d, "2026-12-18").recurringNext.map((x) => x.id), ["m"]);
});

// 수행 요일이 내일인 반복 업무 미리 보기 (1.18.1)
test("수행 요일이 내일인데 이번 주에 안 한 반복 업무가 recurringNextPlan에 나온다(매일·이미 함·종료 예정으로 이미 나온 업무 제외)", () => {
  const d = data([rec("fri", "weekly", "fri"), rec("friDone", "weekly", "fri"), rec("daily", "daily"), rec("friEnd", "weekly", "fri"), rec("wed", "weekly", "wed")], {
    [`friDone|${W}`]: entry("friDone", { doneDay: "tue" }),
    [`friEnd|${W}`]: entry("friEnd", { endDate: "2026-12-18" }),
  });
  const ag = todayAgenda(d, THU);
  assert.deepEqual(ag.recurringNextPlan.map((x) => x.id), ["fri"]);
  assert.deepEqual(ag.recurringNext.map((x) => x.id), ["friEnd"]);
  assert.equal(ag.nextSameWeek, true);
});

test("금요일에는 다음 주 월요일 수행 업무 중 다음 주 주기에 해당하는 것만", () => {
  // 격주 시작 12/14 주 → 12/21 주는 쉬는 주, 매주는 해당
  const d = data([rec("wk", "weekly", "mon"), { ...rec("bi", "biweekly", "mon"), startDate: "2026-12-14" }]);
  const ag = todayAgenda(d, "2026-12-18");
  assert.deepEqual(ag.recurringNextPlan.map((x) => x.id), ["wk"]);
  assert.equal(ag.nextSameWeek, false);
});
