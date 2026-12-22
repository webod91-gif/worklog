// ② 멈춘 프로젝트 챙기기 (docs/PROJECT-CONCEPT.md 4장, 시나리오 61~62, 앱 1.20.0)
import { test } from "node:test";
import assert from "node:assert/strict";
import { staleProjects, lastTouched, quietDays, ownTouch } from "../js/core/projects.js";
import { todayAgenda } from "../js/core/today.js";
import { managerSays, managerPrefs, projectLine, projectTime, tidyEnd, tidyLine } from "../js/core/manager.js";
import * as A from "../js/core/actions.js";
import { validateBackup } from "../js/core/schema.js";
import { mergeData } from "../js/core/merge.js";

const W0 = "2026-11-23"; // 월요일
const TODAY = "2026-12-22"; // 화요일
const WK = "2026-12-21";
const P = managerPrefs({});
const proj = (id, extra = {}) => ({ id, type: "project", title: id, status: "active", createdWeek: W0, createdAt: "2026-11-23T01:00:00Z", updatedAt: "2026-11-24T01:00:00Z", ...extra });
const data = (tasks, extra = {}) => ({ schemaVersion: 2, meta: {}, weeks: [W0, WK], notes: {}, entries: {}, settings: {}, tasks, ...extra });

test("마지막으로 손댄 날: 프로젝트·주차 기록·딸린 업무·관련 메모 중 가장 최근", () => {
  const d = data([proj("p1"), { id: "a1", type: "adhoc", projectId: "p1", updatedAt: "2026-12-02T01:00:00Z" }],
    { entries: { "p1|2026-11-30": { taskId: "p1", weekId: "2026-11-30", progress: "x", updatedAt: "2026-12-01T01:00:00Z" } },
      notes: { n1: { id: "n1", relatedTaskIds: ["p1"], updatedAt: "2026-12-03T01:00:00Z" } } });
  assert.equal(lastTouched(d, d.tasks[0]), "2026-12-03");
  d.notes.n1.deleted = true;
  assert.equal(lastTouched(d, d.tasks[0]), "2026-12-02");
});

test("짚는 경우: 3주 넘게 기록 없는 진행중, 목표일 지남, 6주 넘은 보류", () => {
  const d = data([
    proj("old"),                                                          // 11/24 → 28일
    proj("fresh", { updatedAt: "2026-12-10T01:00:00Z" }),                  // 12일
    proj("target", { targetDate: "2026-12-18", updatedAt: "2026-12-21T01:00:00Z" }),
    proj("hold", { status: "hold" }),                                      // 28일 < 42일
    proj("hold2", { status: "hold", updatedAt: "2026-11-01T01:00:00Z", createdWeek: "2026-10-26" }),
    proj("done", { status: "done", doneWeek: WK }),
  ]);
  const s = staleProjects(d, TODAY, WK);
  assert.deepEqual(s.map((x) => [x.task.id, x.reason]), [["target", "target"], ["old", "stale"], ["hold2", "hold"]]);
  assert.equal(s[1].days, 28);
});

test("휴가일은 세지 않는다", () => {
  const leaves = [{ id: "l", start: "2026-12-14", end: "2026-12-18", kind: "full" }];
  assert.equal(quietDays("2026-11-24", TODAY, []), 28);
  assert.equal(quietDays("2026-11-24", TODAY, leaves), 23);
  const d = data([proj("p", { updatedAt: "2026-11-27T01:00:00Z" })], { settings: { leaves } }); // 25일 - 5 = 20
  assert.equal(staleProjects(d, TODAY, WK).length, 0);
});

test("다음 점검일: 그날까지 짚지 않고, 점검일만 정한 것은 손댄 것이 아니다(시나리오 61)", () => {
  const p = proj("p");
  const d = data([p]);
  A.setReviewAfter(p, "2027-01-05", { now: "2026-12-22T05:00:00Z" });
  assert.equal(p.reviewAfter, "2027-01-05");
  assert.equal(ownTouch(p), "2026-11-24T01:00:00Z");
  assert.equal(staleProjects(d, TODAY, WK).length, 0);
  assert.equal(staleProjects(d, "2027-01-05", "2027-01-04")[0].task.id, "p"); // 점검일이 되면 다시 짚는다
  // 다시 한 번 미뤄도 처음 손댄 시각을 잃지 않는다
  A.setReviewAfter(p, "2027-01-12", { now: "2027-01-05T05:00:00Z" });
  assert.equal(ownTouch(p), "2026-11-24T01:00:00Z");
  // 이름을 고치면 손댄 것
  A.updateTask(d, p, { title: "새 이름" }, { now: "2027-01-06T05:00:00Z" });
  assert.equal(ownTouch(p), "2027-01-06T05:00:00Z");
});

test("딸린 업무 하나를 고치면 짚지 않는다(시나리오 62)", () => {
  const a = { id: "a1", type: "adhoc", title: "t", projectId: "p", status: "todo", createdWeek: W0, updatedAt: "2026-11-24T01:00:00Z" };
  const d = data([proj("p"), a]);
  assert.equal(staleProjects(d, TODAY, WK).length, 1);
  A.setDue(a, "2026-12-30", undefined, { now: "2026-12-22T01:00:00Z" });
  assert.equal(staleProjects(d, TODAY, WK).length, 0);
});

test("프로젝트를 끄면 짚지 않는다", () => {
  const d = data([proj("p")], { settings: { modules: { project: false } } });
  assert.equal(staleProjects(d, TODAY, WK).length, 0);
  assert.equal(todayAgenda(d, TODAY).stale.length, 0);
});

test("말할 때: 오후·퇴근 전, 금요일은 하루 종일", () => {
  assert.equal(projectTime("morning", "tue"), false);
  assert.equal(projectTime("afternoon", "tue"), true);
  assert.equal(projectTime("wrap", "tue"), true);
  assert.equal(projectTime("after", "tue"), false);
  assert.equal(projectTime("morning", "fri"), true);
});

test("매니저 한 줄: 마감이 없으면 프로젝트 한 건을 이름으로, 있으면 건수 맨 뒤에", () => {
  const d = data([proj("성과관리 체계 구축"), proj("인수금융", { status: "hold", updatedAt: "2026-10-01T01:00:00Z", createdWeek: "2026-09-28" })]);
  const ag = todayAgenda(d, TODAY);
  assert.equal(managerSays(ag, { now: 600, prefs: P }).kind, "none"); // 오전엔 말하지 않는다
  const s = managerSays(ag, { now: 900, prefs: P });
  assert.equal(s.kind, "project");
  assert.equal(s.text, "'성과관리 체계 구축' 프로젝트는 4주째 기록이 없어요. 살펴볼 프로젝트가 1건 더 있어요.");
  assert.equal(s.action, true);
  assert.deepEqual(s.decide.map((t) => t.id), ["성과관리 체계 구축", "인수금융"]);
  // 마감 업무가 있으면 그쪽이 먼저
  d.tasks.push({ id: "a", type: "adhoc", title: "a", department: "부", dueDate: TODAY, status: "todo", createdWeek: W0, dueHistory: [] });
  const s2 = managerSays(todayAgenda(d, TODAY), { now: 900, prefs: P });
  assert.equal(s2.text, "오늘 마감 1건, 살펴볼 프로젝트 2건이 남았어요. 한번 살펴볼까요?");
  assert.deepEqual(s2.decide.map((t) => t.id), ["a", "성과관리 체계 구축", "인수금융"]);
  // 조용히
  const q = managerSays(todayAgenda(d, TODAY), { now: 900, prefs: { ...P, tone: "quiet" } });
  assert.equal(q.text, "오늘 마감 1건 · 살펴볼 프로젝트 2건");
});

test("휴가 전에는 프로젝트를 말하지 않는다", () => {
  const d = data([proj("p")], { settings: { leaves: [{ id: "l", start: "2026-12-24", end: "2026-12-24", kind: "full" }] } });
  const s = managerSays(todayAgenda(d, TODAY), { now: 900, prefs: P });
  assert.notEqual(s.kind, "project");
  assert.ok(!s.decide.some((t) => t.type === "project"));
});

test("문구: 목표일·보류, 조사", () => {
  const t = { task: { title: "A", targetDate: "2026-12-15" }, reason: "target", days: 3 };
  assert.equal(projectLine([t]), "'A' 프로젝트의 목표일 12/15가 지났어요. 한번 볼까요?");
  assert.equal(projectLine([{ ...t, task: { title: "A", targetDate: "2026-12-18" } }]), "'A' 프로젝트의 목표일 12/18이 지났어요. 한번 볼까요?");
  assert.equal(projectLine([{ task: { title: "B" }, reason: "hold", days: 45 }]), "보류해 둔 'B' 프로젝트가 6주째예요. 다시 볼까요?");
  assert.equal(projectLine([{ task: { title: "B" }, reason: "stale", days: 22 }], true), "'B' 3주째 기록 없음");
  assert.equal(tidyLine("review", { arg: "2주 뒤 1/5" }), "2주 뒤 1/5에 다시 볼게요.");
  assert.equal(tidyLine("target", { arg: "1/16" }), "목표일을 1/16으로 바꿨어요.");
});

test("살펴보기 끝: 프로젝트만 봤으면 '마감 정리'라 하지 않는다, 건너뛴 프로젝트는 프로젝트 섹션에", () => {
  assert.equal(tidyEnd({ acted: 1, projActed: 1 }).title, "살펴볼 프로젝트는 다 봤어요.");
  assert.equal(tidyEnd({ acted: 2, projActed: 1 }).title, "오늘 챙길 마감은 모두 정리됐어요.");
  assert.deepEqual(tidyEnd({ skipped: 1, skippedProj: 1 }).notes, ["건너뛴 프로젝트 1건은 프로젝트 섹션에 있어요."]);
});

test("다음 점검일은 기기 간 병합·백업에 남는다", () => {
  const p = proj("p");
  const local = data([p]);
  const remote = structuredClone(local);
  A.setReviewAfter(remote.tasks[0], "2027-01-05", { now: "2026-12-22T05:00:00Z" });
  const m = mergeData(local, remote);
  assert.equal(m.tasks[0].reviewAfter, "2027-01-05");
  assert.doesNotThrow(() => validateBackup(m));
  const bad = structuredClone(m); bad.tasks[0].reviewAfter = "12/5";
  assert.throws(() => validateBackup(bad));
});
