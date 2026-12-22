// 앱 안 업무 매니저 (CLAUDE.md 18장, 시나리오 39~44)
import { test } from "node:test";
import assert from "node:assert/strict";
import { todayAgenda, nextWorkday } from "../js/core/today.js";
import { managerSays, managerPrefs, slotOf, decideList, moveChoices, toMin, managerKey, tidyLine, tidyEnd } from "../js/core/manager.js";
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
    adhoc("a4", "2026-12-30", "waiting", { waitingSince: "2026-12-01", waitingFor: "의견" }),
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

test("오늘 묶음: 마감이 아직인 회신 대기·마감 미정은 매니저 대상이 아니다(시나리오 43)", () => {
  const ag = todayAgenda(sample(), "2026-12-10");
  assert.deepEqual(ag.dueToday.map((t) => t.id), ["a1", "a2"]);
  assert.deepEqual(ag.overdue.map((t) => t.id), ["a3"]);
  assert.deepEqual(ag.waitingOld.map((t) => t.id), ["a4"]);
  assert.deepEqual(ag.dueNext.map((t) => t.id), ["a5"]);
  assert.deepEqual(ag.recurringDaily.map((t) => t.id), ["r1"]);
  assert.deepEqual(ag.recurringToday.map((t) => t.id), ["r2"]);
  assert.equal(ag.weekLeft, 1);
});

test("시나리오 39: 오전엔 건수와 [정리하기]", () => {
  const s = managerSays(todayAgenda(sample(), "2026-12-10"), { now: at(9, 30), prefs: P });
  assert.equal(s.kind, "morning");
  assert.equal(s.text, "좋은 아침이에요! 오늘 마감 2건, 기한이 지난 업무 1건이 있어요.");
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
  assert.equal(s.text, "10:30에 다시 볼게요.");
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
  assert.equal(managerSays(ag, { now: at(10), prefs: P }).text, "오늘 챙길 마감은 모두 정리됐어요. 한결 가볍네요!");
  const late = managerSays(ag, { now: at(17, 10), prefs: P });
  assert.equal(late.kind, "done");
  assert.equal(late.text, "오늘 챙길 마감은 모두 정리됐어요. 고생 많았어요!");
  assert.equal(late.action, false);
});

test("정할 업무가 처음부터 없으면 이번 주 남은 마감을 알려 준다", () => {
  const ag = todayAgenda(sample(), "2026-12-07"); // 월요일: 아직 마감 지난 업무 없음
  const s = managerSays(ag, { now: at(10), prefs: P });
  assert.equal(s.kind, "none");
  assert.equal(s.text, "오늘 챙길 마감은 없어요. 이번 주 남은 마감은 4건이에요.");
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
  assert.equal(managerSays(ag, { now: at(18, 30), prefs: { ...P, tone: "quiet" } }).text, "오늘 마감 2건 · 기한이 지난 업무 1건");
  const th = managerSays(ag, { now: at(17, 15), prefs: { ...P, tone: "thorough" } });
  assert.equal(th.text, "슬슬 퇴근 준비할 시간이네요. 오늘 마감 2건, 기한이 지난 업무 1건이 남았어요.");
  assert.equal(th.extra, "회신을 기다린 지 9일 된 업무가 있어요.");
  assert.equal(managerSays(ag, { now: at(17, 15), prefs: P }).extra, "");
});

test("금요일: 다음 근무일은 월요일, 날짜 옮기기 선택지", () => {
  assert.equal(nextWorkday("2026-12-11"), "2026-12-14");
  assert.deepEqual(moveChoices("2026-12-11", addDays), [["다음 주 월요일", "2026-12-14"]]);
  assert.deepEqual(moveChoices("2026-12-10", addDays), [["내일", "2026-12-11"], ["다음 주 월요일", "2026-12-14"]]);
  assert.deepEqual(moveChoices("2026-12-08", addDays), [["내일", "2026-12-09"], ["이번 주 금요일", "2026-12-11"], ["다음 주 월요일", "2026-12-14"]]);
  const fri = data([adhoc("x", "2026-12-14")]);
  const th = managerSays(todayAgenda(fri, "2026-12-11"), { now: at(10), prefs: { ...P, tone: "thorough" } });
  assert.equal(th.extra, "월요일 마감도 1건 있어요.");
});

test("삭제된 업무와 다른 주차에 끝난 업무는 세지 않는다", () => {
  const d = data([adhoc("del", "2026-12-10", "todo", { deleted: true }), adhoc("ok", "2026-12-10")]);
  assert.deepEqual(todayAgenda(d, "2026-12-10").dueToday.map((t) => t.id), ["ok"]);
});

test("시간대 문구: 점심·퇴근 후는 시각을 단정하지 않고, 건수는 마감 범위로만", () => {
  const ag = todayAgenda(sample(), "2026-12-10");
  const say = (h, m = 0, prefs = P) => managerSays(ag, { now: at(h, m), prefs }).text;
  assert.equal(say(8, 30), "근무 시작 전이에요. 오늘 마감 2건, 기한이 지난 업무 1건이 있어요.");
  for (const [h, m] of [[11, 0], [13, 20]]) assert.equal(say(h, m), "아직 오늘 마감 2건, 기한이 지난 업무 1건이 남아 있어요.");
  assert.equal(say(14), "오늘 마감 2건, 기한이 지난 업무 1건이 남았어요. 한번 살펴볼까요?");
  assert.equal(say(18, 30), "근무 시간이 지났네요. 오늘 마감 2건, 기한이 지난 업무 1건이 남아 있어요.");
  assert.equal(say(15, 30, { ...P, end: 900 }), "근무 시간이 지났네요. 오늘 마감 2건, 기한이 지난 업무 1건이 남아 있어요."); // 15시 퇴근
  const all = [say(8, 30), say(10), say(12), say(14), say(17, 15), say(18, 30)].join(" ");
  for (const bad of ["정해 주세요", "하셔도 됩니다", "여쭐", "점심", "늦은", "퇴근하고 싶", "정할 업무", "알림"]) assert.ok(!all.includes(bad), bad);
  // 같은 상태면 같은 문구·같은 열쇠(1분마다 다시 그려도 바뀌거나 다시 읽어 주지 않는다)
  assert.equal(managerKey(managerSays(ag, { now: at(14), prefs: P })), managerKey(managerSays(ag, { now: at(14, 1), prefs: P })));
  assert.notEqual(managerKey(managerSays(ag, { now: at(12), prefs: P })), managerKey(managerSays(ag, { now: at(14), prefs: P })));
});

test("정리하기 반응: 완료는 돌아가며, 조용히는 사실만, 알림 약속 없음", () => {
  assert.deepEqual([0, 1, 2, 3].map((i) => tidyLine("done", { arg: i })), ["와, 하나 끝났다!", "휴, 하나 줄었어요.", "하나 마무리했네요.", "와, 하나 끝났다!"]);
  assert.equal(tidyLine("move", { arg: "12/16" }), "12/16으로 옮겨 뒀어요.");
  assert.equal(tidyLine("move", { arg: "12/18" }), "12/18로 옮겨 뒀어요.");
  assert.equal(tidyLine("move", { arg: "12/30" }), "12/30으로 옮겨 뒀어요.");
  assert.equal(tidyLine("same", { arg: "12/16" }), "마감일이 이미 12/16이에요. 다른 날을 골라 볼까요?");
  assert.equal(tidyLine("same", { arg: "12/22" }), "마감일이 이미 12/22예요. 다른 날을 골라 볼까요?");
  assert.equal(tidyLine("later", { arg: "15:30" }), "15:30에 다시 볼게요. 마감일은 그대로예요.");
  assert.equal(tidyLine("later", { quiet: true, arg: "15:30" }), "15:30에 다시 확인 · 마감일 그대로");
  assert.equal(tidyLine("done", { quiet: true }), "완료 처리함");
  assert.equal(tidyLine("start", { quiet: true }), "");
  const every = ["start", "done", "move", "same", "wait", "later", "noLater", "skip", "undo"]
    .flatMap((k) => [tidyLine(k, { arg: "x" }), tidyLine(k, { quiet: true, arg: "x" })]).join(" ");
  for (const bad of ["알림", "알려", "여쭐", "재촉하지 않겠", "좋습니다", "정해"]) assert.ok(!every.includes(bad), bad);
});

test("정리하기 끝 화면: 미루거나 건너뛰면 '모두 정리'라 하지 않는다", () => {
  assert.deepEqual(tidyEnd({ acted: 3 }), { title: "오늘 챙길 마감은 모두 정리됐어요.", notes: ["고생 많았어요!"], clear: true });
  // 끝 화면 그림(clear)은 남은 것 없이 끝났을 때만
  for (const a of [{ acted: 0 }, { acted: 2, checked: 1 }, { skipped: 1, acted: 1 }, { snoozedAt: [930], acted: 1 }, { pending: 1, acted: 1 }]) assert.equal(tidyEnd(a).clear, undefined);
  assert.deepEqual(tidyEnd({ acted: 0 }), { title: "지금 챙길 마감은 없어요.", notes: [] }); // 다른 기기에서 정리된 경우
  assert.deepEqual(tidyEnd({ snoozedAt: [930, 930], acted: 1 }), { title: "이번 확인은 여기까지예요.", notes: ["15:30에 2건 다시 볼게요."] });
  assert.deepEqual(tidyEnd({ snoozedAt: [990, 930] }).notes, ["가장 빠른 확인 15:30 · 미룬 업무 2건"]);
  assert.deepEqual(tidyEnd({ skipped: 2 }), { title: "이번 확인은 여기까지예요.", notes: ["건너뛴 업무 2건은 '오늘' 목록에 남아 있어요."] });
  assert.deepEqual(tidyEnd({ snoozedAt: [930], skipped: 1 }).notes, ["15:30에 1건 다시 볼게요.", "건너뛴 업무 1건은 '오늘' 목록에 남아 있어요."]);
  assert.deepEqual(tidyEnd({ acted: 2, quiet: true }), { title: "오늘 마감 모두 정리", notes: [], clear: true });
  assert.equal(tidyEnd({ skipped: 1, quiet: true }).title, "이번 정리 끝");
  // 복귀 첫날 회신 확인(1.16.0): 확인이 섞이면 '마감 모두 정리'라 하지 않고, 건너뛴 회신 대기는 주간 업무에 있다고
  assert.deepEqual(tidyEnd({ acted: 2, checked: 1 }), { title: "이번에 볼 업무는 다 봤어요.", notes: ["고생 많았어요!"] });
  assert.deepEqual(tidyEnd({ skipped: 3, skippedWait: 2 }).notes, ["건너뛴 업무 1건은 '오늘' 목록에 남아 있어요.", "건너뛴 회신 대기 2건은 주간 업무에 있어요."]);
  assert.deepEqual(tidyEnd({ skipped: 1, skippedWait: 1 }).notes, ["건너뛴 회신 대기 1건은 주간 업무에 있어요."]);
  assert.equal(tidyLine("got"), "회신이 왔군요. 진행중으로 바꿔 뒀어요.");
  assert.equal(tidyLine("keepWait", { quiet: true }), "계속 기다림");
});

test("정리하기 끝: 정했지만 마감이 온 업무가 남으면 '모두 정리'라 하지 않는다", () => {
  assert.deepEqual(tidyEnd({ acted: 2, pending: 1 }), { title: "이번에 볼 업무는 다 봤어요.", notes: ["마감이 온 업무 1건은 '오늘' 목록에 남아 있어요."] });
});

test("문구 원칙(1.16.1): 말하는 건수 = [살펴보기]에서 볼 업무, 급한 마감 시각이 먼저, 반차·복귀 인사는 하루 앞쪽에만", () => {
  const T = "2026-12-17";
  const t = (id, due, o = {}) => ({ id, dueDate: due, status: "todo", ...o });
  const base = { today: T, dueToday: [], overdue: [], preLeave: [], leave: null, leaveToday: null, weekend: false, resolvedToday: false,
    weekLeft: 0, dueNext: [], waitingOld: [], recurringDaily: [], recurringToday: [], recurringEnd: [], backOverdue: 0, backWaitingList: [] };
  const ret = { phase: "return", start: "2026-12-14", returnDay: T };
  const w1 = t("w1", null, { status: "waiting", waitingSince: "2026-12-01" });
  const say = (o, now, tone = "normal") => managerSays({ ...base, ...o }, { now, prefs: { tone, start: 540, end: 1080 } });
  // 복귀 첫날에도 오늘 마감을 빠뜨리지 않는다
  const back = { leave: ret, dueToday: [t("a", T), t("b", T)], backWaitingList: [w1] };
  assert.equal(say(back, 570).text, "다녀오셨어요! 오늘 마감 2건, 회신을 확인할 업무 1건이 있어요.");
  assert.equal(say(back, 900).text, "오늘 마감 2건, 회신을 확인할 업무 1건이 남았어요. 한번 살펴볼까요?");
  // 곧 다가오는 마감 시각은 인사보다 먼저
  assert.equal(say({ ...back, dueToday: [t("a", T, { dueTime: "10:00" })] }, 570).text, "곧 10:00 마감이에요. 오늘 마감 1건, 회신을 확인할 업무 1건이 있어요.");
  // 정할 업무가 없어도 복귀 인사는 오전에만
  assert.equal(say({ leave: ret }, 570).text, "다녀오셨어요! 지금 챙길 마감은 없어요.");
  assert.equal(say({ leave: ret }, 900).text, "지금 챙길 마감은 없어요.");
  // 꼼꼼히: 회신 확인으로 이미 말한 업무를 '오래 기다린 회신'으로 또 말하지 않는다
  assert.equal(say({ ...back, waitingOld: [w1] }, 570, "thorough").extra, "");
  // 반차
  const two = { dueToday: [t("a", T), t("b", T)] };
  assert.equal(say({ ...two, leaveToday: { kind: "am" } }, 600).text, "오전 반차예요. 오늘 마감 2건이 있어요.");
  assert.equal(say({ ...two, leaveToday: { kind: "pm" } }, 900).text, "오후 반차예요. 오늘 마감 2건이 남아 있어요.");
  // 회신 대기 표시: 전부면 '모두', 한 건이면 그냥
  assert.equal(say({ dueToday: [t("a", T, { status: "waiting" })] }, 570).text, "좋은 아침이에요! 오늘 마감 1건(회신 대기)이 있어요.");
  assert.equal(say({ dueToday: [t("a", T, { status: "waiting" }), t("b", T, { status: "waiting" })] }, 570).text, "좋은 아침이에요! 오늘 마감 2건(모두 회신 대기)이 있어요.");
});
