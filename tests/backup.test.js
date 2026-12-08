import { test } from "node:test";
import assert from "node:assert/strict";
import {
  snapshotName, weekIdFromSnapshotName, pruneSnapshots, MAX_SNAPSHOTS,
} from "../js/core/backup.js";

test("스냅샷 파일 이름 왕복", () => {
  assert.equal(snapshotName("2026-09-14"), "backup-2026-09-14.json");
  assert.equal(weekIdFromSnapshotName("backup-2026-09-14.json"), "2026-09-14");
  assert.equal(weekIdFromSnapshotName("worklog.json"), null);
});

test("시나리오 32: 13주면 최근 12개만 남기고 가장 오래된 1개 삭제", () => {
  // 2026-09-14부터 13개 주차
  const weeks = [];
  let w = "2026-09-14";
  for (let i = 0; i < 13; i++) {
    weeks.push(w);
    const [y, m, d] = w.split("-").map(Number);
    const dt = new Date(y, m - 1, d + 7);
    w = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
  }
  const { keep, remove } = pruneSnapshots(weeks);
  assert.equal(keep.length, MAX_SNAPSHOTS); // 12
  assert.equal(remove.length, 1);
  assert.equal(remove[0], "2026-09-14"); // 가장 오래된 것
  assert.equal(keep[0], weeks[12]);      // 가장 최근이 맨 앞
});

test("12개 이하면 삭제 없음", () => {
  const { keep, remove } = pruneSnapshots(["2026-09-14", "2026-09-21"]);
  assert.equal(keep.length, 2);
  assert.equal(remove.length, 0);
});

import { snapshotId, snapshotInfo, replaceAuthoritative, hasContent } from "../js/core/backup.js";
import { mergeData, sameData } from "../js/core/merge.js";
import { orderBefore, sortByOrder } from "../js/core/rules.js";

test("복원 전 스냅샷 ID는 주간 스냅샷과 겹치지 않고 시간순으로 정렬된다", () => {
  const id = snapshotId("2026-09-14", "restore", new Date(2026, 8, 16, 15, 30, 12));
  assert.equal(id, "2026-09-14_restore-153012");
  assert.deepEqual(snapshotInfo(snapshotName(id)), { id, weekId: "2026-09-14", reason: "restore", time: "153012" });
  assert.deepEqual([id, "2026-09-21", "2026-09-14"].sort(), ["2026-09-14", id, "2026-09-21"]);
});

test("시나리오 32: 복원하면 복원 직전 상태가 새 스냅샷으로 남는다(같은 주차여도 덮어쓰지 않음)", () => {
  const ids = ["2026-09-14", snapshotId("2026-09-14", "restore", new Date(2026, 8, 16, 9, 0, 0))];
  assert.equal(pruneSnapshots(ids).keep.length, 2);
});

test("확정 교체: 복원 내용이 다른 기기와 병합해도 되돌아가지 않는다", () => {
  const old = { weeks: ["2026-09-14"], tasks: [{ id: "a", title: "옛 제목", updatedAt: "2026-09-14T00:00:00Z" }], entries: {}, notes: {}, settings: { departments: [] } };
  const current = { weeks: ["2026-09-14", "2026-09-21"],
    tasks: [{ id: "a", title: "새 제목", updatedAt: "2026-09-22T00:00:00Z" }, { id: "b", title: "나중 업무", updatedAt: "2026-09-22T00:00:00Z" }],
    entries: { "b|2026-09-21": { taskId: "b", comment: "x", updatedAt: "2026-09-22T00:00:00Z" } }, notes: {}, settings: { departments: [] } };
  const restored = replaceAuthoritative(current, old, "2026-09-23T00:00:00Z");
  // 다른 기기는 아직 current를 갖고 있다
  const other = mergeData(JSON.parse(JSON.stringify(current)), restored);
  assert.equal(other.tasks.find((t) => t.id === "a").title, "옛 제목");
  assert.equal(other.tasks.find((t) => t.id === "b").deleted, true);
  assert.equal(other.entries["b|2026-09-21"].deleted, true);
  assert.equal(hasContent(restored), true);
});

test("시나리오 16: 내보내기 → 가져오기 하면 업무·기록이 동일하게 복원된다", () => {
  const exported = JSON.parse(JSON.stringify({ weeks: ["2026-09-14"], tasks: [{ id: "a", title: "한글·줄바꿈\n😀", updatedAt: "1" }],
    entries: { "a|2026-09-14": { taskId: "a", weekId: "2026-09-14", comment: "코멘트", updatedAt: "1" } }, notes: {}, settings: { departments: ["인사부"] } }));
  const imported = replaceAuthoritative({ weeks: [], tasks: [], entries: {}, notes: {} }, exported, "2");
  const strip = (d) => JSON.parse(JSON.stringify(d, (k, v) => (k === "updatedAt" ? undefined : v)));
  assert.deepEqual(strip(imported.tasks), strip(exported.tasks));
  assert.deepEqual(strip(imported.entries), strip(exported.entries));
  assert.deepEqual(imported.settings.departments, ["인사부"]);
});

test("비교는 tasks 배열 순서·키 순서에 영향받지 않는다", () => {
  const a = { tasks: [{ id: "1", x: 1, y: 2 }, { id: "2" }], entries: {} };
  const b = { entries: {}, tasks: [{ id: "2" }, { y: 2, x: 1, id: "1" }] };
  assert.equal(sameData(a, b), true);
});

test("드래그 정렬: 옮긴 업무 하나의 order만 바뀌고 목표 바로 앞에 놓인다", () => {
  const list = [
    { id: "a", createdAt: "2026-09-01T00:00:00Z" },
    { id: "b", createdAt: "2026-09-02T00:00:00Z" },
    { id: "c", createdAt: "2026-09-03T00:00:00Z" },
  ];
  const o = orderBefore(list, "c", "b");
  const moved = list.map((t) => (t.id === "c" ? { ...t, order: o } : t));
  assert.deepEqual(sortByOrder(moved).map((t) => t.id), ["a", "c", "b"]);
  const o2 = orderBefore(list, "c", "a");
  assert.deepEqual(sortByOrder(list.map((t) => (t.id === "c" ? { ...t, order: o2 } : t))).map((t) => t.id), ["c", "a", "b"]);
});
