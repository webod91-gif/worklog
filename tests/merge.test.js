import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeData, mergeById, mergeByKey, mergeWeeks } from "../js/core/merge.js";

test("시나리오 9: 두 기기가 서로 다른 업무를 수정 → 둘 다 남는다", () => {
  const local = {
    tasks: [{ id: "a", title: "A-local", updatedAt: "2026-09-10T10:00:00Z" }],
    entries: {}, notes: {}, weeks: ["2026-09-14"], settings: { updatedAt: "1" },
  };
  const remote = {
    tasks: [{ id: "b", title: "B-remote", updatedAt: "2026-09-10T10:00:00Z" }],
    entries: {}, notes: {}, weeks: ["2026-09-21"], settings: { updatedAt: "1" },
  };
  const m = mergeData(local, remote);
  assert.deepEqual(m.tasks.map((t) => t.id).sort(), ["a", "b"]);
  assert.deepEqual(m.weeks, ["2026-09-14", "2026-09-21"]);
});

test("같은 업무는 updatedAt 최신이 이기고, 동률이면 remote", () => {
  const local = [{ id: "x", v: "L", updatedAt: "2026-09-10T10:00:00Z" }];
  const newer = [{ id: "x", v: "R", updatedAt: "2026-09-11T10:00:00Z" }];
  assert.equal(mergeById(local, newer)[0].v, "R");

  const older = [{ id: "x", v: "R-old", updatedAt: "2026-09-09T10:00:00Z" }];
  assert.equal(mergeById(local, older)[0].v, "L");

  const tie = [{ id: "x", v: "R-tie", updatedAt: "2026-09-10T10:00:00Z" }];
  assert.equal(mergeById(local, tie)[0].v, "R-tie"); // 동률 → remote
});

test("시나리오 10: 삭제(묘비)가 병합 후에도 유지, 되살아나지 않음", () => {
  // local은 예전 편집본, remote는 더 나중에 삭제 처리(tombstone)
  const local = [{ id: "d", title: "살아있음", deleted: false, updatedAt: "2026-09-10T10:00:00Z" }];
  const remote = [{ id: "d", title: "살아있음", deleted: true, updatedAt: "2026-09-11T10:00:00Z" }];
  const merged = mergeById(local, remote);
  assert.equal(merged[0].deleted, true);

  // 다시 한 번 병합해도(다른 기기가 예전 상태로 되밀어도) 삭제 유지
  const again = mergeById(merged, local);
  assert.equal(again[0].deleted, true);
});

test("시나리오 11: 한글·줄바꿈·이모지 원문 보존", () => {
  const text = "한글 코멘트 🟢🟡🔴\n둘째 줄";
  const local = { entries: { "t|w": { comment: text, updatedAt: "1" } } };
  const remote = { entries: {} };
  const m = mergeData(local, remote);
  assert.equal(m.entries["t|w"].comment, text);
});

test("mergeByKey / mergeWeeks 기본 동작", () => {
  const a = { "t|1": { v: "a", updatedAt: "1" } };
  const b = { "t|2": { v: "b", updatedAt: "1" } };
  assert.deepEqual(Object.keys(mergeByKey(a, b)).sort(), ["t|1", "t|2"]);
  assert.deepEqual(mergeWeeks(["2026-09-21", "2026-09-14"], ["2026-09-14"]),
    ["2026-09-14", "2026-09-21"]);
});

test("settings는 updatedAt 최신 채택", () => {
  const local = { settings: { departments: ["A"], updatedAt: "2026-09-10T00:00:00Z" } };
  const remote = { settings: { departments: ["A", "B"], updatedAt: "2026-09-12T00:00:00Z" } };
  assert.deepEqual(mergeData(local, remote).settings.departments, ["A", "B"]);
});
