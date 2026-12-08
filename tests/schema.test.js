import { test } from "node:test";
import assert from "node:assert/strict";
import {
  emptyData, migrate, CURRENT_SCHEMA_VERSION, NewerSchemaError,
} from "../js/core/schema.js";

test("emptyData: 빈 구조와 현재 스키마 버전", () => {
  const d = emptyData("2026-09-17T00:00:00Z", "맥북");
  assert.equal(d.schemaVersion, CURRENT_SCHEMA_VERSION);
  assert.deepEqual(d.tasks, []);
  assert.deepEqual(d.weeks, []);
  assert.deepEqual(d.settings.departments, []);
  assert.equal(d.meta.lastDevice, "맥북");
});

test("migrate: v1 데이터를 현재 버전으로 올림", () => {
  const v1 = { schemaVersion: 1, tasks: [{ id: "a" }] };
  const out = migrate(v1);
  assert.equal(out.schemaVersion, CURRENT_SCHEMA_VERSION);
  assert.equal(out.tasks[0].id, "a");
  assert.deepEqual(out.entries, {}); // 누락 필드 보정
});

test("migrate: 더 높은 스키마는 저장 금지(NewerSchemaError)", () => {
  assert.throws(
    () => migrate({ schemaVersion: CURRENT_SCHEMA_VERSION + 1 }),
    NewerSchemaError,
  );
});

test("migrate: 누락 필드 보정", () => {
  const out = migrate({ schemaVersion: 2 });
  assert.ok(Array.isArray(out.tasks));
  assert.ok(Array.isArray(out.weeks));
  assert.ok(Array.isArray(out.settings.departments));
  assert.equal(typeof out.entries, "object");
  assert.equal(typeof out.notes, "object");
});
