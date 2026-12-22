// 쓰는 기능 고르기 (core/modules.js, 1.18.0) — 끄면 숨기고 기록은 그대로, 메모 종류는 이름만 바꾼다
import { test } from "node:test";
import assert from "node:assert/strict";
import * as M from "../js/core/modules.js";
import * as A from "../js/core/actions.js";
import { emptyData, validateBackup } from "../js/core/schema.js";
import { todayAgenda } from "../js/core/today.js";
import { reviewItems } from "../js/core/review.js";
import { buildReport } from "../js/core/report.js";
import { search } from "../js/core/search.js";
import { closedTasks } from "../js/core/lists.js";
import { autoNoteTitle } from "../js/core/notes.js";

const T0 = "2026-12-21T01:00:00.000Z";
const W = "2026-12-21", PREV = "2026-12-14", TODAY = "2026-12-22";
const ctx = (over = {}) => ({ now: T0, weekId: W, today: TODAY, ...over });

function sample() {
  const d = emptyData(T0);
  d.weeks = [PREV, W];
  A.createTask(d, "project", { title: "성과관리 개편" }, {}, ctx({ id: "p1", weekId: PREV }));
  A.createTask(d, "recurring", { title: "일일 점검", cycle: "daily", startDate: "2026-12-01" }, {}, ctx({ id: "r1", weekId: PREV }));
  A.createTask(d, "adhoc", { title: "[인사부] 수요조사 ~12/22" }, {}, ctx({ id: "a1", weekId: PREV }));
  A.createNote(d, { date: "2026-12-22", kind: "meeting", title: "", body: "전략 회의 내용" }, ctx({ id: "n1" }));
  return d;
}

test("설정이 없으면 모두 켬, 주간 업무는 끌 수 없다", () => {
  const d = sample();
  for (const m of M.MODULES) assert.equal(M.isOn(d, m), true);
  assert.equal(M.isOn(d, "adhoc"), true);
  assert.equal(M.scoped(d), d); // 모두 켜면 원본 그대로
  A.setModule(d.settings, "adhoc", false, ctx());
  assert.equal(d.settings.modules, undefined);
  assert.deepEqual(M.taskTypesOn(d), ["project", "recurring", "adhoc"]);
});

test("끄고 켜기: settings.modules에 false만 남기고, 다시 켜면 필드를 지운다. 업무·메모 기록은 그대로", () => {
  const d = sample();
  A.setModule(d.settings, "project", false, ctx());
  assert.deepEqual(d.settings.modules, { project: false });
  assert.equal(d.settings.updatedAt, T0);
  assert.equal(M.isOn(d, "project"), false);
  assert.equal(M.isOn(d.settings, "project"), false); // settings만 넘겨도 된다
  assert.ok(d.tasks.some((t) => t.id === "p1" && !t.deleted));
  assert.equal(M.recordCount(d, "project"), 1);
  A.setModule(d.settings, "project", true, ctx());
  assert.equal(d.settings.modules, undefined);
});

test("scoped: 끈 구분을 빼되 같은 객체를 가리켜 고치면 원본이 바뀐다", () => {
  const d = sample();
  A.setModule(d.settings, "recurring", false, ctx());
  A.setModule(d.settings, "note", false, ctx());
  const v = M.scoped(d);
  assert.deepEqual(v.tasks.map((t) => t.id).sort(), ["a1", "p1"]);
  assert.deepEqual(v.notes, {});
  v.tasks.find((t) => t.id === "a1").title = "바뀜";
  assert.equal(d.tasks.find((t) => t.id === "a1").title, "바뀜");
  assert.equal(Object.keys(d.notes).length, 1);
});

test("반복 업무를 끄면 '오늘' 묶음에 반복 업무가 없다(주간 업무 마감은 그대로)", () => {
  const d = sample();
  assert.deepEqual(todayAgenda(d, TODAY).recurringDaily.map((t) => t.id), ["r1"]);
  A.setModule(d.settings, "recurring", false, ctx());
  const ag = todayAgenda(d, TODAY);
  assert.deepEqual(ag.recurringDaily, []);
  assert.deepEqual(ag.dueTodayAll.map((t) => t.id), ["a1"]);
});

test("프로젝트·반복 업무를 끄면 주간 마감 점검에 그 항목이 없다", () => {
  const d = sample();
  const cats = () => new Set(reviewItems(d, PREV).map((i) => i.category));
  assert.ok(cats().has("progressMissing"));
  assert.ok(cats().has("recurringMissed"));
  A.setModule(d.settings, "project", false, ctx());
  A.setModule(d.settings, "recurring", false, ctx());
  assert.ok(!cats().has("progressMissing"));
  assert.ok(!cats().has("recurringMissed"));
});

test("보고서: 끈 구분의 ■ 머리가 없고, 메모를 끄면 회의·연수 목록도 없다", () => {
  const d = sample();
  const all = buildReport(d, W, { includeNotes: true });
  assert.match(all, /■ 프로젝트/);
  assert.match(all, /■ 반복업무/);
  assert.match(all, /■ 회의·연수/);
  A.setModule(d.settings, "project", false, ctx());
  A.setModule(d.settings, "note", false, ctx());
  const r = buildReport(d, W, { includeNotes: true });
  assert.doesNotMatch(r, /■ 프로젝트/);
  assert.doesNotMatch(r, /■ 회의·연수|■ 메모/);
  assert.match(r, /■ 주간 업무/);
});

test("검색·완료 화면: 끈 구분은 나오지 않고, 다시 켜면 나온다", () => {
  const d = sample();
  assert.ok(search(d, { keyword: "전략" }).some((r) => r.kind === "note"));
  A.setModule(d.settings, "note", false, ctx());
  assert.ok(!search(d, { keyword: "전략" }).some((r) => r.kind === "note"));
  A.setModule(d.settings, "note", true, ctx());
  assert.ok(search(d, { keyword: "전략" }).some((r) => r.kind === "note"));
  const p = d.tasks.find((t) => t.id === "p1");
  p.status = "done"; p.doneDate = TODAY; p.doneWeek = W;
  assert.ok(closedTasks(d).some((t) => t.id === "p1"));
  A.setModule(d.settings, "project", false, ctx());
  assert.ok(!closedTasks(d).some((t) => t.id === "p1"));
});

test("메모 종류 기본: 회의·연수·기타, 섹션 이름 '회의·연수 메모'", () => {
  const d = sample();
  assert.deepEqual(M.noteKinds(d).map((k) => k.label), ["회의", "연수", "기타"]);
  assert.equal(M.noteSectionName(d), "회의·연수 메모");
  assert.equal(M.noteShortName(d), "회의·연수");
  assert.equal(M.noteKindsShown(d), true);
  assert.equal(M.defaultNoteKind(d), "meeting");
  assert.equal(autoNoteTitle(d.notes.n1, d.settings), "12/22(화) 회의");
});

test("메모 종류 이름 바꾸기: 저장 값은 그대로, 화면 이름만. 섹션 이름은 '메모'", () => {
  const d = sample();
  A.setNoteKinds(d.settings, { meeting: { label: "  회의 " }, training: { label: "교육" }, etc: { label: "아이디어" } }, ctx());
  assert.deepEqual(M.noteKinds(d).map((k) => [k.value, k.label]), [["meeting", "회의"], ["training", "교육"], ["etc", "아이디어"]]);
  assert.equal(M.noteSectionName(d), "메모");
  assert.equal(d.notes.n1.kind, "meeting");
  assert.ok(validateBackup(JSON.parse(JSON.stringify(d)))); // 업데이트 전 앱과 같은 검사도 통과
});

test("종류를 하나만 남기면 자유 메모: 종류 표시가 없고 자동 제목은 '메모'", () => {
  const d = sample();
  A.setNoteKinds(d.settings, { training: { hidden: true }, etc: { hidden: true } }, ctx());
  assert.equal(M.noteKindsShown(d), false);
  assert.equal(M.noteKindTag(d, "meeting"), "");
  assert.equal(M.noteFallbackName(d, "meeting"), "메모");
  assert.equal(autoNoteTitle(d.notes.n1, d.settings), "12/22(화) 메모");
  assert.match(buildReport(d, W, { includeNotes: true }), /■ 메모\n - 12\/22\(화\) 메모/);
});

test("메모 종류 바로잡기: 모두 숨기면 첫 종류를 살리고, 빈 이름은 기본 이름, 기본과 같으면 필드를 지운다", () => {
  const d = sample();
  A.setNoteKinds(d.settings, { meeting: { hidden: true }, training: { hidden: true }, etc: { hidden: true } }, ctx());
  assert.deepEqual(M.noteKinds(d).map((k) => k.value), ["meeting"]);
  assert.equal(d.settings.noteKinds.meeting.hidden, false);
  A.setNoteKinds(d.settings, { training: { label: "   " } }, ctx());
  assert.equal(d.settings.noteKinds, undefined);
  A.setNoteKinds(d.settings, { etc: { label: "아주아주아주긴종류이름입니다" } }, ctx());
  assert.equal(M.noteKindLabel(d, "etc").length, M.NOTE_KIND_MAX);
});
