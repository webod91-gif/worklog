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
