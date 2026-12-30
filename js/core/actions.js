// 기록을 바꾸는 동작을 한곳에 모은 순수 함수 (2026-12-16)
// 화면 코드(main.js·ui/*)와 나중의 MCP 서버(docs/MCP-CONCEPT.md)가 같은 함수를 거쳐야
// 마감 연기 이력, 완료 주차·완료일, 회신 대기 시작일, updatedAt(동기화 병합 기준)이 어디서 바꾸든 똑같이 남는다.
// 화면 다시 그리기·알림·되돌리기 띠는 여기서 하지 않는다(부르는 쪽 몫).
//
// ctx: { now: ISO 시각, weekId: 보고 있던 주차, today: "YYYY-MM-DD" } — 필요한 것만 넘긴다.

import { applyStatus, recordDueChange, entryKey } from "./rules.js?v=94";
import { parseQuickAdd } from "./due.js?v=94";
import { readLeaves } from "./leave.js?v=94";
import { parseLooseDate } from "./dates.js?v=94";
import { MODULES, normalizeNoteKinds } from "./modules.js?v=94";

const iso = (ctx) => (ctx && ctx.now) || new Date().toISOString();
const newId = (ctx) => (ctx && ctx.id) || crypto.randomUUID();
const stamp = (o, ctx) => { o.updatedAt = iso(ctx); return o; };

// ── 업무 ──

/**
 * 업무 추가. v: { title, targetDate | cycle·monthlyWeek·weekday·startDate | department·dueDate·dueTime }
 * 주간 업무 내용에 `[부서] 내용 ~9/25 15시`를 쓰면 부서는 칸보다 우선하고, 마감은 날짜 칸이 비었을 때만 읽는다(7.2). extra는 마지막에 덮어쓴다(예: sourceNoteId).
 */
export function createTask(data, type, v, extra = {}, ctx = {}) {
  const now = iso(ctx);
  const t = { id: newId(ctx), type, title: v.title, memo: "", createdWeek: ctx.weekId, createdAt: now, updatedAt: now, deleted: false };
  if (type === "project") Object.assign(t, { status: "active", targetDate: v.targetDate || null, doneWeek: null, doneDate: null });
  if (type === "recurring") Object.assign(t, { status: "active", cycle: v.cycle, monthlyWeek: v.cycle === "monthly" ? (v.monthlyWeek || "1") : null,
    weekday: v.cycle === "daily" ? null : (v.weekday || null), startDate: v.startDate || ctx.today, stoppedWeek: null, stoppedDate: null });
  if (type === "adhoc") {
    let dept = (v.department || "").trim(), due = v.dueDate || null, time = v.dueTime || null;
    const q = parseQuickAdd(t.title, (x) => parseLooseDate(x, ctx.today), { readDue: !due }); // 직접 고른 날짜가 먼저
    if (q && (q.dept || q.due)) { t.title = q.title; dept = q.dept || dept; due = q.due || due; time = q.time || time; }
    if (!due) time = null;
    if (dept) rememberDept(data.settings, dept, ctx);
    Object.assign(t, { status: "todo", department: dept, dueDate: due, dueTime: time, dueHistory: due ? recordDueChange([], null, due, now, null, time) : [],
      waitingFor: "", waitingSince: null, sourceNoteId: null, doneWeek: null, doneDate: null });
  }
  if (type !== "project" && v.projectId) t.projectId = v.projectId; // 딸린 프로젝트(PROJECT-CONCEPT ①)
  Object.assign(t, extra);
  if (!t.projectId) delete t.projectId;
  data.tasks.push(t);
  return t;
}

/** 상태 바꾸기. 완료·중단 주차/날짜, 회신 대기 시작일은 applyStatus 규칙 그대로(5.3·4.3) */
export function setStatus(task, status, ctx = {}) {
  applyStatus(task, status, { weekId: ctx.weekId, today: ctx.today });
  return stamp(task, ctx);
}

/** 완료가 아닌 원래 상태(완료 취소·중단 취소 때) */
export const openStatus = (task) => (task.type === "adhoc" ? "todo" : "active");

/** 완료 처리 ↔ 완료 취소 */
export function toggleDone(task, ctx = {}) {
  return setStatus(task, task.status === "done" ? openStatus(task) : "done", ctx);
}

/** 회신 대기로. 대기 대상을 적으면 함께 남긴다(비우면 기존 값 유지) */
export function setWaiting(task, waitingFor = "", ctx = {}) {
  applyStatus(task, "waiting", { weekId: ctx.weekId, today: ctx.today });
  const w = (waitingFor || "").trim();
  if (w) task.waitingFor = w;
  return stamp(task, ctx);
}

/**
 * 마감일·마감 시간 바꾸기 + 변경 이력(4.3). time을 넘기지 않으면(undefined) 지금 시간을 그대로 둔다(날짜만 옮기기).
 * 마감일을 지우면 시간도 지운다. 바뀐 것이 있으면 true.
 */
export function setDue(task, date, time, ctx = {}) {
  const now = iso(ctx);
  const ot = task.dueTime || null;
  const nd = date || null;
  const t = nd ? (time === undefined ? ot : time || null) : null;
  if (nd === (task.dueDate || null) && t === ot) return false;
  task.dueHistory = recordDueChange(task.dueHistory, task.dueDate, nd, now, ot, t);
  task.dueDate = nd;
  task.dueTime = t;
  task.updatedAt = now;
  return true;
}

/** 프로젝트 목표일 */
export function setTarget(task, date, ctx = {}) {
  if ((date || null) === (task.targetDate || null)) return false;
  task.targetDate = date || null;
  stamp(task, ctx);
  return true;
}

/** 업무 메모(업무 마스터에 하나, 4장). 고친 주차를 같이 남긴다 */
export function setMemo(task, memo, ctx = {}) {
  if (memo === (task.memo || "")) return false;
  task.memo = memo;
  task.memoWeek = ctx.weekId;
  stamp(task, ctx);
  return true;
}

/**
 * 편집 창의 마스터 필드 고치기. patch에 있는 것만 바꾼다.
 * 상태는 setStatus, 마감은 setDue를 거친다(이력 규칙). title이 비면 이름은 그대로 둔다.
 * 주간 업무 내용을 고쳤고 마감일이 비어 있으면 내용의 "~9/25 15시"를 추가할 때와 같이 마감으로 읽는다(7.2).
 */
export function updateTask(data, task, patch, ctx = {}) {
  if (task.type === "adhoc" && patch.title && patch.title.trim() !== task.title && !("dueDate" in patch ? patch.dueDate : task.dueDate)) {
    const q = parseQuickAdd(patch.title, (x) => parseLooseDate(x, ctx.today), { readDept: false });
    if (q && q.due) patch = { ...patch, title: q.title, dueDate: q.due, dueTime: q.time || patch.dueTime || null };
  }
  if (patch.title !== undefined && patch.title.trim()) task.title = patch.title.trim();
  if (task.type === "project" && "targetDate" in patch) task.targetDate = patch.targetDate || null;
  if (task.type === "recurring") {
    if (patch.cycle) task.cycle = patch.cycle;
    if ("monthlyWeek" in patch || patch.cycle) task.monthlyWeek = task.cycle === "monthly" ? (patch.monthlyWeek || task.monthlyWeek || "1") : null;
    if ("weekday" in patch || patch.cycle) task.weekday = task.cycle === "daily" ? null : (patch.weekday ?? task.weekday ?? null) || null;
    if (patch.startDate) task.startDate = patch.startDate;
  }
  if (task.type === "adhoc") {
    if (patch.department !== undefined) { task.department = patch.department.trim(); rememberDept(data.settings, task.department, ctx); }
    if ("dueDate" in patch) setDue(task, patch.dueDate, patch.dueTime, ctx);
    if (patch.waitingFor !== undefined) task.waitingFor = patch.waitingFor.trim();
  }
  if ("projectId" in patch) setProject(data, task, patch.projectId, ctx);
  if (patch.status && patch.status !== task.status) applyStatus(task, patch.status, { weekId: ctx.weekId, today: ctx.today });
  return stamp(task, ctx);
}

/** 삭제(묘비, 8.6). 주차별 기록은 남겨 두고 업무가 보이지 않을 뿐이라 되살릴 수 있다 */
export function deleteTask(task, ctx = {}) { task.deleted = true; return stamp(task, ctx); }
export function restoreTask(task, ctx = {}) { task.deleted = false; return stamp(task, ctx); }

/** 되돌리기: 바뀌기 전 값으로(시각만 새로 — 다른 기기에도 되돌린 값이 이긴다) */
export function revertTask(task, before, ctx = {}) {
  for (const k of Object.keys(task)) if (!(k in before)) delete task[k];
  Object.assign(task, before);
  return stamp(task, ctx);
}

/**
 * 딸린 프로젝트 정하기·풀기(주간 업무·반복 업무, docs/PROJECT-CONCEPT.md ①). 바뀐 것이 있으면 true.
 * 프로젝트 자신이나 다른 종류의 id는 받지 않는다.
 */
export function setProject(data, task, projectId, ctx = {}) {
  if (!task || task.type === "project") return false;
  const pid = projectId || null;
  if (pid) {
    const p = data.tasks.find((t) => t.id === pid);
    if (!p || p.type !== "project" || p.deleted) return false;
  }
  if (pid === (task.projectId || null)) return false;
  if (pid) task.projectId = pid; else delete task.projectId;
  stamp(task, ctx);
  return true;
}

/**
 * 프로젝트 다음 점검일(② 멈춘 프로젝트, 앱 1.20.0). 그날까지 업무 매니저가 이 프로젝트를 짚지 않는다. 빈 값이면 지운다.
 * 점검일만 정한 것은 '손댄 것'이 아니므로 그 전에 손댄 시각을 touchedAt에 남긴다(core/projects.js ownTouch).
 */
export function setReviewAfter(task, date, ctx = {}) {
  if (!task || task.type !== "project") return false;
  const own = task.reviewedAt && task.reviewedAt === task.updatedAt ? task.touchedAt || task.createdAt : task.updatedAt || task.createdAt;
  if (date) task.reviewAfter = date; else delete task.reviewAfter;
  if (own) task.touchedAt = own;
  stamp(task, ctx);
  task.reviewedAt = task.updatedAt;
  return true;
}

/** 표시 순서(작을수록 위) */
export function setOrder(task, order, ctx = {}) { task.order = order; return stamp(task, ctx); }
/** 보이는 순서대로 다시 매기기 */
export function renumber(list, base, ctx = {}) {
  list.forEach((t, i) => setOrder(t, base + i * 1000, ctx));
}

// ── 주차별 기록(entry) ──

/** 그 주차 기록을 꺼내거나 새로 만든다(묘비였으면 새로 시작) */
export function ensureEntry(data, taskId, weekId) {
  const key = entryKey(taskId, weekId);
  const cur = data.entries[key];
  if (!cur || cur.deleted) data.entries[key] = { taskId, weekId };
  return data.entries[key];
}

/** 주차 기록 칸 고치기: progress·nextPlan·health·comment·endDate */
export function setEntry(data, taskId, weekId, patch, ctx = {}) {
  const e = ensureEntry(data, taskId, weekId);
  Object.assign(e, patch);
  return stamp(e, ctx);
}

/** 반복 업무 수행 체크: 매일은 그 요일 체크 ↔ 해제, 그 외는 수행 요일을 그 요일로(같은 요일이면 해제, 4.2) */
export function toggleCheck(data, task, weekId, dayKey, ctx = {}) {
  const e = ensureEntry(data, task.id, weekId);
  if (task.cycle === "daily") {
    e.checks = { mon: false, tue: false, wed: false, thu: false, fri: false, ...(e.checks || {}) };
    e.checks[dayKey] = !e.checks[dayKey];
  } else { e.doneDay = e.doneDay === dayKey ? null : dayKey; delete e.doneDate; }
  return stamp(e, ctx);
}

/**
 * 지난 주차에서 미뤄 온 반복 업무를 오늘 수행으로(1.21.9). 미룬 그 주차 기록에 남겨 이번 주 몫과 섞이지 않게 한다.
 * doneDay는 그 주의 요일만 담을 수 있어 마지막 근무일(금)로 두고, 실제로 한 날짜는 doneDate에 적는다.
 */
export function completeCarried(data, taskId, weekId, ctx = {}) {
  return setEntry(data, taskId, weekId, { doneDay: "fri", doneDate: ctx.today }, ctx);
}
/** 위 수행을 되돌린다. */
export function undoCarried(data, taskId, weekId, ctx = {}) {
  const e = setEntry(data, taskId, weekId, { doneDay: null }, ctx);
  delete e.doneDate;
  return e;
}

// ── 메모 ──

export function createNote(data, fields, ctx = {}) {
  const now = iso(ctx);
  const n = { id: newId(ctx), weekId: ctx.weekId, date: fields.date, kind: fields.kind || "meeting", title: (fields.title || "").trim(), body: fields.body || "",
    relatedTaskIds: [], createdAt: now, updatedAt: now, deleted: false };
  data.notes[n.id] = n;
  return n;
}

export function updateNote(note, patch, ctx = {}) {
  Object.assign(note, patch);
  return stamp(note, ctx);
}

/** 메모 ↔ 업무 연결·해제(저장 위치는 메모의 relatedTaskIds 하나, 4.5) */
export function toggleNoteLink(note, taskId, ctx = {}) {
  const ids = note.relatedTaskIds = note.relatedTaskIds || [];
  const i = ids.indexOf(taskId);
  if (i >= 0) ids.splice(i, 1); else ids.push(taskId);
  return stamp(note, ctx);
}

export function deleteNote(note, ctx = {}) { note.deleted = true; return stamp(note, ctx); }

// ── 설정 (settings는 통째로 병합되므로 고칠 때마다 updatedAt) ──

export function touchSettings(settings, ctx = {}) { return stamp(settings, ctx); }

/** 요청부서 자동완성 목록에 없으면 더한다 */
export function rememberDept(settings, dept, ctx = {}) {
  if (!dept || settings.departments.includes(dept)) return false;
  settings.departments.push(dept);
  stamp(settings, ctx);
  return true;
}

/** 설정 값 하나 바꾸기(color·reportEmoji·adhocOrder 등) */
export function setSetting(settings, key, value, ctx = {}) {
  settings[key] = value;
  return stamp(settings, ctx);
}

/** 쓰는 기능 켜고 끄기(1.18.0). 주간 업무는 끌 수 없다. 끄면 숨길 뿐 기록은 그대로 둔다 */
export function setModule(settings, m, on, ctx = {}) {
  if (!MODULES.includes(m)) return false;
  const mods = { ...(settings.modules || {}) };
  if (on) delete mods[m]; else mods[m] = false;
  if (Object.keys(mods).length) settings.modules = mods; else delete settings.modules;
  return stamp(settings, ctx);
}

/** 메모 종류 이름·숨김(1.18.0). 저장 값 meeting·training·etc는 그대로, 화면 이름만 */
export function setNoteKinds(settings, nk, ctx = {}) {
  const v = normalizeNoteKinds(nk);
  if (v) settings.noteKinds = v; else delete settings.noteKinds;
  return stamp(settings, ctx);
}

/** 업무 매니저 말투·근무 시간. base: 지금 적용 중인 값(기본값 포함) */
export function setManager(settings, patch, base = {}, ctx = {}) {
  settings.manager = { ...base, ...(settings.manager || {}), ...patch };
  return stamp(settings, ctx);
}

/** 휴가 일정 통째로 바꾸기(바로잡고 시작일 순으로, 18.12) */
export function setLeaves(settings, list, ctx = {}) {
  settings.leaves = readLeaves({ leaves: list });
  return stamp(settings, ctx);
}

const leaveKey = (l) => l.id || `${l.start}_${l.kind || "full"}`;
const rawLeaves = (settings) => (Array.isArray(settings.leaves) ? settings.leaves.slice() : []);

/** 휴가 하나 더하기·고치기(id가 같으면 고침, 휴가 전 정리의 keep은 남김) */
export function saveLeave(settings, leave, ctx = {}) {
  const list = rawLeaves(settings);
  const i = list.findIndex((x) => leaveKey(x) === leave.id);
  const item = { id: leave.id || newId(ctx), start: leave.start, end: leave.end || leave.start, kind: leave.kind || "full", memo: leave.memo || "" };
  if (i >= 0) { if (list[i].keep) item.keep = list[i].keep; list[i] = item; } else list.push(item);
  return setLeaves(settings, list, ctx);
}

export function deleteLeave(settings, leaveId, ctx = {}) {
  return setLeaves(settings, rawLeaves(settings).filter((x) => leaveKey(x) !== leaveId), ctx);
}

/** 휴가 전 정리의 [그대로 두기]: 이 휴가 동안 그 업무를 다시 묻지 않는다(1.14.3) */
export function keepThroughLeave(settings, leaveId, taskId, ctx = {}) {
  return setLeaves(settings, rawLeaves(settings).map((x) => (leaveKey(x) === leaveId ? { ...x, keep: [...new Set([...(x.keep || []), taskId])] } : x)), ctx);
}
