// 기록을 바꾸는 동작 (core/actions.js) — 화면과 나중의 MCP가 같은 규칙으로 바꾸는지
import { test } from "node:test";
import assert from "node:assert/strict";
import * as A from "../js/core/actions.js";
import { emptyData } from "../js/core/schema.js";
import { deferralCount } from "../js/core/rules.js";
import { parseLooseDate, normDate, strictDate } from "../js/core/dates.js";

const T0 = "2026-12-16T01:00:00.000Z", T1 = "2026-12-16T02:00:00.000Z";
const ctx = (over = {}) => ({ now: T0, weekId: "2026-12-14", today: "2026-12-16", ...over });
const fresh = () => emptyData(T0);

test("주간 업무 추가: 한 줄 [부서]·~마감·시각을 읽고, 부서를 자동완성 목록에 더하고, 첫 마감을 이력에 남긴다", () => {
  const d = fresh();
  const t = A.createTask(d, "adhoc", { title: "[인사부] 수요조사 회신 ~12/18 15시" }, {}, ctx({ id: "a1" }));
  assert.equal(t.id, "a1");
  assert.equal(t.title, "수요조사 회신");
  assert.equal(t.department, "인사부");
  assert.equal(t.dueDate, "2026-12-18");
  assert.equal(t.dueTime, "15:00");
  assert.equal(t.status, "todo");
  assert.equal(t.createdWeek, "2026-12-14");
  assert.deepEqual(d.settings.departments, ["인사부"]);
  assert.equal(d.settings.updatedAt, T0);
  assert.equal(t.dueHistory.length, 1);
  assert.equal(deferralCount(t.dueHistory), 0);
  assert.equal(d.tasks.length, 1);
});

test("날짜 칸을 고르면 글 속 ~날짜보다 먼저이고 글은 그대로 남는다", () => {
  const d = fresh();
  const t = A.createTask(d, "adhoc", { title: "[경영검사부] 실물검사 진행 (01/04~01/05 예정)", dueDate: "2027-01-04" }, {}, ctx());
  assert.deepEqual([t.department, t.title, t.dueDate], ["경영검사부", "실물검사 진행 (01/04~01/05 예정)", "2027-01-04"]);
  const u = A.createTask(d, "adhoc", { title: "자료 회신 ~12/30 15시", dueDate: "2026-12-29" }, {}, ctx());
  assert.deepEqual([u.title, u.dueDate, u.dueTime], ["자료 회신 ~12/30 15시", "2026-12-29", null]);
});

test("주간 업무 추가: 마감이 없으면 시간도 없다, extra(출처 메모)는 마지막에 덮어쓴다", () => {
  const d = fresh();
  const t = A.createTask(d, "adhoc", { title: "자료 정리", dueTime: "10:00" }, { sourceNoteId: "n1" }, ctx());
  assert.equal(t.dueDate, null);
  assert.equal(t.dueTime, null);
  assert.equal(t.sourceNoteId, "n1");
  assert.equal(t.department, "");
});

test("프로젝트·반복 업무 추가: 기본 상태와 주기 세부", () => {
  const d = fresh();
  const p = A.createTask(d, "project", { title: "체계 개편", targetDate: "2027-01-30" }, {}, ctx());
  assert.equal(p.status, "active");
  assert.equal(p.targetDate, "2027-01-30");
  const r = A.createTask(d, "recurring", { title: "월간 보고", cycle: "monthly", weekday: "wed" }, {}, ctx());
  assert.equal(r.monthlyWeek, "1");
  assert.equal(r.weekday, "wed");
  assert.equal(r.startDate, "2026-12-16");
  const daily = A.createTask(d, "recurring", { title: "현황 확인", cycle: "daily", weekday: "wed" }, {}, ctx());
  assert.equal(daily.weekday, null);
  assert.equal(daily.monthlyWeek, null);
});

test("완료 처리 ↔ 완료 취소: 완료 주차·완료일을 남기고 되돌리면 지운다", () => {
  const d = fresh();
  const t = A.createTask(d, "adhoc", { title: "a" }, {}, ctx());
  A.toggleDone(t, ctx({ now: T1 }));
  assert.equal(t.status, "done");
  assert.equal(t.doneWeek, "2026-12-14");
  assert.equal(t.doneDate, "2026-12-16");
  assert.equal(t.updatedAt, T1);
  A.toggleDone(t, ctx());
  assert.equal(t.status, "todo");
  assert.equal(t.doneWeek, null);
  const p = A.createTask(d, "project", { title: "p" }, {}, ctx());
  assert.equal(A.openStatus(p), "active");
});

test("회신 대기로: 대기 시작일과 대상, 대상을 비우면 예전 대상을 그대로 둔다", () => {
  const d = fresh();
  const t = A.createTask(d, "adhoc", { title: "a" }, {}, ctx());
  A.setWaiting(t, "  여신심사부 자료 ", ctx());
  assert.equal(t.status, "waiting");
  assert.equal(t.waitingSince, "2026-12-16");
  assert.equal(t.waitingFor, "여신심사부 자료");
  A.setStatus(t, "doing", ctx());
  assert.equal(t.waitingSince, null);
  A.setWaiting(t, "", ctx());
  assert.equal(t.waitingFor, "여신심사부 자료");
});

test("마감 바꾸기: 날짜만 옮기면 시간 유지, 지우면 시간도 지움, 같은 값이면 바꾸지 않음(시나리오 19·47)", () => {
  const d = fresh();
  const t = A.createTask(d, "adhoc", { title: "a", dueDate: "2026-12-18", dueTime: "15:00" }, {}, ctx());
  assert.equal(A.setDue(t, "2026-12-18", "15:00", ctx({ now: T1 })), false);
  assert.equal(t.updatedAt, T0);
  assert.equal(A.setDue(t, "2026-12-21", undefined, ctx({ now: T1 })), true);
  assert.equal(t.dueTime, "15:00");
  assert.equal(deferralCount(t.dueHistory), 1);
  A.setDue(t, "2026-12-21", "17:00", ctx());
  assert.equal(deferralCount(t.dueHistory), 1); // 같은 날 시간만 늦춘 것은 연기가 아니다
  A.setDue(t, null, undefined, ctx());
  assert.equal(t.dueDate, null);
  assert.equal(t.dueTime, null);
});

test("편집 창 고치기: 빈 이름은 무시, 부서는 목록에 더하고, 마감은 이력 규칙을 거친다", () => {
  const d = fresh();
  const t = A.createTask(d, "adhoc", { title: "a", dueDate: "2026-12-18" }, {}, ctx());
  A.updateTask(d, t, { title: "  ", department: "기획부", dueDate: "2026-12-22", dueTime: null, waitingFor: " x ", status: "doing" }, ctx({ now: T1 }));
  assert.equal(t.title, "a");
  assert.equal(t.department, "기획부");
  assert.ok(d.settings.departments.includes("기획부"));
  assert.equal(t.dueDate, "2026-12-22");
  assert.equal(deferralCount(t.dueHistory), 1);
  assert.equal(t.waitingFor, "x");
  assert.equal(t.status, "doing");
  assert.equal(t.updatedAt, T1);
  const r = A.createTask(d, "recurring", { title: "r", cycle: "weekly", weekday: "mon" }, {}, ctx());
  A.updateTask(d, r, { cycle: "daily", weekday: "tue" }, ctx());
  assert.equal(r.weekday, null);
  A.updateTask(d, r, { cycle: "monthly", monthlyWeek: "last", weekday: "" }, ctx());
  assert.equal(r.monthlyWeek, "last");
  assert.equal(r.weekday, null);
});

test("목표일·업무 메모: 바뀐 것이 없으면 false, 메모는 고친 주차를 남긴다", () => {
  const d = fresh();
  const p = A.createTask(d, "project", { title: "p" }, {}, ctx());
  assert.equal(A.setTarget(p, null, ctx()), false);
  assert.equal(A.setTarget(p, "2027-01-30", ctx()), true);
  assert.equal(A.setMemo(p, "", ctx()), false);
  assert.equal(A.setMemo(p, "메모", ctx()), true);
  assert.equal(p.memoWeek, "2026-12-14");
});

test("삭제·되살리기·되돌리기: 묘비 방식이고 되돌리면 그 사이 생긴 칸은 지운다", () => {
  const d = fresh();
  const t = A.createTask(d, "adhoc", { title: "a" }, {}, ctx());
  const before = structuredClone(t);
  A.toggleDone(t, ctx());
  t.extraField = 1;
  A.revertTask(t, before, ctx({ now: T1 }));
  assert.equal(t.status, "todo");
  assert.equal("extraField" in t, false);
  assert.equal(t.updatedAt, T1);
  A.deleteTask(t, ctx());
  assert.equal(t.deleted, true);
  assert.equal(d.tasks.length, 1);
  A.restoreTask(t, ctx());
  assert.equal(t.deleted, false);
});

test("순서: 하나만 옮기거나, 보이는 순서대로 다시 매긴다", () => {
  const d = fresh();
  const a = A.createTask(d, "project", { title: "a" }, {}, ctx()), b = A.createTask(d, "project", { title: "b" }, {}, ctx());
  A.setOrder(a, 5, ctx());
  assert.equal(a.order, 5);
  A.renumber([b, a], 100, ctx());
  assert.deepEqual([b.order, a.order], [100, 1100]);
});

test("주차 기록: 묘비였으면 새로 시작, 칸 고치기, 매일은 요일별·그 외는 수행 요일 하나", () => {
  const d = fresh();
  d.entries["x|2026-12-14"] = { taskId: "x", weekId: "2026-12-14", comment: "옛 내용", deleted: true };
  const e = A.setEntry(d, "x", "2026-12-14", { comment: "새 내용" }, ctx());
  assert.equal(e.deleted, undefined);
  assert.equal(e.comment, "새 내용");
  assert.equal(e.updatedAt, T0);
  const daily = { id: "dd", cycle: "daily" }, weekly = { id: "ww", cycle: "weekly" };
  A.toggleCheck(d, daily, "2026-12-14", "mon", ctx());
  const de = A.toggleCheck(d, daily, "2026-12-14", "tue", ctx());
  assert.deepEqual(de.checks, { mon: true, tue: true, wed: false, thu: false, fri: false });
  A.toggleCheck(d, weekly, "2026-12-14", "wed", ctx());
  const we = A.toggleCheck(d, weekly, "2026-12-14", "fri", ctx());
  assert.equal(we.doneDay, "fri");
  assert.equal(A.toggleCheck(d, weekly, "2026-12-14", "fri", ctx()).doneDay, null);
});

test("메모: 만들기·고치기·업무 연결 ↔ 해제·삭제", () => {
  const d = fresh();
  const n = A.createNote(d, { date: "2026-12-15", title: " 전략회의 " }, ctx({ id: "n1" }));
  assert.equal(d.notes.n1, n);
  assert.equal(n.kind, "meeting");
  assert.equal(n.title, "전략회의");
  assert.equal(n.weekId, "2026-12-14");
  A.toggleNoteLink(n, "t1", ctx());
  assert.deepEqual(n.relatedTaskIds, ["t1"]);
  A.toggleNoteLink(n, "t1", ctx());
  assert.deepEqual(n.relatedTaskIds, []);
  A.updateNote(n, { body: "- 안건" }, ctx({ now: T1 }));
  assert.equal(n.updatedAt, T1);
  A.deleteNote(n, ctx());
  assert.equal(n.deleted, true);
});

test("설정: 고칠 때마다 updatedAt, 매니저는 기본값 위에 덮어쓰기", () => {
  const d = fresh();
  assert.equal(A.rememberDept(d.settings, "", ctx()), false);
  assert.equal(A.rememberDept(d.settings, "인사부", ctx()), true);
  assert.equal(A.rememberDept(d.settings, "인사부", ctx()), false);
  A.setSetting(d.settings, "reportEmoji", true, ctx({ now: T1 }));
  assert.equal(d.settings.reportEmoji, true);
  assert.equal(d.settings.updatedAt, T1);
  A.setManager(d.settings, { tone: "quiet" }, { tone: "normal", start: "09:00", end: "18:00" }, ctx());
  assert.deepEqual(d.settings.manager, { tone: "quiet", start: "09:00", end: "18:00" });
  A.setManager(d.settings, { end: "19:00" }, { tone: "normal", start: "09:00", end: "18:00" }, ctx());
  assert.deepEqual(d.settings.manager, { tone: "quiet", start: "09:00", end: "19:00" });
});

test("휴가: 더하기·고치기(그대로 두기 목록은 남김)·[그대로 두기]·지우기", () => {
  const d = fresh();
  A.saveLeave(d.settings, { id: "v1", start: "2026-12-23", end: "2026-12-21", kind: "full", memo: "연말" }, ctx());
  assert.deepEqual(d.settings.leaves.map((l) => [l.id, l.start, l.end]), [["v1", "2026-12-21", "2026-12-23"]]);
  A.keepThroughLeave(d.settings, "v1", "t1", ctx());
  A.keepThroughLeave(d.settings, "v1", "t1", ctx());
  assert.deepEqual(d.settings.leaves[0].keep, ["t1"]);
  A.saveLeave(d.settings, { id: "v1", start: "2026-12-21", end: "2026-12-24", kind: "full" }, ctx());
  assert.equal(d.settings.leaves[0].end, "2026-12-24");
  assert.deepEqual(d.settings.leaves[0].keep, ["t1"]);
  A.saveLeave(d.settings, { id: "v2", start: "2026-12-30", kind: "pm" }, ctx());
  assert.equal(d.settings.leaves.length, 2);
  A.deleteLeave(d.settings, "v1", ctx({ now: T1 }));
  assert.deepEqual(d.settings.leaves.map((l) => l.id), ["v2"]);
  assert.equal(d.settings.updatedAt, T1);
});

test("날짜 글 읽기: 여러 형식, 연도 없는 날짜는 가까운 해로, 없는 날짜는 null", () => {
  const today = "2026-12-16";
  assert.equal(parseLooseDate("9/25", today), "2026-09-25"); // 석 달 전은 올해
  assert.equal(parseLooseDate("6/1", today), "2027-06-01"); // 반년 넘게 지난 날짜는 내년
  assert.equal(parseLooseDate("12.18", today), "2026-12-18");
  assert.equal(parseLooseDate("0105", today), "2027-01-05");
  assert.equal(parseLooseDate("20261218", today), "2026-12-18");
  assert.equal(parseLooseDate("2026.9.5", today), "2026-09-05");
  assert.equal(parseLooseDate("2/30", today), null);
  assert.equal(strictDate("2026-02-30"), null);
  assert.equal(normDate("2026-12-18", today), "2026-12-18");
  assert.equal(normDate("내일", today), null);
});
