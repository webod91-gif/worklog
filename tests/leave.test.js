// 휴가 일정 (CLAUDE.md 18.12, 시나리오 49~53)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readLeaves, leaveOn, isWorkday, nextWork, prevWork, leaveBlocks, leavePhase, halfDayPrefs, weekLeaveLines, workdayKeys, mdw } from "../js/core/leave.js";
import { todayAgenda } from "../js/core/today.js";
import { managerSays, managerPrefs, decideList, isBackCheck } from "../js/core/manager.js";
import { missedPrev } from "../js/core/rules.js";
import { reviewItems } from "../js/core/review.js";
import { buildReport } from "../js/core/report.js";
import { validateBackup } from "../js/core/schema.js";

// 2026-12-21(월) ~ 12/23(수) 휴가 → 복귀 12/24(목), 휴가 전 마지막 근무일 12/18(금)
const LV = [{ id: "v1", start: "2026-12-21", end: "2026-12-23", kind: "full", memo: "연말" }];
const L = readLeaves({ leaves: LV });
const at = (h, m = 0) => h * 60 + m;
const P = managerPrefs({});

test("읽기: 잘못된 항목 빼기, 거꾸로 쓴 기간 바로잡기, 반차는 하루", () => {
  const l = readLeaves({ leaves: [
    { start: "2026-12-23", end: "2026-12-21", kind: "full" }, { start: "bad" }, null,
    { start: "2026-12-18", end: "2026-12-19", kind: "pm" },
  ] });
  assert.equal(l.length, 2);
  assert.deepEqual([l[0].start, l[0].end, l[0].kind], ["2026-12-18", "2026-12-18", "pm"]);
  assert.deepEqual([l[1].start, l[1].end], ["2026-12-21", "2026-12-23"]);
  assert.deepEqual(readLeaves({}), []);
  assert.deepEqual(readLeaves(undefined), []);
});

test("근무일: 주말·종일 휴가는 아니고 반차는 근무일", () => {
  const l = readLeaves({ leaves: [...LV, { start: "2026-12-18", end: "2026-12-18", kind: "pm" }] });
  assert.equal(isWorkday(l, "2026-12-21"), false);
  assert.equal(isWorkday(l, "2026-12-19"), false); // 토
  assert.equal(isWorkday(l, "2026-12-18"), true); // 오후 반차
  assert.equal(leaveOn(l, "2026-12-18").kind, "pm");
  assert.equal(nextWork(l, "2026-12-18"), "2026-12-24");
  assert.equal(prevWork(l, "2026-12-24"), "2026-12-18");
  assert.equal(mdw("2026-12-24"), "12/24(목)");
});

test("묶음: 사이에 근무일이 없으면(주말만) 하나로", () => {
  const l = readLeaves({ leaves: [
    { start: "2026-12-17", end: "2026-12-18", kind: "full" }, { start: "2026-12-21", end: "2026-12-22", kind: "full" },
    { start: "2026-12-28", end: "2026-12-28", kind: "full" },
  ] });
  const b = leaveBlocks(l);
  assert.equal(b.length, 2);
  assert.deepEqual([b[0].start, b[0].end, b[0].lastDay, b[0].returnDay], ["2026-12-17", "2026-12-22", "2026-12-16", "2026-12-23"]);
  assert.deepEqual([b[1].start, b[1].returnDay], ["2026-12-28", "2026-12-29"]);
});

test("시점: 3근무일 전부터 휴가 전, 휴가 중(뒤 주말 포함), 복귀 첫날", () => {
  assert.equal(leavePhase(L, "2026-12-15"), null); // 4근무일 전
  const b = leavePhase(L, "2026-12-16");
  assert.equal(b.phase, "before");
  assert.equal(b.preStart, "2026-12-16");
  assert.equal(leavePhase(L, "2026-12-18").phase, "before");
  assert.equal(leavePhase(L, "2026-12-19"), null); // 토요일 = 근무일 아님
  assert.equal(leavePhase(L, "2026-12-21").phase, "during");
  assert.equal(leavePhase(L, "2026-12-23").phase, "during");
  const r = leavePhase(L, "2026-12-24");
  assert.equal(r.phase, "return");
  assert.equal(leavePhase(L, "2026-12-25"), null);
  // 금요일까지 휴가면 뒤 주말도 휴가 중
  const l2 = readLeaves({ leaves: [{ start: "2026-12-17", end: "2026-12-18", kind: "full" }] });
  assert.equal(leavePhase(l2, "2026-12-19").phase, "during");
  assert.equal(leavePhase(l2, "2026-12-21").phase, "return");
});

test("반차: 오전 반차는 시작 13:00, 오후 반차는 끝 13:00", () => {
  assert.deepEqual(halfDayPrefs(P, { kind: "am" }), { ...P, start: 780 });
  assert.deepEqual(halfDayPrefs(P, { kind: "pm" }), { ...P, end: 780 });
  assert.equal(halfDayPrefs(P, null), P);
});

const W = "2026-12-14";
const adhoc = (id, dueDate, extra = {}) => ({ id, type: "adhoc", title: id, department: "부", dueDate, dueTime: null, status: "todo", createdWeek: W, dueHistory: [], ...extra });
const data = (tasks, leaves = LV, more = {}) => ({ tasks, entries: {}, weeks: [W, "2026-12-21"], notes: {}, settings: { leaves }, ...more });

test("시나리오 49: 12/16(수)부터 휴가 전 — 휴가 중 마감(12/22)만 대상, 복귀 뒤(12/25·12/28)·휴가 전(12/17)은 아님", () => {
  const d = data([adhoc("in22", "2026-12-22"), adhoc("in25", "2026-12-25"), adhoc("out28", "2026-12-28"), adhoc("before17", "2026-12-17"),
    adhoc("wait", "2026-12-22", { status: "waiting", waitingSince: "2026-12-10" })]);
  const ag = todayAgenda(d, "2026-12-16");
  // 회신 대기여도 휴가 중에 마감이 오면 정할 업무다
  assert.deepEqual(ag.preLeave.map((t) => t.id).sort(), ["in22", "wait"]);
  const say = managerSays(ag, { now: at(10), prefs: P });
  assert.equal(say.kind, "before");
  assert.equal(say.text, "12/21(월)부터 휴가예요! 휴가 전 근무일이 3일 남았어요. 휴가 중 마감 2건을 정리하고 가요.");
  assert.equal(say.action, true);
  assert.equal(managerSays(ag, { now: at(10), prefs: managerPrefs({ manager: { tone: "quiet" } }) }).text, "12/21부터 휴가 · 근무일 3일 남음 · 휴가 중 마감 2건");
});

test("[그대로 두기]한 업무와 복귀 뒤로 옮긴 업무는 다시 묻지 않는다", () => {
  const tasks = [adhoc("keep", "2026-12-22"), adhoc("ask", "2026-12-23"), adhoc("moved", "2026-12-24")];
  const ag = todayAgenda(data(tasks, [{ ...LV[0], keep: ["keep"] }]), "2026-12-17");
  assert.deepEqual(ag.preLeave.map((t) => t.id), ["ask"]);
  // keep은 읽을 때 남고, 휴가가 이어지면 묶음 전체에 적용된다
  assert.deepEqual(readLeaves({ leaves: [{ ...LV[0], keep: ["keep", 3] }] })[0].keep, ["keep"]);
  const two = [{ id: "a", start: "2026-12-21", end: "2026-12-21", kind: "full", keep: ["x"] }, { id: "b", start: "2026-12-22", end: "2026-12-23", kind: "full", keep: ["y"] }];
  assert.deepEqual(leaveBlocks(readLeaves({ leaves: two }))[0].keep, ["x", "y"]);
});

test("휴가 전 정할 업무가 없으면 한 줄만, [정리하기] 없음", () => {
  const say = managerSays(todayAgenda(data([adhoc("x", "2026-12-30")]), "2026-12-16"), { now: at(10), prefs: P });
  assert.equal(say.text, "12/21부터 휴가예요. 휴가 전에 정할 업무는 없어요.");
  assert.equal(say.action, false);
});

test("휴가 전에도 평소 대상(밀린·오늘 마감)이 먼저", () => {
  const ag = todayAgenda(data([adhoc("in22", "2026-12-22"), adhoc("today", "2026-12-16"), adhoc("over", "2026-12-14")]), "2026-12-16");
  assert.deepEqual(decideList(ag, at(10)).decide.map((t) => t.id), ["over", "today", "in22"]);
});

test("시나리오 50: 휴가 중에는 재촉·[정리하기] 없음", () => {
  const ag = todayAgenda(data([adhoc("over", "2026-12-18"), adhoc("today", "2026-12-22")]), "2026-12-22");
  const say = managerSays(ag, { now: at(10), prefs: P });
  assert.deepEqual([say.kind, say.action, say.decide.length], ["leave", false, 0]);
  assert.equal(say.text, "휴가 중이에요. 12/24(목)에 봬요.");
  assert.equal(managerSays(ag, { now: at(10), prefs: managerPrefs({ manager: { tone: "quiet" } }) }).text, "휴가 중 · 12/24 복귀");
  assert.equal(managerSays(ag, { now: at(10), prefs: managerPrefs({ manager: { tone: "off" } }) }), null);
});

test("시나리오 51: 복귀 첫날 — 휴가 중 마감이 지난 업무와 휴가 전부터 회신 대기 수", () => {
  const d = data([adhoc("o22", "2026-12-22"), adhoc("o23", "2026-12-23"), adhoc("o17", "2026-12-17"),
    adhoc("w1", null, { status: "waiting", waitingSince: "2026-12-15" }), adhoc("w2", null, { status: "waiting", waitingSince: "2026-12-22" })]);
  const ag = todayAgenda(d, "2026-12-24");
  assert.equal(ag.backOverdue, 2);
  assert.equal(ag.backWaiting, 1);
  const say = managerSays(ag, { now: at(10), prefs: P });
  // 휴가 전부터 밀린 o17도 함께 센다(1.16.1: 말하는 건수 = [살펴보기]에서 볼 업무). 휴가 중 것만이 아니라 '기한이 지난 업무'
  assert.equal(say.text, "다녀오셨어요! 기한이 지난 업무 3건, 회신을 확인할 업무 1건이 있어요.");
  assert.equal(say.action, true);
  // 말한 회신 대기도 [살펴보기]에서 확인한다(1.16.0) — 마감이 온 업무 다음, 맨 뒤
  assert.deepEqual(say.decide.map((t) => t.id), ["o17", "o22", "o23", "w1"]);
  assert.equal(managerSays(ag, { now: at(10), prefs: managerPrefs({ manager: { tone: "quiet" } }) }).text, "복귀 첫날 · 기한이 지난 업무 3건 · 회신 확인 1건");
});

test("복귀 첫날 회신 확인(1.16.0): 마감이 온 회신 대기는 한 번만, '계속 기다리기'하면 건수·목록에서 빠짐", () => {
  const d = data([
    adhoc("wToday", "2026-12-24", { status: "waiting", waitingSince: "2026-12-10" }), // 오늘 마감 회신 대기 → 평소 카드
    adhoc("wLater", "2026-12-30", { status: "waiting", waitingSince: "2026-12-12" }),
    adhoc("wNone", null, { status: "waiting", waitingSince: "2026-12-11" }),
  ]);
  const ag = todayAgenda(d, "2026-12-24");
  assert.deepEqual(ag.backWaitingList.map((t) => t.id), ["wToday", "wNone", "wLater"]); // 오래 기다린 순
  const say = managerSays(ag, { now: at(10), prefs: P });
  // 오늘 마감인 회신 대기는 내 마감(오늘 마감)으로, 나머지는 회신 확인으로(1.16.1)
  assert.equal(say.text, "다녀오셨어요! 오늘 마감 1건(회신 대기), 회신을 확인할 업무 2건이 있어요.");
  assert.deepEqual(say.decide.map((t) => t.id), ["wToday", "wNone", "wLater"]);
  assert.equal(isBackCheck(ag, d.tasks[0]), false); // 마감이 왔으면 내 마감 — 평소 카드
  assert.equal(isBackCheck(ag, d.tasks[1]), true);
  assert.equal(isBackCheck(ag, d.tasks[2]), true);
  const s2 = managerSays(ag, { now: at(10), prefs: P, checked: ["wNone", "wLater"] });
  assert.equal(s2.text, "다녀오셨어요! 오늘 마감 1건(회신 대기)이 있어요.");
  // 시간대(1.16.1): 인사는 하루 앞쪽에만, 퇴근 뒤에는 '다녀오셨어요' 없이
  assert.equal(managerSays(ag, { now: at(8), prefs: P }).text, "다녀오셨어요! 오늘 마감 1건(회신 대기), 회신을 확인할 업무 2건이 있어요.");
  assert.equal(managerSays(ag, { now: at(12), prefs: P }).text, "다녀오셨어요! 오늘 마감 1건(회신 대기), 회신을 확인할 업무 2건이 있어요.");
  assert.equal(managerSays(ag, { now: at(15), prefs: P }).text, "오늘 마감 1건(회신 대기), 회신을 확인할 업무 2건이 남았어요. 한번 살펴볼까요?");
  assert.equal(managerSays(ag, { now: at(17, 30), prefs: P }).text, "슬슬 퇴근 준비할 시간이네요. 오늘 마감 1건(회신 대기), 회신을 확인할 업무 2건이 남았어요.");
  assert.equal(managerSays(ag, { now: at(18, 45), prefs: P }).text, "근무 시간이 지났네요. 오늘 마감 1건(회신 대기), 회신을 확인할 업무 2건이 남아 있어요.");
  assert.equal(managerSays(ag, { now: at(18, 45), prefs: managerPrefs({ manager: { tone: "quiet" } }) }).text, "복귀 첫날 · 오늘 마감 1건 · 그중 회신 대기 1건 · 회신 확인 2건");
  assert.deepEqual(s2.decide.map((t) => t.id), ["wToday"]);
  // 복귀 첫날이 아니면 회신 대기를 살펴보기에 넣지 않는다
  const ag2 = todayAgenda(d, "2026-12-28");
  assert.equal(decideList(ag2, at(10)).decide.some((t) => t.id === "wNone"), false);
  assert.equal(isBackCheck(ag2, d.tasks[2]), false);
});

test("오늘 휴가로(하루 종일) — 재촉 없음", () => {
  const ag = todayAgenda(data([adhoc("t", "2026-12-15")], [{ start: "2026-12-15", end: "2026-12-15", kind: "full" }]), "2026-12-15");
  assert.equal(managerSays(ag, { now: at(10), prefs: P }).kind, "leave");
});

test("오후 반차: 시간대는 13:00 퇴근 기준, 꼼꼼히는 13:00 뒤 마감을 짚는다", () => {
  const d = data([adhoc("t15", "2026-12-15", { dueTime: "15:00" })], [{ start: "2026-12-15", end: "2026-12-15", kind: "pm" }]);
  const ag = todayAgenda(d, "2026-12-15");
  assert.equal(managerSays(ag, { now: at(12, 30), prefs: P }).kind, "wrap"); // 13:00 한 시간 전
  assert.equal(managerSays(ag, { now: at(13, 30), prefs: P }).kind, "after");
  const th = managerSays(ag, { now: at(10), prefs: managerPrefs({ manager: { tone: "thorough" } }) });
  assert.equal(th.extra, "오후 반차라 13:00 전에 볼 마감이 1건 있어요.");
});

test("시나리오 52: 휴가일(월·화)을 빼고 수~금 체크한 매일 업무는 직전 미수행이 아니다", () => {
  const rec = { id: "r", type: "recurring", title: "일일", cycle: "daily", startDate: "2026-12-01", status: "active", createdWeek: W };
  const checks = { mon: false, tue: false, wed: true, thu: true, fri: true };
  const entries = { "r|2026-12-14": { taskId: "r", weekId: W, checks } };
  const lv = [{ start: "2026-12-14", end: "2026-12-15", kind: "full" }];
  const d = { tasks: [rec], entries, weeks: [W, "2026-12-21"], notes: {}, settings: { leaves: lv } };
  assert.equal(missedPrev(rec, d, "2026-12-21"), false);
  assert.equal(missedPrev(rec, { ...d, settings: {} }, "2026-12-21"), true); // 휴가가 없으면 미수행
  assert.equal(reviewItems(d, W).filter((i) => i.category === "recurringMissed").length, 0);
  // 한 주 내내 휴가면 매주 업무도 수행 대상이 아님
  const wk = { ...rec, id: "w", cycle: "weekly" };
  const d2 = { tasks: [wk], entries: {}, weeks: [W, "2026-12-21"], notes: {}, settings: { leaves: [{ start: "2026-12-14", end: "2026-12-18", kind: "full" }] } };
  assert.equal(missedPrev(wk, d2, "2026-12-21"), false);
  assert.deepEqual(workdayKeys(readLeaves(d2.settings), W), []);
});

test("보고서: 그 주 휴가 한 줄", () => {
  const lv = [{ start: "2026-12-11", end: "2026-12-15", kind: "full" }, { start: "2026-12-18", end: "2026-12-18", kind: "pm" }];
  assert.deepEqual(weekLeaveLines(readLeaves({ leaves: lv }), W), ["휴가: 12/14~12/15", "오후 반차: 12/18"]);
  const txt = buildReport({ tasks: [], entries: {}, weeks: [W], notes: {}, settings: { leaves: lv } }, W, {});
  assert.match(txt, /업무일지\]\n휴가: 12\/14~12\/15\n오후 반차: 12\/18/);
  assert.deepEqual(weekLeaveLines([], W), []);
});

test("기록 검사: 휴가 일정 형식", () => {
  const base = { schemaVersion: 2, meta: {}, weeks: [W], entries: {}, notes: {}, tasks: [] };
  assert.doesNotThrow(() => validateBackup({ ...base, settings: { departments: [], leaves: LV } }));
  assert.doesNotThrow(() => validateBackup({ ...base, settings: { departments: [] } }));
  assert.throws(() => validateBackup({ ...base, settings: { departments: [], leaves: [{ start: "x", end: "y", kind: "full" }] } }));
});

test("마감이 온 회신 대기도 챙긴다 — 회신 대기로 바꾼 것은 '정리'가 아니다", () => {
  const d = { tasks: [
    adhoc("w1", "2026-12-15", { status: "waiting", waitingSince: "2026-12-15" }),
    adhoc("w2", "2026-12-10", { status: "waiting", waitingSince: "2026-12-11" }),
    adhoc("t1", "2026-12-15"),
    adhoc("w9", "2026-12-30", { status: "waiting", waitingSince: "2026-12-15" }), // 마감이 아직이면 재촉하지 않음
  ], entries: {}, weeks: [W], notes: {}, settings: {} };
  const ag = todayAgenda(d, "2026-12-15");
  assert.equal(ag.resolvedToday, false);
  const s = managerSays(ag, { now: at(10), prefs: P });
  assert.equal(s.text, "좋은 아침이에요! 오늘 마감 2건, 기한이 지난 업무 1건(회신 대기 2건 포함)이 있어요.");
  assert.deepEqual(s.decide.map((t) => t.id), ["w2", "w1", "t1"]);
  assert.equal(managerSays(ag, { now: at(10), prefs: managerPrefs({ manager: { tone: "quiet" } }) }).text, "오늘 마감 2건 · 기한이 지난 업무 1건 · 그중 회신 대기 2건");
  // 회신 대기만 남아도 '모두 정리'라 하지 않는다
  d.tasks.find((t) => t.id === "t1").status = "waiting";
  const s2 = managerSays(todayAgenda(d, "2026-12-15"), { now: at(10), prefs: P });
  assert.equal(s2.text, "좋은 아침이에요! 오늘 마감 2건, 기한이 지난 업무 1건(3건 모두 회신 대기)이 있어요.");
  assert.equal(s2.action, true);
});

test("휴가 전 한 줄: 언제·근무일 몇 일·무엇이 몇 건", () => {
  const lv = [{ start: "2026-12-16", end: "2026-12-16", kind: "full" }];
  const d = { tasks: [adhoc("m", "2026-12-16", { dueTime: "10:00" }), adhoc("t", "2026-12-15"), adhoc("b", "2026-12-17"),
    adhoc("w", "2026-12-16", { status: "waiting", waitingSince: "2026-12-14" })], entries: {}, weeks: [W], notes: {}, settings: { leaves: lv } };
  const ag = todayAgenda(d, "2026-12-15");
  assert.deepEqual(ag.preLeave.map((t) => t.id), ["m", "w"]); // 복귀일(12/17) 마감 b는 다녀와서
  const s = managerSays(ag, { now: at(10), prefs: P });
  assert.equal(s.text, "내일 12/16(수)부터 휴가예요! 오늘이 휴가 전 마지막 근무일이에요. 휴가 중 마감 2건, 오늘 마감 1건을 정리하고 가요.");
  assert.equal(s.extra, "");
  assert.equal(managerSays(ag, { now: at(10), prefs: managerPrefs({ manager: { tone: "quiet" } }) }).text, "12/16부터 휴가 · 오늘 마지막 근무일 · 휴가 중 마감 2건 · 오늘 마감 1건");
  assert.equal(managerSays(todayAgenda(d, "2026-12-14"), { now: at(10), prefs: P }).text.split("! ")[1].startsWith("휴가 전 근무일이 2일 남았어요."), true);
});
