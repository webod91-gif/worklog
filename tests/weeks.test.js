import { test } from "node:test";
import assert from "node:assert/strict";
import { canDeleteWeek, addWeek, removeWeek, weekRecords } from "../js/core/weeks.js";
import { mergeData } from "../js/core/merge.js";
import { migrate } from "../js/core/schema.js";

const base = () => migrate({
  schemaVersion: 2, weeks: ["2026-12-07", "2026-12-14", "2026-12-21"], tasks: [], entries: {}, notes: {},
});
const T = "2026-12-07"; // 이번 주

test("주차 삭제: 기록 없는 지난·앞 주차만 지울 수 있다", () => {
  const d = base();
  assert.equal(canDeleteWeek(d, "2026-12-21", T).ok, true);
  assert.equal(canDeleteWeek(d, T, T).ok, false); // 이번 주
  d.tasks.push({ id: "a", type: "adhoc", createdWeek: "2026-12-14", deleted: false });
  assert.equal(canDeleteWeek(d, "2026-12-14", T).ok, false);
  assert.match(canDeleteWeek(d, "2026-12-14", T).reason, /업무 1건/);
});

test("주차 삭제: 빈 entry·삭제된 메모는 기록으로 세지 않는다", () => {
  const d = base();
  d.entries["x|2026-12-21"] = { taskId: "x", weekId: "2026-12-21", comment: "", checks: { mon: false }, deleted: false };
  d.notes.n = { id: "n", weekId: "2026-12-21", deleted: true };
  assert.equal(weekRecords(d, "2026-12-21").total, 0);
  d.entries["x|2026-12-21"].comment = "메모";
  assert.equal(canDeleteWeek(d, "2026-12-21", T).ok, false);
});

test("주차 삭제는 병합 후에도 되살아나지 않고, 다시 만들면 되살아난다", () => {
  const a = base(), b = base();
  removeWeek(a, "2026-12-21", "2026-12-08T10:00:00Z");
  let m = mergeData(a, b);
  assert.deepEqual(m.weeks, ["2026-12-07", "2026-12-14"]);
  m = mergeData(b, a);
  assert.deepEqual(m.weeks, ["2026-12-07", "2026-12-14"]);
  // 다른 기기에서 나중에 다시 만든 경우
  addWeek(b, "2026-12-21", "2026-12-08T11:00:00Z");
  assert.ok(mergeData(a, b).weeks.includes("2026-12-21"));
});

test("삭제된 주차라도 그사이 다른 기기가 기록을 남겼으면 숨기지 않는다", () => {
  const a = base(), b = base();
  removeWeek(a, "2026-12-21", "2026-12-08T10:00:00Z");
  b.notes.n = { id: "n", weekId: "2026-12-21", deleted: false, updatedAt: "2026-12-08T09:00:00Z" };
  assert.ok(mergeData(a, b).weeks.includes("2026-12-21"));
});

test("schema v2 → v3: weekLog가 생긴다", () => {
  const d = base();
  assert.equal(d.schemaVersion, 3);
  assert.deepEqual(d.weekLog, {});
});
