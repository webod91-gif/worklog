import { test } from "node:test";
import assert from "node:assert/strict";
import {
  toDate, fmt, addDays, weekIdOf, weekDaysMonToFri, weekDaysMonToSun,
  addWeeks, weeksBetween, thursdayInfo, md, weekLabel, todayStr,
} from "../js/core/dates.js";

test("fmt/toDate: 타임존 변환 없이 왕복", () => {
  assert.equal(fmt(toDate("2026-09-14")), "2026-09-14");
  assert.equal(fmt(new Date(2026, 0, 5)), "2026-01-05"); // 앞자리 0 유지
});

test("toDate: 잘못된 형식은 예외", () => {
  assert.throws(() => toDate("2026/09/14"));
  assert.throws(() => toDate("2026-9-14"));
});

test("addDays: 월 경계 넘김", () => {
  assert.equal(addDays("2026-09-28", 4), "2026-10-02");
  assert.equal(addDays("2026-01-01", -1), "2025-12-31");
});

test("weekIdOf: 주 중 어떤 날이든 그 주 월요일", () => {
  // 2026-09-14는 월요일
  assert.equal(weekIdOf("2026-09-14"), "2026-09-14"); // 월
  assert.equal(weekIdOf("2026-09-17"), "2026-09-14"); // 목
  assert.equal(weekIdOf("2026-09-20"), "2026-09-14"); // 일
  assert.equal(weekIdOf("2026-09-21"), "2026-09-21"); // 다음 주 월
});

test("weekDaysMonToFri / MonToSun", () => {
  assert.deepEqual(weekDaysMonToFri("2026-09-14"),
    ["2026-09-14", "2026-09-15", "2026-09-16", "2026-09-17", "2026-09-18"]);
  assert.equal(weekDaysMonToSun("2026-09-14").length, 7);
  assert.equal(weekDaysMonToSun("2026-09-14")[6], "2026-09-20"); // 일요일
});

test("addWeeks / weeksBetween", () => {
  assert.equal(addWeeks("2026-09-14", 1), "2026-09-21");
  assert.equal(addWeeks("2026-09-14", 2), "2026-09-28");
  assert.equal(addWeeks("2026-09-21", -1), "2026-09-14");
  // 시나리오 6: 09-14 등록 → 09-28에서 N주째 = weeksBetween+1 = 3
  assert.equal(weeksBetween("2026-09-14", "2026-09-28"), 2);
  assert.equal(weeksBetween("2026-09-14", "2026-09-14"), 0);
  // 주 중 아무 날짜를 넣어도 주차 기준으로 계산
  assert.equal(weeksBetween("2026-09-17", "2026-09-25"), 1);
});

test("thursdayInfo: 목요일 기준 소속 월·N주차 (CLAUDE.md 3장 예시)", () => {
  // 2026-09-14 주차의 목요일 9/17 → 9월 3번째 목요일
  assert.deepEqual(thursdayInfo("2026-09-14"), { year: 2026, month: 9, nth: 3 });
  // 2026-09-28 주차의 목요일 10/1 → 10월 1번째 목요일
  assert.deepEqual(thursdayInfo("2026-09-28"), { year: 2026, month: 10, nth: 1 });
  // 2026-09-21 주차의 목요일 9/24 → 9월 4번째 목요일 (9월 마지막 주)
  assert.deepEqual(thursdayInfo("2026-09-21"), { year: 2026, month: 9, nth: 4 });
});

test("md: 월/일 표기", () => {
  assert.equal(md("2026-09-14"), "9/14");
  assert.equal(md("2026-10-02"), "10/2");
});

test("weekLabel: CLAUDE.md 3장 예시 문자열", () => {
  assert.equal(weekLabel("2026-09-14"), "2026년 9월 3주차 (9/14~9/18)");
  assert.equal(weekLabel("2026-09-28"), "2026년 10월 1주차 (9/28~10/2)");
});

test("todayStr: 주입한 시각의 로컬 날짜", () => {
  assert.equal(todayStr(new Date(2026, 8, 17, 23, 30)), "2026-09-17");
  assert.equal(todayStr(new Date(2026, 8, 17, 0, 5)), "2026-09-17");
});
