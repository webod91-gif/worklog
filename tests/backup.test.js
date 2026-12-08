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
