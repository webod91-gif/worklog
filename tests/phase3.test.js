// Phase 3 핵심 로직: 상태 변경, 직전 미수행, 프로젝트 이력, 완료 목록, 검색 보조, 메모 보조
import { test } from "node:test";
import assert from "node:assert/strict";
import { applyStatus, missedPrev, prevCycleWeek, isVisible, entryKey } from "../js/core/rules.js";
import { projectHistory } from "../js/core/history.js";
import { closedTasks, quickRange, sortResults, highlightParts, statusFilter } from "../js/core/lists.js";
import { autoNoteTitle, defaultNoteDate, noteDateOptions, joinNoteBodies, listEnter, isEmptyNote } from "../js/core/notes.js";
import { reviewByCategory } from "../js/core/review.js";

const W1 = "2026-09-14", W2 = "2026-09-21", W3 = "2026-09-28";

test("applyStatus: 완료하면 doneWeek·doneDate, 되돌리면 초기화", () => {
  const t = { type: "adhoc", status: "doing", createdWeek: W1 };
  applyStatus(t, "done", { weekId: W2, today: "2026-09-23" });
  assert.equal(t.doneWeek, W2);
  assert.equal(t.doneDate, "2026-09-23");
  applyStatus(t, "todo", { weekId: W3, today: "2026-09-30" });
  assert.equal(t.doneWeek, null);
  assert.equal(t.doneDate, null);
});

test("applyStatus: 회신 대기 시작일 기록, 다른 상태면 초기화하고 대기 대상은 유지 (4.3)", () => {
  const t = { type: "adhoc", status: "doing", waitingFor: "자료 회신" };
  applyStatus(t, "waiting", { weekId: W1, today: "2026-09-15" });
  assert.equal(t.waitingSince, "2026-09-15");
  applyStatus(t, "doing", { weekId: W1, today: "2026-09-18" });
  assert.equal(t.waitingSince, null);
  assert.equal(t.waitingFor, "자료 회신");
});

test("applyStatus: 반복업무 중단 → stoppedWeek, 그다음 주차부터 미표시", () => {
  const t = { type: "recurring", status: "active", cycle: "weekly", startDate: "2026-09-01" };
  applyStatus(t, "stopped", { weekId: W2, today: "2026-09-22" });
  assert.equal(t.stoppedWeek, W2);
  assert.equal(isVisible(t, W2), true);
  assert.equal(isVisible(t, W3), false);
});

test("시나리오 20 후반: 점검(직전 주차)에서 완료하면 그 주차엔 남고 다음 주차엔 사라진다", () => {
  const t = { id: "a", type: "adhoc", status: "doing", createdWeek: W1, dueDate: "2026-09-20" };
  applyStatus(t, "done", { weekId: W2, today: "2026-09-28" });
  assert.equal(isVisible(t, W2), true);
  assert.equal(isVisible(t, W3), false);
});

test("직전 미수행: 격주 업무는 직전 '해당' 주차를 본다", () => {
  const t = { id: "r", type: "recurring", status: "active", cycle: "biweekly", startDate: "2026-09-15" };
  const weeks = [W1, W2, W3];
  assert.equal(prevCycleWeek(t, weeks, W3), W1); // W2는 주기 아님
  const data = { weeks, entries: {} };
  assert.equal(missedPrev(t, data, W3), true);
  data.entries[entryKey("r", W1)] = { doneDay: "tue" };
  assert.equal(missedPrev(t, data, W3), false);
  assert.equal(missedPrev(t, data, W1), false); // 직전 해당 주차 없음
});

test("직전 미수행: 매일 업무는 5일 중 하나라도 빠지면 미수행, 삭제된 기록은 없는 것으로", () => {
  const t = { id: "d", type: "recurring", status: "active", cycle: "daily", startDate: "2026-09-01" };
  const all = { mon: true, tue: true, wed: true, thu: true, fri: true };
  const data = { weeks: [W1, W2], entries: { [entryKey("d", W1)]: { checks: { ...all, fri: false } } } };
  assert.equal(missedPrev(t, data, W2), true);
  data.entries[entryKey("d", W1)] = { checks: all };
  assert.equal(missedPrev(t, data, W2), false);
  data.entries[entryKey("d", W1)] = { checks: all, deleted: true };
  assert.equal(missedPrev(t, data, W2), true);
});

test("점검: 삭제된 기록은 비어 있는 것으로 본다", () => {
  const data = {
    tasks: [{ id: "p", type: "project", status: "active", createdWeek: W1 }],
    entries: { [entryKey("p", W2)]: { progress: "있음", deleted: true } },
  };
  assert.equal(reviewByCategory(data, W2).progressMissing.length, 1);
});

test("프로젝트 이력: 신호등 추이는 빈 주차에 직전 값을 흐리게 잇고, 타임라인은 최신순 + 연결 메모 (시나리오 24)", () => {
  const data = {
    weeks: ["2026-09-07", W1, W2, W3],
    tasks: [{ id: "p", type: "project", status: "done", createdWeek: W1, doneWeek: W2 }],
    entries: {
      [entryKey("p", W1)]: { progress: "초안", health: "yellow" },
      [entryKey("p", W2)]: { progress: "보고" },
      [entryKey("p", W3)]: { progress: "완료 뒤 기록" },
    },
    notes: { n: { id: "n", weekId: W2, date: "2026-09-22", title: "전략회의", relatedTaskIds: ["p"] } },
  };
  const h = projectHistory(data, "p");
  assert.deepEqual(h.trend.map((x) => [x.weekId, x.health, x.carried]), [[W1, "yellow", false], [W2, "yellow", true]]);
  assert.deepEqual(h.timeline.map((x) => x.weekId), [W2, W1]);
  assert.equal(h.timeline[0].notes[0].title, "전략회의");
});

test("완료 화면: 완료일 최신순, 기간·구분 필터 (시나리오 37)", () => {
  const data = { tasks: [
    { id: "a", type: "adhoc", status: "done", doneDate: "2026-09-10" },
    { id: "b", type: "project", status: "done", doneDate: "2026-09-20" },
    { id: "c", type: "recurring", status: "stopped", stoppedDate: "2026-09-15" },
    { id: "d", type: "adhoc", status: "doing" },
    { id: "e", type: "adhoc", status: "done", doneDate: "2026-08-31" },
    { id: "f", type: "adhoc", status: "done", doneDate: "2026-09-12", deleted: true },
  ] };
  const sep = quickRange("month", "2026-09-17");
  assert.deepEqual(sep, { from: "2026-09-01", to: "2026-09-30" });
  assert.deepEqual(closedTasks(data, sep).map((t) => t.id), ["b", "c", "a"]);
  assert.deepEqual(closedTasks(data, { kinds: ["adhoc"] }).map((t) => t.id), ["a", "e"]);
});

test("빠른 기간: 올해·최근 3개월·전체", () => {
  assert.deepEqual(quickRange("year", "2026-09-17"), { from: "2026-01-01", to: "2026-12-31" });
  assert.deepEqual(quickRange("3m", "2026-09-17"), { from: "2026-06-18", to: "2026-09-17" });
  assert.deepEqual(quickRange("all", "2026-09-17"), { from: null, to: null });
});

test("상태 필터", () => {
  assert.equal(statusFilter({ status: "stopped" }, "open"), false);
  assert.equal(statusFilter({ status: "hold" }, "open"), true);
  assert.equal(statusFilter({ status: "waiting" }, "waiting"), true);
  assert.equal(statusFilter({ status: "done" }, "closed"), true);
});

test("검색 결과 정렬: 완료일순·마감일순, 값 없는 항목은 뒤로", () => {
  const rs = [
    { kind: "adhoc", item: { dueDate: "2026-10-01", doneDate: "2026-09-02" } },
    { kind: "note", item: {} },
    { kind: "project", item: { targetDate: "2026-09-20" } },
    { kind: "adhoc", item: { dueDate: null, doneDate: "2026-09-05" } },
  ];
  assert.deepEqual(sortResults(rs, "due").map((r) => rs.indexOf(r)), [2, 0, 1, 3]);
  assert.deepEqual(sortResults(rs, "done").map((r) => rs.indexOf(r)), [3, 0, 1, 2]);
});

test("형광펜 강조 구간: 여러 단어, 대소문자 무시", () => {
  assert.deepEqual(highlightParts("IB 전략 회의 ib", "ib 회의"),
    [{ text: "IB", hit: true }, { text: " 전략 ", hit: false }, { text: "회의", hit: true }, { text: " ", hit: false }, { text: "ib", hit: true }]);
  assert.deepEqual(highlightParts("abc", ""), [{ text: "abc", hit: false }]);
});

test("메모: 자동 제목·기본 날짜·날짜 선택지", () => {
  assert.equal(autoNoteTitle({ date: "2026-09-15", kind: "meeting" }), "9/15(화) 회의");
  assert.equal(defaultNoteDate(W1, "2026-09-17"), "2026-09-17");
  assert.equal(defaultNoteDate(W1, "2026-09-23"), W1);
  const opts = noteDateOptions(W1);
  assert.equal(opts.length, 7);
  assert.deepEqual(opts[6], { value: "2026-09-20", label: "9/20(일)" });
});

test("메모: '- ' 목록 줄바꿈 이어가기와 끝내기 (시나리오 22)", () => {
  const v = "- 첫째";
  assert.deepEqual(listEnter(v, v.length), { value: "- 첫째\n- ", pos: 7 });
  const v2 = "- 첫째\n- ";
  assert.deepEqual(listEnter(v2, v2.length), { value: "- 첫째\n", pos: 5 });
  assert.equal(listEnter("일반 문장", 5), null);
});

test("메모: 두 내용 모두 남기기, 빈 메모 판정", () => {
  assert.match(joinNoteBodies("내 내용", "다른 내용"), /^내 내용\n\n─+ 다른 기기에서 수정한 내용 ─+\n다른 내용$/);
  assert.equal(joinNoteBodies("같음", "같음"), "같음");
  assert.equal(isEmptyNote({ title: " ", body: "", relatedTaskIds: [] }), true);
  assert.equal(isEmptyNote({ title: "", body: "", relatedTaskIds: ["x"] }), false);
});
