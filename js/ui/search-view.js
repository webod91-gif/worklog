// 업무 이력 검색 화면 (CLAUDE.md 6장)
// 조건을 바꾸면 결과만 다시 그린다(키워드는 300ms 디바운스). 일치 문구는 형광펜으로 강조한다.
import { app } from "./app.js?v=79";
import { el, icon } from "./dom.js?v=79";
import { illust } from "./illust.js?v=79";
import { search } from "../core/search.js?v=79";
import { md } from "../core/dates.js?v=79";
import { dueSortKey, dueText, timeMin } from "../core/due.js?v=79";
import { quickRange, sortResults, highlightParts, closedDate, isClosed } from "../core/lists.js?v=79";
import { dayLabel, autoNoteTitle } from "../core/notes.js?v=79";
import { isOn, noteKindTag, noteSectionName } from "../core/modules.js?v=79";

const KINDS = [["project", "프로젝트"], ["recurring", "반복 업무"], ["adhoc", "주간 업무"], ["note", "회의·연수 메모"]];
const STATUSES = [["all", "전체"], ["active", "미완료"], ["waiting", "회신 대기"], ["closed", "완료·중단"]];
const BASES = [["created", "등록일"], ["done", "완료일"], ["due", "마감일·목표일"], ["endDate", "반복 업무 종료 예정일"], ["recordWeek", "기록 주차"], ["noteDate", "메모 날짜"]];
const PERIODS = [["month", "이번 달"], ["3m", "최근 3개월"], ["year", "올해"], ["all", "전체"]];
const SORTS = [["created", "최근 등록순"], ["done", "완료일순"], ["due", "마감일순"]];
const STATUS_KO = { active: "진행중", hold: "보류", done: "완료", stopped: "중단", todo: "미착수", doing: "진행중", waiting: "회신 대기" };

function q() {
  const s = app.state;
  if (!s.search) s.search = { keyword: "", kinds: KINDS.map((k) => k[0]), status: "all", basis: "created", period: "all", from: "", to: "", delayedOnly: false, deferredOnly: false, sort: "created" };
  if (app.searchKeyword != null) { s.search.keyword = app.searchKeyword; app.searchKeyword = null; }
  return s.search;
}

export function renderSearch() {
  const s = q();
  const results = el("div", { class: "sresults", attrs: { "aria-live": "polite" } });
  const update = () => drawResults(results);

  const kw = el("input", { class: "skw", attrs: { type: "search", placeholder: "키워드 (띄어 쓰면 모두 포함된 결과)", "aria-label": "검색어", enterkeyhint: "search", autocomplete: "off" } });
  kw.value = s.keyword;
  let t = null;
  kw.addEventListener("input", () => { clearTimeout(t); t = setTimeout(() => { s.keyword = kw.value; update(); }, 300); });
  kw.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { clearTimeout(t); s.keyword = kw.value; update(); } });

  const kinds = el("div", { class: "chips", attrs: { role: "group", "aria-label": "구분" } });
  // 끈 구분은 고르지 않는다(1.18.0). 고른 것이 모두 꺼졌으면 켠 구분 전부로
  const on = (m) => isOn(app.state.data, m);
  const kindsOn = KINDS.filter(([v]) => on(v)).map(([v, l]) => [v, v === "note" ? noteSectionName(app.state.data) : l]);
  if (!s.kinds.some((v) => on(v))) s.kinds = kindsOn.map((k) => k[0]);
  if (kindsOn.length < 2) kinds.hidden = true;
  kindsOn.forEach(([v, l]) => {
    const on = s.kinds.includes(v);
    kinds.append(el("button", { class: "fchip" + (on ? " on" : ""), text: l, attrs: { type: "button", "aria-pressed": String(on) },
      on: { click: (e) => {
        const i = s.kinds.indexOf(v);
        if (i >= 0) { if (s.kinds.filter(on).length === 1) return; s.kinds.splice(i, 1); } else s.kinds.push(v);
        e.currentTarget.classList.toggle("on", s.kinds.includes(v));
        e.currentTarget.setAttribute("aria-pressed", String(s.kinds.includes(v)));
        update();
      } } }));
  });

  const status = segs(STATUSES, s.status, (v) => { s.status = v; update(); }, "상태");

  const basis = el("select", { class: "ssel", attrs: { "aria-label": "날짜 기준" } });
  const basisOff = { endDate: "recurring", noteDate: "note" };
  if (basisOff[s.basis] && !on(basisOff[s.basis])) s.basis = "created";
  BASES.filter(([v]) => !basisOff[v] || on(basisOff[v])).forEach(([v, l]) => { const o = el("option", { attrs: { value: v }, text: l }); if (v === s.basis) o.selected = true; basis.append(o); });
  basis.addEventListener("change", () => { s.basis = basis.value; update(); });

  const fromF = app.dateField("from", s.from, { label: "시작일 고르기" }), toF = app.dateField("to", s.to, { label: "종료일 고르기" });
  const from = fromF.input, to = toF.input;
  from.classList.add("sdate"); to.classList.add("sdate");
  from.setAttribute("aria-label", "시작일"); to.setAttribute("aria-label", "종료일");
  let periodSegs;
  const setPeriod = (v) => {
    s.period = v;
    const r = quickRange(v, app.state.today);
    s.from = r.from || ""; s.to = r.to || "";
    from.value = s.from; to.value = s.to;
    paintSegs(periodSegs, v);
    update();
  };
  periodSegs = segs(PERIODS, s.period, setPeriod, "기간");
  const onDate = () => {
    const f = app.normDate(from.value), tt = app.normDate(to.value);
    if ((from.value && !f) || (to.value && !tt)) return;
    s.from = f || ""; s.to = tt || ""; s.period = "custom";
    paintSegs(periodSegs, null);
    update();
  };
  from.addEventListener("change", onDate); to.addEventListener("change", onDate);
  from.addEventListener("input", () => { if (app.normDate(from.value)) onDate(); });
  to.addEventListener("input", () => { if (app.normDate(to.value)) onDate(); });

  const chk = (label, key) => {
    const c = el("input", { attrs: { type: "checkbox" } });
    c.checked = !!s[key];
    c.addEventListener("change", () => { s[key] = c.checked; update(); });
    return el("label", { class: "chk" }, c, label);
  };

  const sort = el("select", { class: "ssel", attrs: { "aria-label": "정렬" } });
  SORTS.forEach(([v, l]) => { const o = el("option", { attrs: { value: v }, text: l }); if (v === s.sort) o.selected = true; sort.append(o); });
  sort.addEventListener("change", () => { s.sort = sort.value; update(); });

  const reset = el("button", { class: "link", text: "조건 초기화", attrs: { type: "button" }, on: { click: () => { app.state.search = null; app.render(); } } });

  const form = el("section", { class: "card sform" },
    el("div", { class: "skwrow" }, icon("i-srch"), kw),
    frow("구분", kinds),
    frow("상태", status),
    frow("기간", el("div", { class: "speriod" }, basis, periodSegs, el("span", { class: "srange" }, fromF, el("span", { text: "~" }), toF))),
    frow("추가 조건", el("div", { class: "sextra" }, on("project") ? chk("지연 신호 이력이 있는 프로젝트", "delayedOnly") : null, chk("마감 연기 1회 이상", "deferredOnly"))),
    el("div", { class: "sfoot" }, reset));

  const head = el("div", { class: "hd" },
    el("button", { class: "tb sq menu-btn", attrs: { "aria-label": "메뉴", type: "button" }, on: { click: () => app.openNav() } }, icon("i-menu")),
    el("div", { class: "ttl" }, el("h1", { text: "검색" }), el("span", { class: "range", text: "업무명·코멘트·진행·메모를 전 주차에서 찾습니다" })),
    el("div", { class: "tools" },
      el("button", { class: "tb", text: "이번 주로 돌아가기", attrs: { type: "button" }, on: { click: () => app.gotoThisWeek() } })));

  const resCard = el("section", { class: "card sres" },
    el("div", { class: "st" }, el("h2", { class: "scount", text: "" }), el("span", { class: "ssort" }, sort)), results);

  update();
  requestAnimationFrame(() => { if (!document.querySelector(".ne-panel")) { kw.focus(); kw.setSelectionRange(kw.value.length, kw.value.length); } });
  return el("div", { class: "searchpage" }, head, form, resCard);
}

function frow(label, node) {
  return el("div", { class: "frow" }, el("span", { class: "flab", text: label }), node);
}
function segs(options, value, onPick, label) {
  const box = el("div", { class: "segs", attrs: { role: "radiogroup", "aria-label": label } });
  options.forEach(([v, l]) => box.append(el("button", { class: "seg" + (v === value ? " on" : ""), text: l, attrs: { type: "button", role: "radio", "aria-checked": String(v === value), "data-v": v },
    on: { click: () => { paintSegs(box, v); onPick(v); } } })));
  return box;
}
function paintSegs(box, v) {
  box.querySelectorAll(".seg").forEach((b) => { const on = b.dataset.v === v; b.classList.toggle("on", on); b.setAttribute("aria-checked", String(on)); });
}

function drawResults(box) {
  const s = q();
  const raw = search(app.state.data, {
    keyword: s.keyword, kinds: s.kinds, status: s.status,
    dateBasis: s.from || s.to ? s.basis : null, from: s.from || null, to: s.to || null,
    delayedOnly: s.delayedOnly, deferredOnly: s.deferredOnly,
  });
  const list = sortResults(raw, s.sort);
  const count = box.parentElement && box.parentElement.querySelector(".scount");
  if (count) count.textContent = `검색 결과 ${list.length}건`;
  box.textContent = "";
  const hasCond = s.keyword.trim() || s.from || s.to || s.status !== "all" || s.delayedOnly || s.deferredOnly || s.kinds.length < 4;
  if (!list.length) {
    box.append(el("div", { class: "empty empty-ill" }, illust("noResult"), el("p", { text: hasCond ? "조건에 맞는 결과가 없습니다. 키워드를 줄이거나 기간을 넓혀 보세요." : "기록이 아직 없습니다." })));
    return;
  }
  const LIMIT = 200;
  list.slice(0, LIMIT).forEach((r) => box.append(resultItem(r, s.keyword)));
  if (list.length > LIMIT) box.append(el("div", { class: "empty", text: `처음 ${LIMIT}건만 보여 줍니다. 조건을 좁혀 보세요.` }));
}

function marked(text, keyword) {
  const span = el("span", { class: "snip" });
  highlightParts(text, keyword).forEach((p) => span.append(p.hit ? el("mark", { text: p.text }) : document.createTextNode(p.text)));
  return span;
}

function resultItem(r, keyword) {
  const { state } = app;
  if (r.kind === "note") {
    const n = r.item;
    const open = () => openNoteAt(n);
    const item = el("div", { class: "sitem" },
      el("div", { class: "sline" },
        el("span", { class: "lkind", text: "메모" }),
        el("button", { class: "stitle", attrs: { type: "button" }, on: { click: open } }, marked(n.title || autoNoteTitle(n, app.state.data.settings), keyword)),
        el("span", { class: "smeta", text: `${dayLabel(n.date)} ${noteKindTag(app.state.data, n.kind)} · ${app.shortWeek(n.weekId)}`.replace("  ·", " ·") })));
    r.matches.filter((m) => m.field !== "noteTitle").slice(0, 3).forEach((m) => item.append(el("button", { class: "ssnip", attrs: { type: "button" }, on: { click: open } },
      el("span", { class: "swhere", text: `${m.fieldLabel}: ` }), marked(m.snippet, keyword))));
    return item;
  }
  const t = r.item;
  const closed = isClosed(t);
  const struck = t.type === "recurring" ? t.status === "stopped" : t.status === "done";
  const meta = [`등록 ${md((t.createdAt || "").slice(0, 10) || state.today)}`];
  if (closedDate(t)) meta.push(`${t.status === "stopped" ? "중단" : "완료"} ${md(closedDate(t))}`);
  if (t.dueDate) meta.push(`마감 ${dueText(t.dueDate, t.dueTime)}`);
  if (t.targetDate) meta.push(`목표 ${md(t.targetDate)}`);
  if (t.department) meta.unshift(t.department);
  const titleClick = () => (t.type === "project" ? app.openHistory(t) : app.openEdit(t));
  const item = el("div", { class: "sitem" + (closed ? " closed" : "") },
    el("div", { class: "sline" },
      el("span", { class: "lkind", text: app.TYPE_KO[t.type] }),
      el("button", { class: "stitle", attrs: { type: "button", title: t.type === "project" ? "이력 보기" : "상세 보기 열기" }, on: { click: titleClick } },
        struck ? app.struckText(t.title, t.id, true) : marked(t.title, keyword)),
      el("span", { class: "badge nb " + (closed ? "bd" : t.status === "waiting" ? "bc" : "bn"), text: STATUS_KO[t.status] || "" })),
    el("div", { class: "smeta", text: meta.join(" · ") }));
  r.matches.filter((m) => m.field !== "title").slice(0, 4).forEach((m) => {
    const where = (m.weekLabel ? `${m.weekLabel} · ` : "") + `${m.fieldLabel}: `;
    item.append(el("button", { class: "ssnip", attrs: { type: "button", title: m.weekId ? "그 주차로 이동" : "업무 위치로 이동" },
      on: { click: () => app.focusTask(t, m.weekId || null) } },
      el("span", { class: "swhere", text: where }), marked(m.snippet, keyword)));
  });
  return item;
}

function openNoteAt(n) {
  const { state } = app;
  if (state.data.weeks.includes(n.weekId)) state.weekId = n.weekId;
  state.view = "week";
  state.flashId = n.id;
  app.render();
  app.openNoteEditor(n);
}
