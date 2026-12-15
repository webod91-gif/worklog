// 앱 안 업무 매니저 (순수 함수). CLAUDE.md 18장.
// 오늘 묶음(core/today.js) + 지금 시각 + 설정 → 매니저가 할 말과 정할 업무.
// 업무 상태는 여기서 바꾸지 않는다(완료·마감 변경·회신 대기는 기존 함수로).
import { diffDays, weekdayKey, md } from "./dates.js?v=66";
import { timeMin } from "./due.js?v=66";
import { halfDayPrefs, mdw } from "./leave.js?v=66";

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
  if (now >= end) return "after";
  if (now >= end - 60) return "wrap";   // 퇴근 1시간 전(오후 반차면 12:00부터, 18.12)
  if (now < 660) return "morning";      // 11:00
  if (now < 810) return "noon";         // 13:30
  return "afternoon";
}

/** 오늘 마감 중 마감 시간이 지났거나 1시간 안으로 다가온 업무인지 (v4.14) */
const pressing = (t, now) => t.dueTime != null && timeMin(t.dueTime) != null && timeMin(t.dueTime) <= now + 60;

/**
 * 매니저가 정할 업무: 마감 시간이 1시간 안이거나 지난 오늘 마감(v4.14) → 밀린 업무(오래된 순)
 * → 나머지 오늘 마감(마감 시간 순, 시간 없음 마지막). 회신 대기는 이미 빠져 있다.
 * '이따 다시'로 미룬 업무(snooze[id] > now)는 decide에서 빼고 snoozed로.
 */
export function decideList(agenda, now, snooze = {}) {
  const urgent = agenda.dueToday.filter((t) => pressing(t, now));
  // 휴가 전(18.12): 휴가 중·복귀 직후 마감인 업무를 뒤에 더한다
  const all = [...urgent, ...agenda.overdue, ...agenda.dueToday.filter((t) => !pressing(t, now)), ...(agenda.preLeave || [])];
  const later = (t) => (snooze[t.id] ?? -1) > now;
  return { decide: all.filter((t) => !later(t)), snoozed: all.filter(later) };
}

function countPhrase(decide, today, sep) {
  const over = decide.filter((t) => t.dueDate < today).length, tod = decide.length - over;
  return [tod && `오늘 마감 ${tod}건`, over && `기한이 지난 업무 ${over}건`].filter(Boolean).join(sep);
}

/** '꼼꼼히'에서 덧붙이는 한 문장(오래된 회신 대기 → 다음 근무일 마감 → 남은 반복 업무). */
function extraLine(agenda) {
  // 오후 반차: 13:00 뒤 마감인 오늘 업무(18.12)
  if (agenda.leaveToday && agenda.leaveToday.kind === "pm") {
    const n = (agenda.dueToday || []).filter((t) => t.dueTime && t.dueTime > "13:00").length;
    if (n) return `오후 반차라 13:00 전에 볼 마감이 ${n}건 있어요.`;
  }
  const w = agenda.waitingOld[0];
  if (w) return `회신을 기다린 지 ${diffDays(w.waitingSince, agenda.today)}일 된 업무가 있어요.`;
  if (agenda.dueNext.length) return `${weekdayKey(agenda.today) === "fri" ? "월요일" : "내일"} 마감도 ${agenda.dueNext.length}건 있어요.`;
  const rec = agenda.recurringDaily.length + agenda.recurringToday.length;
  if (rec) return `오늘 확인할 반복 업무는 ${rec}개예요.`;
  return "";
}

/**
 * → null(말투 끔) 또는 { kind, text, extra, action, decide, snoozed }
 *   kind: leave | weekend | dayoff | before | return | snoozed | done | none | count(조용히) | pre | morning | noon | afternoon | wrap | after
 *   action: [정리하기]를 보일지
 * opts: { now(분), prefs(managerPrefs 결과), dayOff, snooze }
 */
export function managerSays(agenda, { now, prefs: basePrefs, dayOff = false, snooze = {} }) {
  if (!basePrefs || basePrefs.tone === "off") return null;
  const q = basePrefs.tone === "quiet";
  const prefs = halfDayPrefs(basePrefs, agenda.leaveToday); // 반차면 시간대를 반나절로(18.12)
  const lv = agenda.leave;
  const { decide, snoozed } = decideList(agenda, now, snooze);
  const out = (kind, text, action = false) => ({
    kind, text, action, decide, snoozed,
    extra: prefs.tone === "thorough" && !["weekend", "dayoff", "leave"].includes(kind) ? extraLine(agenda) : "",
  });
  const n = decide.length;
  // 휴가 중: 재촉도 [정리하기]도 없다(18.12)
  if (lv && lv.phase === "during") {
    return { kind: "leave", text: q ? `휴가 중 · ${md(lv.returnDay)} 복귀` : `휴가 중이에요. ${mdw(lv.returnDay)}에 봬요.`, action: false, decide: [], snoozed: [], extra: "" };
  }
  if (agenda.weekend) return out("weekend", q ? "주말" : "즐거운 주말 보내요!");
  if (dayOff) return out("dayoff", q ? "쉬는 날" : "오늘은 쉬는 날이에요. 푹 쉬어요!");
  // 휴가 전: 휴가 시작일과 정할 업무 수(18.12)
  if (lv && lv.phase === "before" && n > 0) {
    return out("before", q ? `${md(lv.start)}부터 휴가 · 정할 업무 ${n}건` : `${md(lv.start)}부터 휴가예요. 그 전에 정할 업무 ${n}건이 있어요.`, true);
  }
  if (n === 0 && snoozed.length) {
    const at = hm(Math.min(...snoozed.map((t) => snooze[t.id])));
    return out("snoozed", q ? `${at}에 다시 확인` : `${at}에 다시 볼게요.`);
  }
  // '오늘' 목록에 회신 대기 업무가 남아 있으면 그 건수를 함께 말한다(숫자·범위를 화면과 맞춤, 18.5)
  const wd = agenda.waitingDue || 0;
  if (n === 0 && agenda.resolvedToday) {
    return out("done", q ? `오늘 마감 모두 정리${wd ? ` · 회신 대기 ${wd}건` : ""}`
      : wd ? `오늘 챙길 마감은 모두 정리됐어요. 남은 ${wd}건은 회신을 기다리는 업무예요.`
        : now >= prefs.end - 60 ? "오늘 챙길 마감은 모두 정리됐어요. 고생 많았어요!"
          : "오늘 챙길 마감은 모두 정리됐어요. 한결 가볍네요!");
  }
  // 복귀 첫날: 휴가 중 마감이 지난 업무·휴가 전부터 회신 대기인 업무 수(재촉 없이 건수만)
  if (lv && lv.phase === "return" && (agenda.backOverdue || agenda.backWaiting)) {
    const a = agenda.backOverdue, w = agenda.backWaiting;
    const parts = [a && `휴가 중 마감이 지난 업무 ${a}건`, w && `회신 대기 ${w}건`].filter(Boolean);
    const qp = [a && `기한이 지난 업무 ${a}건`, w && `회신 대기 ${w}건`].filter(Boolean);
    return out("return", q ? ["복귀 첫날", ...qp].join(" · ") : `다녀오셨어요! ${parts.join(", ")}이 있어요.`, n > 0);
  }
  if (n === 0 && lv && lv.phase === "before") {
    return out("before", q ? `${md(lv.start)}부터 휴가 · 정할 업무 없음` : `${md(lv.start)}부터 휴가예요. 휴가 전에 정할 업무는 없어요.`);
  }
  if (n === 0) {
    const w = agenda.weekLeft;
    if (wd) return out("none", q ? `챙길 마감 없음 · 회신 대기 ${wd}건` : `오늘 챙길 마감은 없어요. 마감이 된 ${wd}건은 회신을 기다리는 업무예요.`);
    return out("none", q ? `챙길 마감 없음${w ? ` · 이번 주 남은 마감 ${w}건` : ""}`
      : w ? `오늘 챙길 마감은 없어요. 이번 주 남은 마감은 ${w}건이에요.` : "지금 챙길 마감은 없어요.");
  }
  // 곧 다가오는 마감 시간(아직 안 지났고 1시간 안) — 가장 이른 것 하나만 말한다(v4.14)
  const soon = decide.filter((t) => t.dueDate === agenda.today && pressing(t, now) && timeMin(t.dueTime) > now)
    .map((t) => t.dueTime).sort()[0];
  if (q) return out("count", countPhrase(decide, agenda.today, " · ") + (soon ? ` · ${soon} 마감 임박` : ""), true);
  const c = countPhrase(decide, agenda.today, ", ");
  const lead = soon ? `곧 ${soon} 마감이에요. ` : "";
  const slot = slotOf(now, prefs);
  // 대사안(docs/MANAGER-VOICE-AND-TONE.md) 기준. 점심·퇴근 후는 시각을 단정하지 않는다
  // (11시·식후에 "점심시간"은 어색하고, 퇴근을 15시로 둔 사람에게 "늦은 시간"은 틀린 말).
  // 건수는 회신 대기를 뺀 '마감' 범위로만 말한다(18.5: "남은 일 전부"처럼 들리지 않게).
  const text = {
    pre: `근무 시작 전이에요. ${c}이 있어요.`,
    morning: `좋은 아침이에요! ${c}이 있어요.`,
    noon: `아직 ${c}이 남아 있어요.`,
    afternoon: `${c}이 남았어요. 일정에 맞춰 한번 살펴볼까요?`,
    wrap: `슬슬 퇴근 준비할 시간이네요. 남은 마감 ${n}건, 같이 살펴봐요.`,
    after: `근무 시간이 지났네요. ${c}이 남아 있어요.`,
  }[slot];
  return out(slot, lead + text, true);
}

/** 화면을 다시 그려야 하는지 비교할 짧은 열쇠. 문구가 같으면 같은 열쇠(다시 읽어 주지 않는다). */
export function managerKey(said) {
  if (!said) return "off";
  return `${said.kind}|${said.decide.length}|${said.snoozed.length}|${said.text}|${said.extra}`;
}

// ── 정리하기 패널의 말 (18.6). 동작을 실제로 한 뒤에만 쓴다. 조용히는 사실만 ──
const DONE_LINES = ["와, 하나 끝났다!", "휴, 하나 줄었어요.", "하나 마무리했네요."];

/**
 * kind: start | done | move | same | wait | later | noLater | skip | undo
 * arg: done → 이번 정리에서 몇 번째 완료인지(0부터, 같은 반응이 연달아 나오지 않게 돌아가며),
 *      move·same → "12/16", later → "15:30"
 */
export function tidyLine(kind, { quiet = false, arg = "" } = {}) {
  const L = {
    start: ["하나씩 살펴볼까요?", ""],
    done: [DONE_LINES[(+arg || 0) % DONE_LINES.length], "완료 처리함"],
    move: [`${arg}로 옮겨 뒀어요.`, `마감일 ${arg}`],
    same: [`마감일이 이미 ${arg}예요. 다른 날을 골라 볼까요?`, `마감일이 이미 ${arg}`],
    wait: ["이제 회신을 기다리면 되겠네요.", "회신 대기"],
    later: [`${arg}에 다시 볼게요. 마감일은 그대로예요.`, `${arg}에 다시 확인 · 마감일 그대로`],
    noLater: ["오늘은 더 미룰 시간이 없어요. 필요하면 날짜를 옮겨 보세요.", "오늘은 미룰 시간 없음"],
    skip: ["다음 업무를 볼게요.", "건너뜀"],
    undo: ["완료를 되돌렸어요. 다시 볼게요.", "완료 취소함"],
  }[kind];
  return L ? L[quiet ? 1 : 0] : "";
}

/**
 * 정리하기 마지막 화면. 미루거나 건너뛴 업무가 남아 있으면 '모두 정리'라 하지 않는다.
 * snoozedAt: 미룬 업무들의 다시 볼 시각(분), skipped: 건너뛰어 아직 남은 건수,
 * acted: 이번 정리에서 완료·날짜 옮기기·회신 대기로 처리한 건수
 */
export function tidyEnd({ snoozedAt = [], skipped = 0, acted = 0, quiet = false }) {
  const s = snoozedAt.length;
  if (!s && !skipped) {
    if (!acted) return { title: quiet ? "챙길 마감 없음" : "지금 챙길 마감은 없어요.", notes: [] };
    return { title: quiet ? "오늘 마감 모두 정리" : "오늘 챙길 마감은 모두 정리됐어요.", notes: quiet ? [] : ["고생 많았어요!"] };
  }
  const notes = [];
  if (s) {
    const at = hm(Math.min(...snoozedAt));
    notes.push(new Set(snoozedAt).size > 1 ? `가장 빠른 확인 ${at} · 미룬 업무 ${s}건`
      : quiet ? `${at}에 ${s}건 다시 확인` : `${at}에 ${s}건 다시 볼게요.`);
  }
  if (skipped) notes.push(quiet ? `건너뛴 ${skipped}건은 '오늘' 목록에 남음` : `건너뛴 업무 ${skipped}건은 '오늘' 목록에 남아 있어요.`);
  return { title: quiet ? "이번 정리 끝" : "이번 확인은 여기까지예요.", notes };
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
