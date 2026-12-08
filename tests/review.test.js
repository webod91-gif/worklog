import { test } from "node:test";
import assert from "node:assert/strict";
import { reviewByCategory, hasNothingToReview } from "../js/core/review.js";
import { entryKey } from "../js/core/rules.js";

const PREV = "2026-09-21"; // 직전 주차 (다음 주 = 09-28, 그 금요일 10/2)

test("시나리오 20: 점검 화면에 진척 미기재·미수행·마감 초과·회신 대기가 모인다", () => {
  const data = {
    tasks: [
      // 진행중인데 직전 주차 진척 비어 있음 → progressMissing
      { id: "p1", type: "project", status: "active", createdWeek: "2026-09-07" },
      // 직전 주차 신호등 red → delayed (진척은 있음)
      { id: "p2", type: "project", status: "active", createdWeek: "2026-09-07" },
      // 매주 반복인데 직전 주차 미수행 → recurringMissed
      { id: "r1", type: "recurring", status: "active", cycle: "weekly", startDate: "2026-09-01" },
      // 마감 초과 주간 업무 → dueImminent
      { id: "a1", type: "adhoc", status: "doing", createdWeek: "2026-09-07", dueDate: "2026-09-18" },
      // 회신 대기 → waiting (+ 마감 임박도 같이 잡힘)
      { id: "a2", type: "adhoc", status: "waiting", createdWeek: "2026-09-07", dueDate: "2026-09-25" },
      // 마감 먼 미완료 업무 → 점검 대상 아님
      { id: "a3", type: "adhoc", status: "doing", createdWeek: "2026-09-07", dueDate: "2026-12-31" },
    ],
    entries: {
      [entryKey("p2", PREV)]: { progress: "일부 진행", health: "red" },
      [entryKey("r1", PREV)]: { doneDay: null }, // 미수행
    },
  };
  const g = reviewByCategory(data, PREV);
  assert.deepEqual(g.progressMissing.map((i) => i.taskId), ["p1"]);
  assert.deepEqual(g.delayed.map((i) => i.taskId), ["p2"]);
  assert.deepEqual(g.recurringMissed.map((i) => i.taskId), ["r1"]);
  assert.deepEqual(g.dueImminent.map((i) => i.taskId).sort(), ["a1", "a2"]);
  assert.deepEqual(g.waiting.map((i) => i.taskId), ["a2"]);
});

test("점검할 항목이 없으면 hasNothingToReview = true", () => {
  const data = {
    tasks: [
      { id: "p1", type: "project", status: "active", createdWeek: "2026-09-07" },
    ],
    entries: { [entryKey("p1", PREV)]: { progress: "이번 주 진척 기재함" } },
  };
  assert.equal(hasNothingToReview(data, PREV), true);
});

test("매주 반복업무가 직전 주차에 수행됐으면 점검 대상 아님", () => {
  const data = {
    tasks: [{ id: "r1", type: "recurring", status: "active", cycle: "weekly", startDate: "2026-09-01" }],
    entries: { [entryKey("r1", PREV)]: { doneDay: "wed" } },
  };
  assert.equal(reviewByCategory(data, PREV).recurringMissed.length, 0);
});
