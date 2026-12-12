// 앱 안 업무 매니저 (순수 함수). CLAUDE.md 18장.
// 오늘 묶음(core/today.js) + 지금 시각 + 설정 → 매니저가 할 말과 정할 업무.
// 업무 상태는 여기서 바꾸지 않는다(완료·마감 변경·회신 대기는 기존 함수로).
import { diffDays, weekdayKey } from "./dates.js?v=60";

export const TONES = ["off", "quiet", "normal", "thorough"];
const DEFAULTS = { tone: "normal", start: "09:00", end: "18:00" };

/** "HH:MM" → 자정부터 분. 잘못되면 null. */
export function toMin(hhmm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm || "");
  if (!m || +m[1] > 23 || +m[2] > 59) return null;
  return +m[1] * 60 + +m[2];
}
/** 분 → "HH:MM". */
export function hm(min) {
  return `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
}

/** settings.manager를 기본값과 합쳐 읽는다. 시작이 끝보다 늦으면 기본 근무 시간. */
export function managerPrefs(settings) {
  const m = (settings && settings.manager) || {};
  const tone = TONES.includes(m.tone) ? m.tone : DEFAULTS.tone;
  let start = toMin(m.start), end = toMin(m.end);
  if (start == null || end == null || end - start < 120) { start = toMin(DEFAULTS.start); end = toMin(DEFAULTS.end); }
  return { tone, start, end };
}

/** 시간대: pre | morning | noon | afternoon | wrap | after */
export function slotOf(now, { start, end }) {
  if (now < start) return "pre";
  if (now < 660) return "morning";      // 11:00
  if (now < 810) return "noon";         // 13:30
  if (now < end - 60) return "afternoon";
  if (now < end) return "wrap";
  return "after";
}

/**
 * 매니저가 정할 업무: 밀린 업무(오래된 순) → 오늘 마감. 회신 대기는 이미 빠져 있다.
 * '이따 다시'로 미룬 업무(snooze[id] > now)는 decide에서 빼고 snoozed로.
 */
export function decideList(agenda, now, snooze = {}) {
  const all = [...agenda.overdue, ...agenda.dueToday];
  const later = (t) => (snooze[t.id] ?? -1) > now;
  return { decide: all.filter((t) => !later(t)), snoozed: all.filter(later) };
}

function countPhrase(decide, today, sep) {
  const over = decide.filter((t) => t.dueDate < today).length, tod = decide.length - over;
  return [tod && `오늘 마감 ${tod}건`, over && `밀린 업무 ${over}건`].filter(Boolean).join(sep);
}

/** '꼼꼼히'에서 덧붙이는 한 문장(오래된 회신 대기 → 다음 근무일 마감 → 남은 반복 업무). */
function extraLine(agenda) {
  const w = agenda.waitingOld[0];
  if (w) return `회신 대기 ${diffDays(w.waitingSince, agenda.today)}일째인 업무가 있어요. 한 번 확인해 보시겠어요?`;
  if (agenda.dueNext.length) return `${weekdayKey(agenda.today) === "fri" ? "월요일" : "내일"} 마감 ${agenda.dueNext.length}건도 미리 보세요.`;
  const rec = agenda.recurringDaily.length + agenda.recurringToday.length;
  if (rec) return `반복 업무 ${rec}개도 남았어요.`;
  return "";
}

/**
 * → null(말투 끔) 또는 { kind, text, extra, action, decide, snoozed }
 *   kind: weekend | dayoff | snoozed | done | none | count(조용히) | pre | morning | noon | afternoon | wrap | after
 *   action: [정리하기]를 보일지
 * opts: { now(분), prefs(managerPrefs 결과), dayOff, snooze }
 */
export function managerSays(agenda, { now, prefs, dayOff = false, snooze = {} }) {
  if (!prefs || prefs.tone === "off") return null;
  const q = prefs.tone === "quiet";
  const { decide, snoozed } = decideList(agenda, now, snooze);
  const out = (kind, text, action = false) => ({
    kind, text, action, decide, snoozed,
    extra: prefs.tone === "thorough" && kind !== "weekend" && kind !== "dayoff" ? extraLine(agenda) : "",
  });
  const n = decide.length;
  if (agenda.weekend) return out("weekend", q ? "주말" : "주말입니다. 월요일에 뵙죠.");
  if (dayOff) return out("dayoff", q ? "쉬는 날" : "오늘은 쉬는 날로 해 두었어요. 내일 다시 챙길게요.");
  if (n === 0 && snoozed.length) {
    const at = hm(Math.min(...snoozed.map((t) => snooze[t.id])));
    return out("snoozed", q ? `${at}에 다시 알림` : `알겠습니다. ${at}에 다시 여쭐게요.`);
  }
  if (n === 0 && agenda.resolvedToday) {
    return out("done", q ? "오늘 마감 모두 정리"
      : now >= prefs.end - 60 ? "오늘 마감은 모두 정리했습니다. 마음 편히 퇴근하세요."
        : "오늘 마감은 모두 정리했습니다. 이제 다른 일에 집중하셔도 됩니다.");
  }
  if (n === 0) {
    const w = agenda.weekLeft;
    return out("none", q ? `오늘 마감 없음${w ? ` · 이번 주 남은 마감 ${w}건` : ""}`
      : w ? `오늘 마감 업무는 없습니다. 이번 주 남은 마감 ${w}건.` : "오늘은 급한 마감이 없습니다.");
  }
  if (q) return out("count", countPhrase(decide, agenda.today, " · "), true);
  const c = countPhrase(decide, agenda.today, ", ");
  const slot = slotOf(now, prefs);
  const text = {
    pre: `곧 시작이네요. ${c}입니다.`,
    morning: `좋은 아침입니다. ${c}이에요. 커피 한 잔 하고 시작하시죠.`,
    noon: `오전이 거의 끝났어요. 정할 업무가 아직 ${n}건 남았습니다.`,
    afternoon: `오늘 안에 어려우면 날짜를 옮겨 두는 것도 정리예요. 남은 ${n}건.`,
    wrap: `퇴근 한 시간 전입니다. 남은 ${n}건, 끝내든 날짜를 옮기든 정해 주세요.`,
    after: `저도 퇴근하고 싶어요. 남은 ${n}건은 날짜만 옮겨 두고 가셔도 됩니다.`,
  }[slot];
  return out(slot, text, true);
}

/** 화면을 다시 그려야 하는지 비교할 짧은 열쇠(시간대·건수·미룸이 바뀔 때만 달라진다). */
export function managerKey(said) {
  if (!said) return "off";
  return `${said.kind}|${said.decide.length}|${said.snoozed.length}|${said.extra}`;
}

/** 날짜 옮기기 빠른 선택지: 내일(금요일 제외) · 이번 주 금요일(월~수) · 다음 주 월요일. [label, date] */
export function moveChoices(today, addDaysFn) {
  const dk = weekdayKey(today);
  const idx = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"].indexOf(dk);
  const out = [];
  if (idx < 4) out.push(["내일", addDaysFn(today, 1)]);
  if (idx < 3) out.push(["이번 주 금요일", addDaysFn(today, 4 - idx)]);
  out.push(["다음 주 월요일", addDaysFn(today, 7 - idx)]);
  return out;
}
