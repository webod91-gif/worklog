// 프로젝트 딸린 업무 (docs/PROJECT-CONCEPT.md ①)
import { test } from "node:test";
import assert from "node:assert/strict";
import * as A from "../js/core/actions.js";
import { emptyData, validateBackup } from "../js/core/schema.js";
import { mergeData } from "../js/core/merge.js";
import { projectOf, projectChoices, linkedTasks, linkedSummary, soleNoteProject } from "../js/core/projects.js";

const T0 = "2026-12-16T01:00:00.000Z", T1 = "2026-12-16T02:00:00.000Z";
const ctx = (over = {}) => ({ now: T0, weekId: "2026-12-14", today: "2026-12-16", ...over });
function setup() {
  const d = emptyData(T0);
  d.weeks = ["2026-12-14", "2026-12-21"];
  const p = A.createTask(d, "project", { title: "성과관리 체계" }, {}, ctx({ id: "p1" }));
  return { d, p };
}

test("추가할 때 프로젝트를 붙인다(v.projectId 또는 extra), 프로젝트 자신에는 붙지 않는다", () => {
  const { d } = setup();
  const a = A.createTask(d, "adhoc", { title: "자료 요청", projectId: "p1" }, {}, ctx({ id: "a1" }));
  const r = A.createTask(d, "recurring", { title: "주간 회의", cycle: "weekly" }, { projectId: "p1" }, ctx({ id: "r1" }));
  const b = A.createTask(d, "adhoc", { title: "그냥 업무" }, {}, ctx({ id: "a2" }));
  const p2 = A.createTask(d, "project", { title: "다른", projectId: "p1" }, {}, ctx({ id: "p2" }));
  assert.equal(a.projectId, "p1");
  assert.equal(r.projectId, "p1");
  assert.equal("projectId" in b, false);
  assert.equal("projectId" in p2, false);
});

test("setProject: 바꾸기·풀기, 없는 프로젝트·프로젝트 아닌 id는 거절, updatedAt을 남긴다", () => {
  const { d } = setup();
  const a = A.createTask(d, "adhoc", { title: "자료 요청" }, {}, ctx({ id: "a1" }));
  assert.equal(A.setProject(d, a, "p1", ctx({ now: T1 })), true);
  assert.equal(a.projectId, "p1");
  assert.equal(a.updatedAt, T1);
  assert.equal(A.setProject(d, a, "p1", ctx()), false);
  assert.equal(A.setProject(d, a, "nope", ctx()), false);
  assert.equal(A.setProject(d, a, "a1", ctx()), false);
  assert.equal(A.setProject(d, a, null, ctx()), true);
  assert.equal("projectId" in a, false);
  // 편집 창 patch로도
  A.updateTask(d, a, { projectId: "p1" }, ctx());
  assert.equal(a.projectId, "p1");
});

test("projectOf: 프로젝트가 삭제되면 연결이 안 보이고, 되살리면 돌아온다", () => {
  const { d, p } = setup();
  const a = A.createTask(d, "adhoc", { title: "자료 요청", projectId: "p1" }, {}, ctx({ id: "a1" }));
  assert.equal(projectOf(d, a), p);
  A.deleteTask(p, ctx());
  assert.equal(projectOf(d, a), null);
  assert.equal(a.projectId, "p1");
  A.restoreTask(p, ctx());
  assert.equal(projectOf(d, a), p);
});

test("projectChoices: 완료·삭제 프로젝트는 빼되, 지금 연결된 완료 프로젝트는 남긴다", () => {
  const { d, p } = setup();
  A.createTask(d, "project", { title: "보류" }, {}, ctx({ id: "p2" })).status = "hold";
  A.setStatus(p, "done", ctx());
  assert.deepEqual(projectChoices(d).map((t) => t.id), ["p2"]);
  assert.deepEqual(projectChoices(d, "p1").map((t) => t.id), ["p1", "p2"]);
});

test("linkedTasks·linkedSummary: 그 주차에 보이는 업무, 미완료 먼저, 마감 초과 수", () => {
  const { d } = setup();
  const late = A.createTask(d, "adhoc", { title: "늦은 일", dueDate: "2026-12-15", projectId: "p1" }, {}, ctx({ id: "a1" }));
  const soon = A.createTask(d, "adhoc", { title: "곧", dueDate: "2026-12-18", projectId: "p1" }, {}, ctx({ id: "a2" }));
  const rec = A.createTask(d, "recurring", { title: "회의", cycle: "weekly", startDate: "2026-12-14", projectId: "p1" }, {}, ctx({ id: "r1" }));
  const done = A.createTask(d, "adhoc", { title: "끝난 일", projectId: "p1" }, {}, ctx({ id: "a3" }));
  A.setStatus(done, "done", ctx());
  A.createTask(d, "adhoc", { title: "남의 일" }, {}, ctx({ id: "a4" }));
  const del = A.createTask(d, "adhoc", { title: "지운 일", projectId: "p1" }, {}, ctx({ id: "a5" }));
  A.deleteTask(del, ctx());
  const { shown, other, all } = linkedTasks(d, "p1", "2026-12-14");
  assert.deepEqual(shown.map((t) => t.id), ["a1", "a2", "r1", "a3"]);
  assert.equal(other.length, 0);
  assert.equal(all.length, 4);
  assert.deepEqual(linkedSummary(d, "p1", "2026-12-14", "2026-12-16"), { open: 3, overdue: 1 });
  // 다음 주: 완료한 업무는 이번 주까지만 보인다(5.3)
  const next = linkedTasks(d, "p1", "2026-12-21");
  assert.deepEqual(next.other.map((t) => t.id), ["a3"]);
  A.setStatus(late, "done", ctx());
  assert.deepEqual(linkedSummary(d, "p1", "2026-12-14", "2026-12-16"), { open: 2, overdue: 0 });
  assert.ok(soon && rec);
});

test("soleNoteProject: 관련 업무에 프로젝트가 하나일 때만", () => {
  const { d } = setup();
  A.createTask(d, "project", { title: "둘째" }, {}, ctx({ id: "p2" }));
  A.createTask(d, "adhoc", { title: "x" }, {}, ctx({ id: "a1" }));
  assert.equal(soleNoteProject(d, { relatedTaskIds: ["p1", "a1"] }), "p1");
  assert.equal(soleNoteProject(d, { relatedTaskIds: ["p1", "p2"] }), null);
  assert.equal(soleNoteProject(d, { relatedTaskIds: [] }), null);
});

test("병합·백업: 연결이 다른 기기로 넘어가고, 잘못된 projectId는 백업 검사에서 막는다", () => {
  const { d } = setup();
  const local = structuredClone(d);
  const remote = structuredClone(d);
  const a = A.createTask(remote, "adhoc", { title: "자료 요청" }, {}, ctx({ id: "a1" }));
  local.tasks.push(structuredClone(a));
  A.setProject(remote, a, "p1", ctx({ now: T1 }));
  const m = mergeData(local, remote);
  assert.equal(m.tasks.find((t) => t.id === "a1").projectId, "p1");
  assert.doesNotThrow(() => validateBackup(structuredClone(m)));
  const bad = structuredClone(m);
  bad.tasks.find((t) => t.id === "a1").projectId = "a|b";
  assert.throws(() => validateBackup(bad), /딸린 프로젝트/);
});

test("쓰는 기능에서 프로젝트를 끄면 연결을 지우지 않고 숨긴다(고르기·이름·미리 고르기)", () => {
  const { d } = setup();
  const a = A.createTask(d, "adhoc", { title: "자료 요청", projectId: "p1" }, {}, ctx({ id: "a1" }));
  d.settings.modules = { project: false };
  assert.equal(projectOf(d, a), null);
  assert.deepEqual(projectChoices(d), []);
  assert.equal(soleNoteProject(d, { relatedTaskIds: ["p1"] }), null);
  assert.equal(a.projectId, "p1");
  delete d.settings.modules;
  assert.equal(projectOf(d, a).id, "p1");
});
