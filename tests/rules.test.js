import { test } from "node:test";
import assert from "node:assert/strict";
import {
  matchesCycle, isVisible, weekOrdinal, dueStatus, isStruck,
  entryKey, latestPriorEntry,
} from "../js/core/rules.js";

// ---------- 반복업무 주기 매칭 ----------
test("시나리오 3: 격주 (시작 2026-09-15)", () => {
  const t = { type: "recurring", cycle: "biweekly", startDate: "2026-09-15" };
  assert.equal(isVisible(t, "2026-09-14"), true);  // 시작 주차
  assert.equal(isVisible(t, "2026-09-21"), false); // 홀수 주
  assert.equal(isVisible(t, "2026-09-28"), true);  // 짝수 주
});

test("시나리오 4: 매월 마지막 주", () => {
  const t = { type: "recurring", cycle: "monthly", monthlyWeek: "last", startDate: "2026-09-01" };
  assert.equal(isVisible(t, "2026-09-21"), true);  // 9월 4주차 = 9월 마지막
  assert.equal(isVisible(t, "2026-09-28"), false); // 10월 1주차
});

test("매월 N주차: 셋째 주", () => {
  const t = { type: "recurring", cycle: "monthly", monthlyWeek: "3", startDate: "2026-09-01" };
  assert.equal(matchesCycle(t, "2026-09-14"), true);  // 9월 3주차
  assert.equal(matchesCycle(t, "2026-09-21"), false); // 9월 4주차
});

test("매주/매일은 매 주차 표시", () => {
  const w = { type: "recurring", cycle: "weekly", startDate: "2026-09-01" };
  const d = { type: "recurring", cycle: "daily", startDate: "2026-09-01" };
  assert.equal(isVisible(w, "2026-09-14"), true);
  assert.equal(isVisible(d, "2026-10-19"), true);
});

test("반복업무: 시작 이전 미표시, 중단 이후 미표시", () => {
  const t = { type: "recurring", cycle: "weekly", startDate: "2026-09-15", stoppedWeek: "2026-09-21" };
  assert.equal(isVisible(t, "2026-09-07"), false); // 시작 전
  assert.equal(isVisible(t, "2026-09-14"), true);
  assert.equal(isVisible(t, "2026-09-21"), true);  // 중단 주차까지 표시
  assert.equal(isVisible(t, "2026-09-28"), false); // 중단 다음 주차부터 제외
});

// ---------- 프로젝트/주간 업무 표시·이월 ----------
test("시나리오 2: 프로젝트 완료 주차까지 표시, 다음 주차 제외", () => {
  const t = { type: "project", status: "done", createdWeek: "2026-09-14", doneWeek: "2026-09-21" };
  assert.equal(isVisible(t, "2026-09-14"), true);
  assert.equal(isVisible(t, "2026-09-21"), true);  // 완료 처리한 주차
  assert.equal(isVisible(t, "2026-09-28"), false); // 그다음 주차
});

test("시나리오 6: 주간 업무 N주째 배지", () => {
  const t = { type: "adhoc", createdWeek: "2026-09-14" };
  assert.equal(weekOrdinal(t, "2026-09-14"), 1);
  assert.equal(weekOrdinal(t, "2026-09-21"), 2);
  assert.equal(weekOrdinal(t, "2026-09-28"), 3); // "3주째"
  assert.equal(isVisible(t, "2026-09-28"), true); // 미완료면 계속 이월
});

test("삭제된 업무는 항상 제외", () => {
  const t = { type: "adhoc", createdWeek: "2026-09-14", deleted: true };
  assert.equal(isVisible(t, "2026-09-14"), false);
});

// ---------- 마감 표시 (시나리오 7, 38) ----------
test("시나리오 38: 오늘/내일/월요일 마감 배지", () => {
  // 오늘 9/17(목)
  assert.equal(dueStatus("2026-09-17", "2026-09-17").label, "오늘 마감");
  assert.equal(dueStatus("2026-09-18", "2026-09-17").label, "내일 마감");
  // 오늘 9/18(금), 마감 9/21(월) → 월요일 마감
  assert.equal(dueStatus("2026-09-21", "2026-09-18").label, "월요일 마감");
  // 완료 처리하면 배지 없음
  assert.equal(dueStatus("2026-09-17", "2026-09-17", { done: true }), null);
});

test("시나리오 7: 마감 초과=지연색, D-3 이내=주의색, 마감 미정=null", () => {
  const overdue = dueStatus("2026-09-14", "2026-09-17");
  assert.equal(overdue.label, "3일 초과");
  assert.equal(overdue.tone, "seal");

  const d3 = dueStatus("2026-09-20", "2026-09-17"); // 목→일, 3일 남음(금요일 아님)
  assert.equal(d3.label, "D-3");
  assert.equal(d3.tone, "caution");

  const far = dueStatus("2026-09-25", "2026-09-17"); // 8일 남음
  assert.equal(far.label, "D-8");
  assert.equal(far.tone, "muted");

  assert.equal(dueStatus(null, "2026-09-17"), null); // 마감 미정
});

// ---------- 완료(취소선) ----------
test("시나리오 5: 매일 반복업무는 5일 모두 체크해야 취소선", () => {
  const t = { type: "recurring", cycle: "daily" };
  const partial = { checks: { mon: true, tue: true, wed: true, thu: true, fri: false } };
  const full = { checks: { mon: true, tue: true, wed: true, thu: true, fri: true } };
  assert.equal(isStruck(t, partial), false);
  assert.equal(isStruck(t, full), true);
});

test("매주 반복업무는 doneDay가 있으면 취소선", () => {
  const t = { type: "recurring", cycle: "weekly" };
  assert.equal(isStruck(t, { doneDay: null }), false);
  assert.equal(isStruck(t, { doneDay: "wed" }), true);
  assert.equal(isStruck(t, undefined), false);
});

test("프로젝트/주간 업무는 상태 done이면 취소선", () => {
  assert.equal(isStruck({ type: "project", status: "active" }), false);
  assert.equal(isStruck({ type: "project", status: "done" }), true);
  assert.equal(isStruck({ type: "adhoc", status: "done" }), true);
});

// ---------- 이전 주차 참고 (시나리오 1, 17) ----------
test("시나리오 1·17: 가장 최근 이전 주차의 진척/차주계획 entry", () => {
  const weeks = ["2026-09-07", "2026-09-14", "2026-09-21"];
  const entries = {
    [entryKey("p1", "2026-09-07")]: { progress: "", nextPlan: "" },
    [entryKey("p1", "2026-09-14")]: { progress: "부서 협의 완료", nextPlan: "조정안 작성" },
  };
  const found = latestPriorEntry(entries, weeks, "p1", "2026-09-21",
    (e) => (e.progress || "").trim() !== "");
  assert.equal(found.weekId, "2026-09-14");
  assert.equal(found.entry.progress, "부서 협의 완료");
  assert.equal(found.entry.nextPlan, "조정안 작성");

  // 이전에 아무 진척도 없으면 null
  const none = latestPriorEntry(entries, weeks, "p1", "2026-09-07",
    (e) => (e.progress || "").trim() !== "");
  assert.equal(none, null);
});

// 이번 주 해당 없는 반복 업무의 다음 차례 (1.18.1)
import { nextCycleWeek as ncw } from "../js/core/rules.js";
const recT = (extra) => ({ id: "x", type: "recurring", title: "x", cycle: "biweekly", weekday: null, monthlyWeek: null,
  startDate: "2026-12-14", status: "active", createdWeek: "2026-12-14", stoppedWeek: null, ...extra });

test("격주 쉬는 주에는 다음 차례 주를, 해당 주에는 null", () => {
  assert.equal(ncw(recT({}), "2026-12-21"), "2026-12-28");
  assert.equal(ncw(recT({}), "2026-12-14"), null);
});
test("매월 마지막 주: 12/21 주(12월 4주차)는 해당 아님 → 12/28 주가 12월 마지막 주", () => {
  assert.equal(ncw(recT({ cycle: "monthly", monthlyWeek: "last", startDate: "2026-12-01", createdWeek: "2026-11-30" }), "2026-12-21"), "2026-12-28");
});
test("시작일이 다음 달이면 그 주를, 등록 전 주·중단·삭제는 null", () => {
  assert.equal(ncw(recT({ cycle: "weekly", startDate: "2027-01-06", createdWeek: "2026-12-21" }), "2026-12-21"), "2027-01-04");
  assert.equal(ncw(recT({ createdWeek: "2026-12-21" }), "2026-12-14"), null);
  assert.equal(ncw(recT({ status: "stopped", stoppedWeek: "2026-12-14" }), "2026-12-21"), null);
  assert.equal(ncw(recT({ deleted: true }), "2026-12-21"), null);
});
