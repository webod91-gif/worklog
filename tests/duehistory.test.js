import { test } from "node:test";
import assert from "node:assert/strict";
import { recordDueChange, deferralCount, originalDue } from "../js/core/rules.js";

test("시나리오 19: 9/20 → 9/25 → 9/30 = 연기 2회, 이후 9/28 앞당김은 그대로 2회", () => {
  let hist = [];
  // 최초 입력(빈 값 → 9/20): 기록만, 횟수 제외
  hist = recordDueChange(hist, null, "2026-09-20", "2026-09-01T00:00:00Z");
  assert.equal(deferralCount(hist), 0);
  // 9/20 → 9/25 (연기 1)
  hist = recordDueChange(hist, "2026-09-20", "2026-09-25", "2026-09-02T00:00:00Z");
  // 9/25 → 9/30 (연기 2)
  hist = recordDueChange(hist, "2026-09-25", "2026-09-30", "2026-09-03T00:00:00Z");
  assert.equal(deferralCount(hist), 2);
  // 최초 마감은 9/20
  assert.equal(originalDue(hist), "2026-09-20");
  // 9/30 → 9/28 앞당김: 기록되지만 횟수는 2회 그대로
  hist = recordDueChange(hist, "2026-09-30", "2026-09-28", "2026-09-04T00:00:00Z");
  assert.equal(deferralCount(hist), 2);
  assert.equal(hist.length, 4);
});

test("변화 없으면(from===to) 기록하지 않음", () => {
  const hist = recordDueChange([], "2026-09-20", "2026-09-20", "t");
  assert.equal(hist.length, 0);
});

test("originalDue: 기록 없으면 current 반환", () => {
  assert.equal(originalDue([], "2026-09-20"), "2026-09-20");
  assert.equal(originalDue(undefined, null), null);
});
