// 앱 안 업무 매니저 (순수 함수). CLAUDE.md 18장.
// 오늘 묶음(core/today.js) + 지금 시각 + 설정 → 매니저가 할 말과 정할 업무.
// 업무 상태는 여기서 바꾸지 않는다(완료·마감 변경·회신 대기는 기존 함수로).
import { diffDays, weekdayKey, md, addDays, dayWord } from "./dates.js?v=95";
import { timeMin } from "./due.js?v=95";
import { halfDayPrefs, mdw } from "./leave.js?v=95";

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
export function decideList(agenda, now, snooze = {}, checked = []) {
  const urgent = agenda.dueToday.filter((t) => pressing(t, now));
  // 휴가 전(18.12): 휴가 중·복귀 직후 마감인 업무를 뒤에 더한다
  const all = [...urgent, ...agenda.overdue, ...agenda.dueToday.filter((t) => !pressing(t, now)), ...(agenda.preLeave || [])];
  // 복귀 첫날: 휴가 전부터 회신 대기인 업무를 맨 뒤에 — 회신이 왔는지 확인하게(1.16.0). 이미 앞에 있거나 '계속 기다리기'한 것은 뺀다
  const ids = new Set(all.map((t) => t.id));
  backChecks(agenda, checked).forEach((t) => { if (!ids.has(t.id)) all.push(t); });
  const later = (t) => (snooze[t.id] ?? -1) > now;
  return { decide: all.filter((t) => !later(t)), snoozed: all.filter(later) };
}

/** 복귀 첫날 확인할 회신 대기 업무('계속 기다리기'한 것 제외). 복귀 첫날이 아니면 빈 배열 */
function backChecks(agenda, checked = []) {
  if (!agenda.leave || agenda.leave.phase !== "return") return [];
  const skip = new Set(checked);
  return (agenda.backWaitingList || []).filter((t) => !skip.has(t.id));
}

/** [살펴보기]에서 이 업무를 '회신 확인' 카드로 보일지 — 복귀 첫날의 회신 대기이면서 마감이 아직 오지 않은 업무 */
export function isBackCheck(agenda, t) {
  return !!(agenda.leave && agenda.leave.phase === "return" && t.status === "waiting"
    && (agenda.backWaitingList || []).some((x) => x.id === t.id) && !(t.dueDate && t.dueDate <= agenda.today));
}

/**
 * 건수 구절. 순서는 오늘 마감 → 기한이 지난 업무 → (복귀 첫날) 회신을 확인할 업무.
 * 회신 대기로 둔 업무도 마감이 왔으면 내 마감이라 세고, 몇 건이 회신 대기인지 밝힌다(v4.14).
 * 복귀 첫날 기한이 지난 업무가 모두 휴가 중 마감이면 '휴가 중 마감이 지난 업무'라 부른다.
 */
function countPhrase(agenda, decide, q) {
  const today = agenda.today, lv = agenda.leave;
  const checks = decide.filter((t) => isBackCheck(agenda, t));
  const due = decide.filter((t) => !checks.includes(t));
  const over = due.filter((t) => t.dueDate < today).length, tod = due.length - over;
  const w = due.filter((t) => t.status === "waiting").length;
  const lvOver = !q && lv && lv.phase === "return" && over && due.filter((t) => t.dueDate < today).every((t) => t.dueDate >= lv.start);
  const sep = q ? " · " : ", ";
  let base = [tod && `오늘 마감 ${tod}건`, over && `${lvOver ? "휴가 중 마감이 지난 업무" : "기한이 지난 업무"} ${over}건`].filter(Boolean).join(sep);
  if (w) base += q ? `${sep}그중 회신 대기 ${w}건` : w < due.length ? `(회신 대기 ${w}건 포함)` : due.length === 1 ? "(회신 대기)" : tod && over ? `(${w}건 모두 회신 대기)` : "(모두 회신 대기)";
  const ck = checks.length && (q ? `회신 확인 ${checks.length}건` : `회신을 확인할 업무 ${checks.length}건`);
  return [base, ck].filter(Boolean).join(sep);
}

/** 휴가 전 한 줄(18.12): 휴가가 언제인지, 근무일이 얼마나 남았는지, 무엇이 몇 건인지 */
function beforeLine(agenda, decide, q) {
  const lv = agenda.leave, today = agenda.today;
  const tomorrow = lv.start === nextWorkdayOf(today) || diffDays(today, lv.start) === 1;
  const when = tomorrow ? `내일 ${mdw(lv.start)}` : mdw(lv.start);
  const inLeave = decide.filter((t) => t.dueDate > today && t.dueDate < lv.returnDay).length;
  const afterBack = decide.filter((t) => t.dueDate >= lv.returnDay).length;
  const tod = decide.filter((t) => t.dueDate === today).length;
  const over = decide.filter((t) => t.dueDate < today).length;
  const parts = [inLeave && `휴가 중 마감 ${inLeave}건`, afterBack && `복귀 직후 마감 ${afterBack}건`, tod && `오늘 마감 ${tod}건`, over && `기한이 지난 업무 ${over}건`].filter(Boolean);
  const last = lv.workLeft === 1;
  if (q) return [`${md(lv.start)}부터 휴가`, last ? "오늘 마지막 근무일" : `근무일 ${lv.workLeft}일 남음`, ...parts].join(" · ");
  const days = last ? "오늘이 휴가 전 마지막 근무일이에요." : `휴가 전 근무일이 ${lv.workLeft}일 남았어요.`;
  return `${when}부터 휴가예요! ${days} ${parts.join(", ")}을 정리하고 가요.`;
}
const nextWorkdayOf = (day) => { const dk = weekdayKey(day); return addDays(day, dk === "fri" ? 3 : 1); };

/** '꼼꼼히'에서 덧붙이는 한 문장(오래된 회신 대기 → 다음 근무일 마감 → 남은 반복 업무). */
function extraLine(agenda) {
  // 오후 반차: 13:00 뒤 마감인 오늘 업무(18.12)
  if (agenda.leaveToday && agenda.leaveToday.kind === "pm") {
    const n = (agenda.dueToday || []).filter((t) => t.dueTime && t.dueTime > "13:00").length;
    if (n) return `오후 반차라 13:00 전에 볼 마감이 ${n}건 있어요.`;
  }
  const told = new Set((agenda.leave && agenda.leave.phase === "return" ? agenda.backWaitingList || [] : []).map((t) => t.id));
  const w = agenda.waitingOld.find((t) => !told.has(t.id));
  if (w) return `회신을 기다린 지 ${diffDays(w.waitingSince, agenda.today)}일 된 업무가 있어요.`;
  if (agenda.dueNext.length) {
    // 공휴일·휴가가 끼어 마감일이 여러 날이면 마지막 날까지로 묶어 말한다(1.21.10)
    const ds = agenda.dueNext.map((t) => t.dueDate).sort(), last = ds[ds.length - 1];
    return ds[0] === last ? `${dayWord(agenda.today, last)} 마감도 ${ds.length}건 있어요.` : `${mdw(last)}까지 마감인 업무도 ${ds.length}건 있어요.`;
  }
  const rec = agenda.recurringDaily.length + agenda.recurringToday.length + (agenda.recurringEnd || []).length + (agenda.recurringCarry || []).length;
  if (rec) return `오늘 확인할 반복 업무는 ${rec}개예요.`;
  return "";
}

/**
 * ② 멈춘 프로젝트 한 줄(앱 1.20.0, docs/PROJECT-CONCEPT.md 4.2). 한 건만 이름으로 말하고 나머지는 건수만.
 * 이름 뒤 조사는 이름 끝 글자에 따라 틀리기 쉬워 "프로젝트는/가/의"로 받는다.
 */
export function projectLine(list, q = false) {
  const s = list[0], name = s.task.title, more = list.length - 1;
  const weeks = Math.floor(s.days / 7);
  if (q) {
    const what = s.reason === "target" ? `목표일 ${md(s.task.targetDate)} 지남` : s.reason === "hold" ? `보류 ${weeks}주째` : `${weeks}주째 기록 없음`;
    return [`'${name}' ${what}`, more && `그 밖에 프로젝트 ${more}건`].filter(Boolean).join(" · ");
  }
  const lead = s.reason === "target" ? `'${name}' 프로젝트의 목표일 ${iga(md(s.task.targetDate))} 지났어요.`
    : s.reason === "hold" ? `보류해 둔 '${name}' 프로젝트가 ${weeks}주째예요.`
      : `'${name}' 프로젝트는 ${weeks}주째 기록이 없어요.`;
  return `${lead} ${more ? `살펴볼 프로젝트가 ${more}건 더 있어요.` : s.reason === "hold" ? "다시 볼까요?" : "한번 볼까요?"}`;
}

/** 멈춘 프로젝트를 말할 때: 오후·퇴근 전, 금요일은 하루 종일(주간 정리하는 날). 아침에는 오늘 마감이 먼저다 */
export const projectTime = (slot, dk) => dk === "fri" || ["afternoon", "wrap"].includes(slot);

/**
 * → null(말투 끔) 또는 { kind, text, extra, action, decide, snoozed }
 *   kind: leave | weekend | dayoff | before | return | project | snoozed | done | none | count(조용히) | pre | morning | noon | afternoon | wrap | after
 *   decide: [살펴보기]에서 볼 것 — 마감 업무, 말할 때라면 그 뒤에 짚을 프로젝트(type "project")
 *   action: [살펴보기]를 보일지
 * opts: { now(분), prefs(managerPrefs 결과), dayOff, snooze, checked(복귀 첫날 '계속 기다리기'한 업무 id) }
 */
export function managerSays(agenda, { now, prefs: basePrefs, dayOff = false, snooze = {}, checked = [] }) {
  if (!basePrefs || basePrefs.tone === "off") return null;
  const q = basePrefs.tone === "quiet";
  const prefs = halfDayPrefs(basePrefs, agenda.leaveToday); // 반차면 시간대를 반나절로(18.12)
  const lv = agenda.leave;
  const { decide, snoozed } = decideList(agenda, now, snooze, checked);
  const out = (kind, text, action = false, list = decide) => ({
    kind, text, action, decide: list, snoozed,
    // 휴가 전에는 덧붙임을 쓰지 않는다('내일 마감'이 이미 휴가 중 마감으로 들어 있어 겹친다)
    extra: prefs.tone === "thorough" && !["weekend", "dayoff", "leave", "before"].includes(kind) ? extraLine(agenda) : "",
  });
  const n = decide.length;
  // 휴가 중: 재촉도 [살펴보기]도 없다(18.12)
  if (lv && lv.phase === "during") {
    return { kind: "leave", text: q ? `휴가 중 · ${md(lv.returnDay)} 복귀` : `휴가 중이에요. ${mdw(lv.returnDay)}에 봬요.`, action: false, decide: [], snoozed: [], extra: "" };
  }
  if (agenda.weekend) return out("weekend", q ? "주말" : "즐거운 주말 보내요!");
  if (dayOff) return out("dayoff", q ? "쉬는 날" : "오늘은 쉬는 날이에요. 푹 쉬어요!");
  // 휴가 전: 휴가 시작일과 정할 업무 수(18.12)
  if (lv && lv.phase === "before" && n > 0) {
    return out("before", beforeLine(agenda, decide, q), true);
  }
  // ② 멈춘 프로젝트(1.20.0): 휴가 전에는 말하지 않는다. [살펴보기]에서는 마감 업무 뒤에 본다
  const slot = slotOf(now, prefs);
  const proj = lv && lv.phase === "before" ? [] : projectTime(slot, agenda.dk) ? agenda.stale || [] : [];
  const all = proj.length ? [...decide, ...proj.map((x) => x.task)] : decide;
  if (n === 0 && proj.length) return out("project", projectLine(proj, q), true, all);
  if (n === 0 && snoozed.length) {
    const at = hm(Math.min(...snoozed.map((t) => snooze[t.id])));
    return out("snoozed", q ? `${at}에 다시 확인` : `${at}에 다시 볼게요.`);
  }
  const back = !!(lv && lv.phase === "return");
  // 복귀 인사 "다녀오셨어요!"는 하루 앞쪽(점심 무렵까지)에만. 오후·퇴근 무렵·퇴근 뒤엔 평소 문구(1.16.1, 사용자 지적)
  const hello = back && !q && ["pre", "morning", "noon"].includes(slot) ? "다녀오셨어요! " : "";
  if (n === 0 && agenda.resolvedToday) {
    return out("done", q ? "오늘 마감 모두 정리"
      : hello + (now >= prefs.end - 60 ? "오늘 챙길 마감은 모두 정리됐어요. 고생 많았어요!"
        : "오늘 챙길 마감은 모두 정리됐어요. 한결 가볍네요!"));
  }
  if (n === 0 && lv && lv.phase === "before") {
    return out("before", q ? `${md(lv.start)}부터 휴가 · 정할 업무 없음` : `${md(lv.start)}부터 휴가예요. 휴가 전에 정할 업무는 없어요.`);
  }
  if (n === 0) {
    const w = agenda.weekLeft;
    return out("none", q ? `${back ? "복귀 첫날 · " : ""}챙길 마감 없음${w ? ` · 이번 주 남은 마감 ${w}건` : ""}`
      : hello + (w ? `오늘 챙길 마감은 없어요. 이번 주 남은 마감은 ${w}건이에요.` : "지금 챙길 마감은 없어요."));
  }
  // 문구 원칙(1.16.1): 말하는 건수는 [살펴보기]에서 볼 업무 전부와 맞춘다(오늘 마감 → 기한이 지난 업무 → 회신 확인).
  // 가장 급한 것 하나(곧 다가오는 마감 시간)가 있으면 인사·시간대 말보다 앞세운다.
  const soon = decide.filter((t) => t.dueDate === agenda.today && pressing(t, now) && timeMin(t.dueTime) > now)
    .map((t) => t.dueTime).sort()[0];
  const kind = back ? "return" : q ? "count" : slot;
  // 멈춘 프로젝트는 건수 맨 뒤에(1.20.0)
  const c = countPhrase(agenda, decide, q) + (proj.length ? `${q ? " · " : ", "}살펴볼 프로젝트 ${proj.length}건` : "");
  if (q) return out(kind, [back && "복귀 첫날", c, soon && `${soon} 마감 임박`].filter(Boolean).join(" · "), true, all);
  const early = ["pre", "morning", "noon"].includes(slot);
  if (soon) return out(kind, `곧 ${soon} 마감이에요. ${c}이 ${early ? "있어요" : "남아 있어요"}.`, true, all);
  if (hello) return out(kind, `${hello}${c}이 있어요.`, true, all);
  const half = agenda.leaveToday && agenda.leaveToday.kind; // 반차면 시간대를 반나절로 본다(18.12)
  // 대사안(docs/MANAGER-VOICE-AND-TONE.md) 기준. 점심·퇴근 후는 시각을 단정하지 않는다
  // (11시·식후에 "점심시간"은 어색하고, 퇴근을 15시로 둔 사람에게 "늦은 시간"은 틀린 말).
  const text = {
    pre: half === "am" ? `오전 반차예요. ${c}이 있어요.` : `근무 시작 전이에요. ${c}이 있어요.`,
    morning: `좋은 아침이에요! ${c}이 있어요.`,
    noon: `아직 ${c}이 남아 있어요.`,
    afternoon: `${c}이 남았어요. 한번 살펴볼까요?`,
    wrap: `슬슬 퇴근 준비할 시간이네요. ${c}이 남았어요.`,
    after: half === "pm" ? `오후 반차예요. ${c}이 남아 있어요.` : `근무 시간이 지났네요. ${c}이 남아 있어요.`,
  }[slot];
  return out(kind, text, true, all);
}

/** 화면을 다시 그려야 하는지 비교할 짧은 열쇠. 문구가 같으면 같은 열쇠(다시 읽어 주지 않는다). */
export function managerKey(said) {
  if (!said) return "off";
  return `${said.kind}|${said.decide.length}|${said.snoozed.length}|${said.text}|${said.extra}`;
}

// ── 살펴보기 패널의 말 (18.6, 1.16.0에 '정리하기'에서 이름을 바꿈). 동작을 실제로 한 뒤에만 쓴다. 조용히는 사실만 ──
/** "12/16"처럼 숫자로 끝나는 말 뒤 조사: 끝 숫자를 읽은 소리에 받침이 있는지로 고른다(육·삼·십 → 으로·이에요, 일·칠·팔 → 로·이에요) */
const LAST = { 0: "c", 1: "l", 2: "v", 3: "c", 4: "v", 5: "v", 6: "c", 7: "l", 8: "l", 9: "v" };
const ro = (w) => w + (LAST[String(w).slice(-1)] === "c" ? "으로" : "로");
const iga = (w) => w + (LAST[String(w).slice(-1)] === "v" ? "가" : "이");
const ieyo = (w) => w + (LAST[String(w).slice(-1)] === "v" ? "예요" : "이에요");

const DONE_LINES = ["와, 하나 끝났다!", "휴, 하나 줄었어요.", "하나 마무리했네요."];

/**
 * kind: start | done | move | same | wait | later | noLater | skip | undo | got | keepWait | hold | resume | target | review
 * arg: done → 이번 정리에서 몇 번째 완료인지(0부터, 같은 반응이 연달아 나오지 않게 돌아가며),
 *      move·same → "12/16", later → "15:30"
 */
export function tidyLine(kind, { quiet = false, arg = "" } = {}) {
  const L = {
    start: ["하나씩 살펴볼까요?", ""],
    startLeave: [`휴가 가기 전에 ${arg}건, 하나씩 정리해요.`, ""],
    done: [DONE_LINES[(+arg || 0) % DONE_LINES.length], "완료 처리함"],
    move: [`${ro(arg)} 옮겨 뒀어요.`, `마감일 ${arg}`],
    same: [`마감일이 이미 ${ieyo(arg)}. 다른 날을 골라 볼까요?`, `마감일이 이미 ${arg}`],
    keep: ["마감일 그대로 둘게요. 이 업무는 다시 묻지 않을게요.", "그대로 둠"],
    wait: ["회신 대기로 뒀어요. 마감일은 그대로라 계속 챙길게요.", "회신 대기 · 마감일 그대로"],
    later: [`${arg}에 다시 볼게요. 마감일은 그대로예요.`, `${arg}에 다시 확인 · 마감일 그대로`],
    noLater: ["오늘은 더 미룰 시간이 없어요. 필요하면 날짜를 옮겨 보세요.", "오늘은 미룰 시간 없음"],
    skip: ["다음 업무를 볼게요.", "건너뜀"],
    undo: ["완료를 되돌렸어요. 다시 볼게요.", "완료 취소함"],
    // 복귀 첫날 회신 확인(1.16.0)
    got: ["회신이 왔군요. 진행중으로 바꿔 뒀어요.", "진행중으로 바꿈"],
    keepWait: ["계속 기다릴게요. 오늘은 다시 묻지 않을게요.", "계속 기다림"],
    // ② 멈춘 프로젝트(1.20.0)
    hold: ["보류로 뒀어요.", "보류로 바꿈"],
    resume: ["다시 진행으로 바꿨어요.", "진행중으로 바꿈"],
    target: [`목표일을 ${ro(arg)} 바꿨어요.`, `목표일 ${arg}`],
    review: [`${arg}에 다시 볼게요.`, `다음 점검 ${arg}`],
  }[kind];
  return L ? L[quiet ? 1 : 0] : "";
}

/**
 * 살펴보기 마지막 화면. 미루거나 건너뛴 업무가 남아 있으면 '모두 정리'라 하지 않는다.
 * snoozedAt: 미룬 업무들의 다시 볼 시각(분), skipped: 건너뛰어 아직 남은 건수,
 * acted: 이번 정리에서 완료·날짜 옮기기·회신 대기로 처리한 건수(회신 확인 포함), checked: 그중 복귀 첫날 회신 확인(회신 받음·계속 기다리기)
 * skippedWait: skipped 중 회신 확인 카드(주간 업무에 있고 '오늘' 목록에는 없다)
 * pending: 이번에 정했지만 아직 끝나지 않고 마감이 온 업무(오늘로 당김·회신 대기) — '모두 정리'라 하지 않는다
 */
export function tidyEnd({ snoozedAt = [], skipped = 0, skippedWait = 0, skippedProj = 0, acted = 0, checked = 0, projActed = 0, pending = 0, quiet = false }) {
  const s = snoozedAt.length;
  if (!s && !skipped && pending) {
    return { title: quiet ? "이번 정리 끝" : "이번에 볼 업무는 다 봤어요.",
      notes: [quiet ? `마감이 온 업무 ${pending}건 남음` : `마감이 온 업무 ${pending}건은 '오늘' 목록에 남아 있어요.`] };
  }
  if (!s && !skipped) {
    if (!acted) return { title: quiet ? "챙길 마감 없음" : "지금 챙길 마감은 없어요.", notes: [] };
    // 회신 대기를 확인만 한 경우가 섞이면 '마감 모두 정리'라 하지 않는다(1.16.0)
    if (checked) return { title: quiet ? "이번 확인 끝" : "이번에 볼 업무는 다 봤어요.", notes: quiet ? [] : ["고생 많았어요!"] };
    // 프로젝트만 살펴봤으면 '마감 정리'라 하지 않는다(1.20.0)
    if (projActed >= acted) return { title: quiet ? "프로젝트 확인 끝" : "살펴볼 프로젝트는 다 봤어요.", notes: quiet ? [] : ["고생 많았어요!"], clear: true };
    // clear: 이번에 정한 업무로 남은 것 없이 끝남 — 끝 화면에 그림을 둔다(빈 자리 그림)
    return { title: quiet ? "오늘 마감 모두 정리" : "오늘 챙길 마감은 모두 정리됐어요.", notes: quiet ? [] : ["고생 많았어요!"], clear: true };
  }
  const notes = [];
  if (s) {
    const at = hm(Math.min(...snoozedAt));
    notes.push(new Set(snoozedAt).size > 1 ? `가장 빠른 확인 ${at} · 미룬 업무 ${s}건`
      : quiet ? `${at}에 ${s}건 다시 확인` : `${at}에 ${s}건 다시 볼게요.`);
  }
  const sk = skipped - skippedWait - skippedProj; // 회신 확인 카드는 '오늘' 목록이 아니라 주간 업무에, 프로젝트는 프로젝트 섹션에 있다
  if (sk) notes.push(quiet ? `건너뛴 ${sk}건은 '오늘' 목록에 남음` : `건너뛴 업무 ${sk}건은 '오늘' 목록에 남아 있어요.`);
  if (skippedWait) notes.push(quiet ? `건너뛴 회신 대기 ${skippedWait}건은 주간 업무에 있음` : `건너뛴 회신 대기 ${skippedWait}건은 주간 업무에 있어요.`);
  if (skippedProj) notes.push(quiet ? `건너뛴 프로젝트 ${skippedProj}건` : `건너뛴 프로젝트 ${skippedProj}건은 프로젝트 섹션에 있어요.`);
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
