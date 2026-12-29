// 주간 업무 마감 시간 (CLAUDE.md v4.14, 시나리오 45~48)
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseLooseDate } from "../js/core/dates.js";
import { readTime, normTime, timeOptions, dueSortKey, dueText, parseQuickAdd } from "../js/core/due.js";
import { updateTask } from "../js/core/actions.js";
import { dueStatus, recordDueChange, deferralCount } from "../js/core/rules.js";
import { todayAgenda } from "../js/core/today.js";
import { managerSays, managerPrefs, decideList } from "../js/core/manager.js";
import { buildReport } from "../js/core/report.js";
import { validateBackup as validateData } from "../js/core/schema.js";

const at = (h, m = 0) => h * 60 + m;

test("시각 읽기: 15:00 · 15시 · 15시 30분 · 3시 반 · 오후 3시 · 오전 10:30", () => {
  assert.equal(normTime("15:00"), "15:00");
  assert.equal(normTime("9:30"), "09:30");
  assert.equal(normTime("15시"), "15:00");
  assert.equal(normTime("15시 30분"), "15:30");
  assert.equal(normTime("15시30분"), "15:30");
  assert.equal(normTime("3시 반"), "15:30");
  assert.equal(normTime("오후 3시"), "15:00");
  assert.equal(normTime("오전 10:30"), "10:30");
  assert.equal(normTime("오전 12시"), "00:00");
  assert.equal(normTime("오후 12시"), "12:00");
});

test("시각 읽기: 오전·오후 없이 쓴 1~6시는 오후, 7시 이후는 그대로", () => {
  assert.equal(normTime("3시"), "15:00");
  assert.equal(normTime("6:30"), "18:30");
  assert.equal(normTime("7시"), "07:00");
  assert.equal(normTime("오전 3시"), "03:00");
});

test("시각 읽기: 읽을 수 없으면 null", () => {
  assert.equal(normTime(""), null);
  assert.equal(normTime("15"), null);
  assert.equal(normTime("25:00"), null);
  assert.equal(normTime("15:70"), null);
  assert.equal(normTime("15시 회의"), null); // 글 전체가 시각이어야 함
  assert.equal(readTime("15시 회의").time, "15:00"); // 앞부분만 읽기는 됨
});

test("선택칸: 07:00~22:00 30분 단위, 목록 밖 값은 끼워 넣음", () => {
  const o = timeOptions();
  assert.equal(o[0], "07:00");
  assert.equal(o[o.length - 1], "22:00");
  assert.equal(o.length, 31);
  assert.ok(timeOptions("15:10").includes("15:10"));
  assert.equal(timeOptions("15:10").indexOf("15:10"), timeOptions("15:10").indexOf("15:00") + 1);
});

test("시나리오 45: [인사부] 수요조사 회신 ~12/18 15시", () => {
  const pd = (s) => (s === "12/18" ? "2026-12-18" : null);
  assert.deepEqual(parseQuickAdd("[인사부] 수요조사 회신 ~12/18 15시", pd),
    { dept: "인사부", due: "2026-12-18", time: "15:00", title: "수요조사 회신" });
  assert.deepEqual(parseQuickAdd("수요조사 ~12/18 오후 3시 30분 회신", pd),
    { dept: "", due: "2026-12-18", time: "15:30", title: "수요조사 회신" });
  // 시각이 없으면 날짜만
  assert.deepEqual(parseQuickAdd("수요조사 ~12/18", pd), { dept: "", due: "2026-12-18", time: null, title: "수요조사" });
  // "3시간"은 시각이 아님 → 제목에 남는다
  assert.deepEqual(parseQuickAdd("보고서 ~12/18 3시간 걸림", pd), { dept: "", due: "2026-12-18", time: null, title: "보고서 3시간 걸림" });
  // 날짜를 못 읽으면 시각도 읽지 않고 글을 그대로 둔다
  assert.deepEqual(parseQuickAdd("보고서 ~언젠가 15시", pd), { dept: "", due: null, time: null, title: "보고서 ~언젠가 15시" });
  assert.equal(parseQuickAdd("  ", pd), null);
});

test("기간으로 쓴 ~는 마감으로 읽지 않고 글을 그대로 둔다", () => {
  const pd = (x) => parseLooseDate(x, "2026-12-23");
  const same = (t) => assert.deepEqual(parseQuickAdd(t, pd), { dept: "", due: null, time: null, title: t });
  same("실물검사 진행 (01/04~01/05 예정)");
  same("실물검사 1/4 ~1/5");
  same("실물검사 (1/4(월) ~1/5 예정)");
  same("실물검사 1/4 ~ 1/5");
  same("회의 10시~12시");
  // 기간 뒤에 따로 쓴 마감은 읽는다
  assert.deepEqual(parseQuickAdd("실물검사 (1/4~1/5) 준비 ~12/30", pd),
    { dept: "", due: "2026-12-30", time: null, title: "실물검사 (1/4~1/5) 준비" });
  assert.equal(parseQuickAdd("~12/30 보고서", pd).due, "2026-12-30");
});

test("괄호 안에 마감만 쓴 것도 읽고 괄호째 뺀다", () => {
  const pd = (x) => parseLooseDate(x, "2026-12-29");
  const r = (t) => parseQuickAdd(t, pd);
  assert.deepEqual(r("실적 회신 (~01/04)"), { dept: "", due: "2027-01-04", time: null, title: "실적 회신" });
  assert.deepEqual(r("실적 회신(~1/4 15시) 요청"), { dept: "", due: "2027-01-04", time: "15:00", title: "실적 회신 요청" });
  assert.deepEqual(r("[인사부] 회신 ( ~1/4 )"), { dept: "인사부", due: "2027-01-04", time: null, title: "회신" });
  for (const t of ["검사 (1/4~1/5)", "검사 1/4 (~1/5)", "검사 (~1/5 예정)", "검사 (~미정)", "검사 (~1/5"]) {
    assert.deepEqual(r(t), { dept: "", due: null, time: null, title: t });
  }
  assert.equal(r("(~1/4)"), null);
});

test("편집: 내용을 고쳤고 마감일이 비어 있을 때만 ~날짜를 마감으로 읽는다", () => {
  const ctx = { today: "2026-12-29", weekId: "2026-12-28", now: "2026-12-29T01:00:00.000Z" };
  const mk = (o = {}) => ({ type: "adhoc", title: "회신 (~미정)", status: "todo", department: "", dueDate: null, dueTime: null, dueHistory: [], ...o });
  const data = { tasks: [], settings: {} };
  const edit = (t, patch) => updateTask(data, t, patch, ctx);
  let t = edit(mk(), { title: "[1차] 회신 ~01/04 15시", dueDate: null, dueTime: null });
  assert.deepEqual([t.title, t.dueDate, t.dueTime, t.dueHistory.length], ["[1차] 회신", "2027-01-04", "15:00", 1]);
  // 이미 마감일이 있으면 글도 마감일도 그대로
  t = edit(mk({ dueDate: "2026-12-30" }), { title: "회신 ~01/04", dueDate: "2026-12-30" });
  assert.deepEqual([t.title, t.dueDate], ["회신 ~01/04", "2026-12-30"]);
  // 내용을 고치지 않았으면(다른 칸만 저장, 마감일 지우기) 읽지 않는다
  t = edit(mk({ title: "회신 ~01/04", dueDate: "2026-12-30" }), { title: "회신 ~01/04", dueDate: null });
  assert.deepEqual([t.title, t.dueDate], ["회신 ~01/04", null]);
});

test("보이는 글과 정렬 열쇠", () => {
  assert.equal(dueText("2026-12-18", "15:00"), "12/18 15:00");
  assert.equal(dueText("2026-12-18", null), "12/18");
  assert.equal(dueText(null, "15:00"), "");
  const list = [
    { id: "none", dueDate: "2026-12-15" }, { id: "late", dueDate: "2026-12-15", dueTime: "16:00" },
    { id: "early", dueDate: "2026-12-15", dueTime: "10:00" }, { id: "nodate", dueDate: null, dueTime: "09:00" },
    { id: "prev", dueDate: "2026-12-14" },
  ];
  assert.deepEqual(list.sort((a, b) => (dueSortKey(a) < dueSortKey(b) ? -1 : 1)).map((t) => t.id), ["prev", "early", "late", "none", "nodate"]);
});

test("시나리오 46: 오늘 마감 10:00은 10:00부터 '시간 초과', 그 전엔 '오늘 마감'", () => {
  const T = "2026-12-15";
  assert.equal(dueStatus(T, T, { dueTime: "10:00", now: at(9, 59) }).label, "오늘 마감");
  assert.equal(dueStatus(T, T, { dueTime: "10:00", now: at(10, 0) }).label, "시간 초과");
  assert.equal(dueStatus(T, T, { dueTime: "10:00", now: at(10, 30) }).tone, "seal");
  // 시간이 없거나 now를 모르면 지금과 같다
  assert.equal(dueStatus(T, T, {}).label, "오늘 마감");
  assert.equal(dueStatus(T, T, { dueTime: "10:00" }).label, "오늘 마감");
  // 다른 날은 날짜만으로 판정
  assert.equal(dueStatus("2026-12-16", T, { dueTime: "08:00", now: at(23) }).label, "내일 마감");
  assert.equal(dueStatus("2026-12-14", T, { dueTime: "23:00", now: at(1) }).label, "1일 초과");
  assert.equal(dueStatus(T, T, { done: true, dueTime: "10:00", now: at(11) }), null);
});

test("시나리오 47: 같은 날 시간만 늦추면 기록은 남고 연기 횟수는 그대로", () => {
  let h = recordDueChange([], null, "2026-12-18", "t1", null, "15:00");
  assert.deepEqual(h[0], { from: null, to: "2026-12-18", changedAt: "t1", fromTime: null, toTime: "15:00" });
  h = recordDueChange(h, "2026-12-18", "2026-12-18", "t2", "15:00", "17:00");
  assert.equal(h.length, 2);
  assert.equal(deferralCount(h), 0);
  // 날짜를 늦추면 연기
  h = recordDueChange(h, "2026-12-18", "2026-12-19", "t3", "17:00", "17:00");
  assert.equal(deferralCount(h), 1);
  // 아무것도 안 바뀌면 기록하지 않음
  assert.equal(recordDueChange(h, "2026-12-19", "2026-12-19", "t4", "17:00", "17:00").length, 3);
  // 시간이 없던 기록은 예전 모양 그대로
  assert.deepEqual(recordDueChange([], "2026-12-18", "2026-12-19", "t"), [{ from: "2026-12-18", to: "2026-12-19", changedAt: "t" }]);
  // 마감일을 지우면 시간도 남기지 않는다
  assert.deepEqual(recordDueChange([], "2026-12-18", null, "t", "15:00", "15:00")[0], { from: "2026-12-18", to: null, changedAt: "t", fromTime: "15:00", toTime: null });
});

const W = "2026-12-14"; // 월요일
const T = "2026-12-15"; // 화요일
const adhoc = (id, dueDate, dueTime = null, extra = {}) =>
  ({ id, type: "adhoc", title: id, department: "부", dueDate, dueTime, status: "todo", createdWeek: W, dueHistory: [], ...extra });
const data = (tasks) => ({ tasks, entries: {}, weeks: [W], notes: {}, settings: {} });

test("오늘 묶음: 오늘 마감은 마감 시간 순, 시간 없음은 뒤", () => {
  const ag = todayAgenda(data([adhoc("none", T), adhoc("t16", T, "16:00"), adhoc("t10", T, "10:00")]), T);
  assert.deepEqual(ag.dueToday.map((t) => t.id), ["t10", "t16", "none"]);
});

test("시나리오 48: 15:10에 16:00 마감 → 정리하기 맨 앞, '곧 16:00 마감이에요.'", () => {
  const d = data([adhoc("over", "2026-12-12"), adhoc("none", T), adhoc("t16", T, "16:00"), adhoc("t17", T, "17:30")]);
  const ag = todayAgenda(d, T);
  assert.deepEqual(decideList(ag, at(15, 10)).decide.map((t) => t.id), ["t16", "over", "t17", "none"]);
  // 1시간 밖이면 평소 순서(밀린 업무 먼저)
  assert.deepEqual(decideList(ag, at(14)).decide.map((t) => t.id), ["over", "t16", "t17", "none"]);
  const P = managerPrefs({});
  const say = managerSays(ag, { now: at(15, 10), prefs: P });
  assert.ok(say.text.startsWith("곧 16:00 마감이에요. "), say.text);
  assert.equal(managerSays(ag, { now: at(14), prefs: P }).text.startsWith("곧"), false);
  const q = managerSays(ag, { now: at(15, 10), prefs: managerPrefs({ manager: { tone: "quiet" } }) });
  assert.ok(q.text.endsWith(" · 16:00 마감 임박"), q.text);
});

test("마감 시간이 지난 업무도 정리하기 앞쪽이지만 '곧'이라고 하지 않는다", () => {
  const ag = todayAgenda(data([adhoc("over", "2026-12-12"), adhoc("t10", T, "10:00")]), T);
  assert.deepEqual(decideList(ag, at(11)).decide.map((t) => t.id), ["t10", "over"]);
  assert.equal(managerSays(ag, { now: at(11), prefs: managerPrefs({}) }).text.startsWith("곧"), false);
});

test("보고서: 마감 시간이 있으면 날짜 뒤에 붙인다", () => {
  const d = data([adhoc("a", "2026-12-18", "15:00", { title: "수요조사 회신", department: "인사부" }), adhoc("b", "2026-12-19", null, { title: "자료" })]);
  const txt = buildReport(d, W, { scope: "all" });
  assert.match(txt, /\[인사부\] 수요조사 회신 \(마감 12\/18 15:00, /);
  assert.match(txt, /자료 \(마감 12\/19, /);
});

test("기록 검사: 마감 시간은 HH:MM 또는 비어 있음", () => {
  const base = { schemaVersion: 2, meta: {}, settings: { departments: [] }, weeks: [W], entries: {}, notes: {} };
  const t = (dueTime) => ({ ...base, tasks: [{ ...adhoc("a", T, dueTime), createdAt: "x", updatedAt: "x" }] });
  assert.doesNotThrow(() => validateData(t("15:00")));
  assert.doesNotThrow(() => validateData(t(null)));
  assert.throws(() => validateData(t("3시")));
});
