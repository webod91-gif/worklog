// 앱 안 업무 매니저 (CLAUDE.md 18장, 시나리오 39~44)
import { test } from "node:test";
import assert from "node:assert/strict";
import { todayAgenda, nextWorkday } from "../js/core/today.js";
import { managerSays, managerPrefs, slotOf, decideList, moveChoices, toMin, managerKey } from "../js/core/manager.js";
import { addDays } from "../js/core/dates.js";

const W = "2026-12-07"; // 월요일
const adhoc = (id, dueDate, status = "todo", extra = {}) =>
  ({ id, type: "adhoc", title: id, department: "부", dueDate, status, createdWeek: W, dueHistory: [], ...extra });
const data = (tasks, entries = {}) => ({ tasks, entries, weeks: [W], notes: {}, settings: {} });
const P = managerPrefs({}); // 보통·09:00~18:00
const at = (h, m = 0) => h * 60 + m;

function sample() {
  return data([
    adhoc("a1", "2026-12-10"), adhoc("a2", "2026-12-10", "doing"), adhoc("a3", "2026-12-08"),
    adhoc("a4", "2026-12-09", "waiting", { waitingSince: "2026-12-01", waitingFor: "의견" }),
    adhoc("a5", "2026-12-11"), adhoc("a6", "2026-12-16"), adhoc("a7", null),
    { id: "r1", type: "recurring", title: "일일", cycle: "daily", startDate: "2026-12-01", status: "active" },
    { id: "r2", type: "recurring", title: "주간", cycle: "weekly", weekday: "thu", startDate: "2026-12-01", status: "active" },
  ]);
}

test("기본 설정: 보통·09:00~18:00, 잘못된 근무 시간은 기본값", () => {
  assert.deepEqual(P, { tone: "normal", start: 540, end: 1080 });
  assert.deepEqual(managerPrefs({ manager: { tone: "quiet", start: "08:00", end: "17:30" } }), { tone: "quiet", start: 480, end: 1050 });
  assert.deepEqual(managerPrefs({ manager: { tone: "??", start: "18:00", end: "09:00" } }), P);
  assert.equal(toMin("25:00"), null);
});

test("오늘 묶음: 회신 대기·마감 미정은 매니저 대상이 아니다(시나리오 43)", () => {
  const ag = todayAgenda(sample(), "2026-12-10");
  assert.deepEqual(ag.dueToday.map((t) => t.id), ["a1", "a2"]);
  assert.deepEqual(ag.overdue.map((t) => t.id), ["a3"]);
  assert.deepEqual(ag.overdueAll.map((t) => t.id), ["a3", "a4"]); // '오늘' 목록에는 그대로 보인다
  assert.deepEqual(ag.waitingOld.map((t) => t.id), ["a4"]);
  assert.deepEqual(ag.dueNext.map((t) => t.id), ["a5"]);
  assert.deepEqual(ag.recurringDaily.map((t) => t.id), ["r1"]);
  assert.deepEqual(ag.recurringToday.map((t) => t.id), ["r2"]);
  assert.equal(ag.weekLeft, 1);
});

test("시나리오 39: 오전엔 건수와 [정리하기]", () => {
  const s = managerSays(todayAgenda(sample(), "2026-12-10"), { now: at(9, 30), prefs: P });
  assert.equal(s.kind, "morning");
  assert.equal(s.text, "좋은 아침입니다. 오늘 마감 2건, 밀린 업무 1건이에요. 커피 한 잔 하고 시작하시죠.");
  assert.equal(s.action, true);
  assert.deepEqual(s.decide.map((t) => t.id), ["a3", "a1", "a2"]); // 밀린 업무 먼저
});

test("시간대 경계", () => {
  assert.equal(slotOf(at(8, 59), P), "pre");
  assert.equal(slotOf(at(9), P), "morning");
  assert.equal(slotOf(at(11), P), "noon");
  assert.equal(slotOf(at(13, 30), P), "afternoon");
  assert.equal(slotOf(at(17), P), "wrap");
  assert.equal(slotOf(at(18), P), "after");
  assert.equal(slotOf(at(16, 30), { start: 480, end: 1050 }), "wrap"); // 퇴근 17:30이면 16:30부터
});

test("시나리오 41: 이따 다시는 마감을 바꾸지 않고 그 시각까지만 뺀다", () => {
  const d = sample();
  const ag = todayAgenda(d, "2026-12-10");
  const snooze = { a3: at(10, 30) };
  const before = decideList(ag, at(9, 30), snooze);
  assert.deepEqual(before.decide.map((t) => t.id), ["a1", "a2"]);
  assert.deepEqual(before.snoozed.map((t) => t.id), ["a3"]);
  assert.equal(d.tasks.find((t) => t.id === "a3").dueDate, "2026-12-08");
  assert.deepEqual(decideList(ag, at(10, 30), snooze).decide.map((t) => t.id), ["a3", "a1", "a2"]); // 시각이 되면 돌아온다
  const all = { a1: at(11), a2: at(11), a3: at(10, 30) };
  const s = managerSays(ag, { now: at(9, 30), prefs: P, snooze: all });
  assert.equal(s.kind, "snoozed");
  assert.equal(s.text, "알겠습니다. 10:30에 다시 여쭐게요.");
  // 조용히: 앱 밖 알림이 없으므로 "다시 알림"이라 하지 않는다(18.5)
  assert.equal(managerSays(ag, { now: at(9, 30), prefs: { ...P, tone: "quiet" }, snooze: all }).text, "10:30에 다시 확인");
  assert.equal(s.action, false);
});

test("시나리오 42: 모두 처리하면 '모두 정리', 시각에 맞는 인사", () => {
  const d = sample();
  const now = "2026-12-10T01:00:00.000Z"; // 한국 10:00
  for (const id of ["a1", "a2"]) Object.assign(d.tasks.find((t) => t.id === id), { status: "done", doneDate: "2026-12-10" });
  const a3 = d.tasks.find((t) => t.id === "a3");
  a3.dueHistory = [{ from: "2026-12-08", to: "2026-12-11", changedAt: now }];
  a3.dueDate = "2026-12-11";
  const ag = todayAgenda(d, "2026-12-10");
  assert.equal(ag.resolvedToday, true);
  assert.equal(managerSays(ag, { now: at(10), prefs: P }).text, "오늘 마감은 모두 정리했습니다. 이제 다른 일에 집중하셔도 됩니다.");
  const late = managerSays(ag, { now: at(17, 10), prefs: P });
  assert.equal(late.kind, "done");
  assert.equal(late.text, "오늘 마감은 모두 정리했습니다. 마음 편히 퇴근하세요.");
  assert.equal(late.action, false);
});

test("정할 업무가 처음부터 없으면 이번 주 남은 마감을 알려 준다", () => {
  const ag = todayAgenda(sample(), "2026-12-07"); // 월요일: 아직 마감 지난 업무 없음
  const s = managerSays(ag, { now: at(10), prefs: P });
  assert.equal(s.kind, "none");
  assert.equal(s.text, "오늘 마감 업무는 없습니다. 이번 주 남은 마감 4건.");
});

test("시나리오 44: 주말·쉬는 날엔 재촉하지 않고, 끔이면 말하지 않는다", () => {
  const sat = managerSays(todayAgenda(sample(), "2026-12-12"), { now: at(10), prefs: P });
  assert.equal(sat.kind, "weekend"); assert.equal(sat.action, false);
  const off = managerSays(todayAgenda(sample(), "2026-12-10"), { now: at(10), prefs: P, dayOff: true });
  assert.equal(off.kind, "dayoff"); assert.equal(off.action, false);
  assert.equal(managerSays(todayAgenda(sample(), "2026-12-10"), { now: at(10), prefs: { ...P, tone: "off" } }), null);
  assert.equal(managerKey(null), "off");
});

test("말투: 조용히는 사실만, 꼼꼼히는 한 문장만 덧붙인다", () => {
  const ag = todayAgenda(sample(), "2026-12-10");
  assert.equal(managerSays(ag, { now: at(18, 30), prefs: { ...P, tone: "quiet" } }).text, "오늘 마감 2건 · 밀린 업무 1건");
  const th = managerSays(ag, { now: at(17, 15), prefs: { ...P, tone: "thorough" } });
  assert.equal(th.text, "퇴근 한 시간 전입니다. 남은 3건, 끝내든 날짜를 옮기든 정해 주세요.");
  assert.equal(th.extra, "회신 대기 9일째인 업무가 있어요. 한 번 확인해 보시겠어요?");
  assert.equal(managerSays(ag, { now: at(17, 15), prefs: P }).extra, "");
});

test("금요일: 다음 근무일은 월요일, 날짜 옮기기 선택지", () => {
  assert.equal(nextWorkday("2026-12-11"), "2026-12-14");
  assert.deepEqual(moveChoices("2026-12-11", addDays), [["다음 주 월요일", "2026-12-14"]]);
  assert.deepEqual(moveChoices("2026-12-10", addDays), [["내일", "2026-12-11"], ["다음 주 월요일", "2026-12-14"]]);
  assert.deepEqual(moveChoices("2026-12-08", addDays), [["내일", "2026-12-09"], ["이번 주 금요일", "2026-12-11"], ["다음 주 월요일", "2026-12-14"]]);
  const fri = data([adhoc("x", "2026-12-14")]);
  const th = managerSays(todayAgenda(fri, "2026-12-11"), { now: at(10), prefs: { ...P, tone: "thorough" } });
  assert.equal(th.extra, "월요일 마감 1건도 미리 보세요.");
});

test("삭제된 업무와 다른 주차에 끝난 업무는 세지 않는다", () => {
  const d = data([adhoc("del", "2026-12-10", "todo", { deleted: true }), adhoc("ok", "2026-12-10")]);
  assert.deepEqual(todayAgenda(d, "2026-12-10").dueToday.map((t) => t.id), ["ok"]);
});
