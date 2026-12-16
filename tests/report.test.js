// 보고용 복사 (CLAUDE.md 10장, 시나리오 18·34)
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildReport, indentLines } from "../js/core/report.js";
import { emptyData } from "../js/core/schema.js";

function data() {
  const d = emptyData("2026-09-07T00:00:00Z");
  d.weeks = ["2026-09-07", "2026-09-14"];
  const base = { memo: "", createdAt: "2026-09-07T00:00:00Z", updatedAt: "2026-09-07T00:00:00Z" };
  d.tasks = [
    { ...base, id: "p", type: "project", title: "성과관리 개편", status: "active", targetDate: "2026-10-31", createdWeek: "2026-09-07" },
    { ...base, id: "w", type: "recurring", title: "주간 실적 취합", status: "active", cycle: "weekly", startDate: "2026-09-01", createdWeek: "2026-09-07" },
    { ...base, id: "d", type: "recurring", title: "자금 현황 확인", status: "active", cycle: "daily", startDate: "2026-09-01", createdWeek: "2026-09-07" },
    { ...base, id: "a1", type: "adhoc", title: "자료 작성", status: "doing", department: "기획부", dueDate: "2026-09-20", dueHistory: [], createdWeek: "2026-09-07" },
    { ...base, id: "a2", type: "adhoc", title: "기초자료 제출", status: "waiting", department: "총무부", dueDate: "2026-09-25", waitingFor: "영업 실적 회신",
      dueHistory: [{ from: "2026-09-21", to: "2026-09-25", changedAt: "x" }], createdWeek: "2026-09-14" },
  ];
  d.entries = {
    "p|2026-09-07": { taskId: "p", weekId: "2026-09-07", health: "yellow", progress: "초안", updatedAt: "x" },
    "p|2026-09-14": { taskId: "p", weekId: "2026-09-14", progress: "협의 완료\n조정안 작성", nextPlan: "부서장 보고", updatedAt: "x" },
    "w|2026-09-14": { taskId: "w", weekId: "2026-09-14", doneDay: "fri", updatedAt: "x" },
    "d|2026-09-14": { taskId: "d", weekId: "2026-09-14", checks: { mon: true, tue: true, wed: true, thu: true, fri: false }, updatedAt: "x" },
  };
  d.notes = { n: { id: "n", weekId: "2026-09-14", date: "2026-09-15", kind: "meeting", title: "전략회의", body: "비밀 본문", relatedTaskIds: [] } };
  return d;
}

test("10장 형식: 머리말·섹션·항목", () => {
  const r = buildReport(data(), "2026-09-14");
  assert.match(r, /^\[2026년 9월 3주차 \(9\/14~9\/18\) 업무일지\]/);
  assert.match(r, /■ 프로젝트\n ○ 성과관리 개편 \(목표 10\/31\) \(주의\)/);
  assert.match(r, / - 주간 실적 취합 \[매주\] 완료 \(금 9\/18\)/); // 시나리오 34
  assert.match(r, / - 자금 현황 확인 \[매일\] 4\/5일 수행/);
  assert.match(r, / - \[기획부\] 자료 작성 \(마감 9\/20, 진행중, 2주째\)/);
  assert.match(r, / - \[총무부\] 기초자료 제출 \(마감 9\/25, 회신 대기: 영업 실적 회신, 연기 1회\)/);
});

test("시나리오 18: 이번 주 신호등이 비면 직전 주차 값(주의)을 쓴다", () => {
  assert.match(buildReport(data(), "2026-09-14"), /\(주의\)/);
  assert.match(buildReport(data(), "2026-09-14", { emoji: true }), /성과관리 개편 \(목표 10\/31\) 🟡/);
});

test("여러 줄은 줄바꿈 유지 + 둘째 줄 들여쓰기", () => {
  const r = buildReport(data(), "2026-09-14");
  assert.match(r, / {3}- 금주: 협의 완료\n {5}조정안 작성\n {3}- 차주: 부서장 보고/);
  assert.equal(indentLines("   - 금주: ", "a\nb"), "   - 금주: a\n     b");
});

test("범위: 이번 주 실적만 / 다음 주 계획만 (본문은 금주·차주)", () => {
  const t = buildReport(data(), "2026-09-14", { scope: "thisweek" });
  assert.doesNotMatch(t, /차주:/);
  assert.match(t, /금주:/);
  const n = buildReport(data(), "2026-09-14", { scope: "next" });
  assert.doesNotMatch(n, /금주:/);
  assert.doesNotMatch(n, /■ 반복업무/);
  assert.match(n, /차주: 부서장 보고/);
});

test("회의·연수는 선택 시에만, 날짜와 제목만 (본문 제외)", () => {
  assert.doesNotMatch(buildReport(data(), "2026-09-14"), /■ 회의·연수/);
  const r = buildReport(data(), "2026-09-14", { includeNotes: true });
  assert.match(r, /■ 회의·연수\n - 9\/15\(화\) 전략회의/);
  assert.doesNotMatch(r, /비밀 본문/);
});
