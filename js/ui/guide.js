// 사용 안내 (CLAUDE.md 17.2). 처음 시작할 때 한 번 보여주고, 설정 > [사용 안내]에서 다시 본다.
// 아이폰·아이패드 Safari에서 홈 화면 앱이 아니면 "홈 화면에 추가" 방법을 그림과 함께 안내한다.
import { el, icon } from "./dom.js?v=80";
import { app } from "./app.js?v=80";
import { isOn, allOn, noteSectionName, noteKindsDefault } from "../core/modules.js?v=80";

const SEEN_KEY = "worklog.guideSeen"; // 안내를 본 적이 있는지(화면 상태 값, 개인 정보 아님)

export const isStandalone = () => window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
export const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

export function guideSeen() { try { return !!localStorage.getItem(SEEN_KEY); } catch { return true; } }
function markSeen() { try { localStorage.setItem(SEEN_KEY, "1"); } catch { /* 저장 불가 환경 무시 */ } }

const step = (ic, title, text) => el("div", { class: "gd-step" },
  el("span", { class: "gd-ic" }, icon(ic)), el("div", {}, el("b", { text: title }), text ? el("p", { text }) : null));

function pages({ first }) {
  // 끈 기능은 설명하지 않는다(설정 > 쓰는 기능, 1.18.0). 기록이 아직 없으면(첫 화면) 모두 켠 것으로 본다
  const d = app.state && app.state.data;
  const on = (m) => !d || isOn(d, m);
  const meeting = !d || noteKindsDefault(d);
  const out = [
    { title: "WorkLog", lead: !d || allOn(d) ? "업무를 세 가지로 나눠 주차별로 기록합니다." : "업무를 주차별로 기록합니다.", body: [
      on("project") && step("i-fold", "프로젝트", "몇 주 이상 이어지는 일. 매주 진행·다음 주 계획과 신호등(정상·주의·지연)을 남깁니다."),
      on("recurring") && step("i-rep", "반복 업무", "매일·매주·격주·매월 하는 일. 해당하는 주에 자동으로 나타나고, 한 날을 체크합니다."),
      step("i-cbx", "주간 업무", "부서에서 요청받은 일. 끝낼 때까지 다음 주로 계속 넘어가고, 마감이 가까우면 배지로 표시합니다."),
      on("note") && step("i-doc", d ? noteSectionName(d) : "회의·연수 메모", meeting ? "회의 중 바로 받아 적고, 메모에서 후속 업무를 만들 수 있습니다." : "생각나는 것을 바로 적고, 메모에서 후속 업무를 만들 수 있습니다."),
      step("i-gear", "쓰는 기능 고르기", "쓰지 않는 기능은 설정 > 쓰는 기능에서 끕니다. 기록은 지우지 않고 숨겨 두므로 다시 켜면 그대로 보입니다."),
    ].filter(Boolean) },
    { title: "업무는 입력줄 한 곳에서", lead: "날짜 줄 아래 입력줄에 적고, 종류를 고른 뒤 [추가](또는 Enter).", body: [
      step("i-plus", "한 줄로 부서·마감까지", "주간 업무는 \"[인사부] 수요조사 회신 ~12/18 15시\"처럼 쓰면 요청부서와 마감 시간까지 채워집니다. 부서를 비우면 '부서 미정'으로 들어갑니다."),
      step("i-list", "누르면 상세 보기", "업무를 누르면 상세 보기가 열려 상태·마감·업무 메모를 고칩니다. 회신을 기다리는 일은 상태를 '회신 대기'로 바꿉니다."),
      on("note") && meeting && step("i-doc", "회의 중에는", "종류를 '회의·연수'로 고르고 [추가]하면 바로 받아 적을 수 있습니다."),
    ].filter(Boolean) },
    { title: "매주 이렇게 씁니다", lead: "", body: [
      step("i-cal", "한 주 동안", "이번 주 화면에서 진행을 적고, 끝낸 일은 동그라미를 눌러 완료합니다."),
      step("i-addsq", "주가 바뀌면", "맨 위 주차 제목을 누르고 [+ ○주차 만들기]. 지난주 남은 업무를 확인한 뒤 새 주차를 만듭니다. 손대지 않은 업무는 그대로 넘어갑니다."),
      on("report") && step("i-copy", "보고할 때", "메뉴의 [보고서]에서 주차를 고르고 [복사]해 메일·메신저에 붙여 넣습니다."),
    ].filter(Boolean) },
    { title: "업무 매니저", lead: "'오늘' 블록 위 한 줄이 오늘 챙길 마감을 짚어 줍니다.", body: [
      step("i-chat", "살펴보기", "[살펴보기]를 누르면 오늘 마감과 기한이 지난 업무를 한 건씩 보여 줍니다. 완료 처리, 날짜 옮기기, 회신 대기, 이따 다시 중에서 고르세요."),
      step("i-cal", "휴가 일정", "설정 > 업무 매니저 > 휴가 일정에 적어 두면 휴가 전에 정리할 업무를 짚어 주고, 휴가 중에는 재촉하지 않습니다. 복귀한 날에는 휴가 전부터 회신을 기다리던 업무도 [살펴보기]에서 확인합니다."),
      step("i-gear", "말투와 근무 시간", "설정 > 업무 매니저에서 바꿉니다. 앱을 열었을 때만 보이고, 휴대폰 알림은 오지 않습니다."),
    ] },
    { title: "기록은 본인만 봅니다", lead: "", body: [
      step("i-lock", "저장 위치", "본인 Google 드라이브의 앱 전용 공간(또는 이 기기)에만 저장됩니다. 앱 운영자를 포함한 다른 사람은 볼 수 없습니다."),
      step("i-cir", "입력 범위", "회사 정보보호 지침에서 허용하는 범위의 내용만 입력하세요."),
      el("p", { class: "gd-more" }, el("a", { attrs: { href: "privacy.html" }, text: "개인정보 처리 안내 보기" })),
    ] },
  ];
  // 홈 화면 추가: 처음 시작할 때는 iOS Safari(홈 화면 앱이 아닐 때)에서만, 다시 볼 때는 항상
  if (!first || (isIOS() && !isStandalone())) out.push(homePage());
  return out;
}

function homePage() {
  return { title: "홈 화면에 추가하세요", lead: "앱처럼 바로 열리고, 오프라인에서도 열립니다.", body: [
    el("p", { class: "gd-sub", text: "아이폰·아이패드 (Safari)" }),
    step("i-share", "1. 공유 버튼을 누릅니다", "화면 아래(또는 위) 공유 버튼. 보이지 않으면 주소창 옆 ⋯ 버튼을 먼저 누르세요."),
    step("i-addsq", "2. '홈 화면에 추가'를 누릅니다", "목록을 아래로 내려야 보일 수 있습니다."),
    step("i-cbx", "3. [추가]를 누릅니다", "'웹 앱으로 열기'가 켜져 있으면 그대로 두세요. 이후에는 홈 화면 아이콘으로 여세요."),
    el("p", { class: "gd-sub", text: "맥·PC (Chrome·Edge)" }),
    step("i-addsq", "주소창 오른쪽 설치 버튼", "또는 메뉴 → '앱 설치'. Safari(맥)는 파일 → 'Dock에 추가'."),
    el("p", { class: "gd-note", text: "'이 기기에만 저장'을 쓰는 경우 홈 화면에 추가하지 않으면 Safari가 오래 방문하지 않은 사이트의 기록을 지울 수 있습니다." }),
  ] };
}

let openNow = null; // 지금 떠 있는 안내 창(두 겹으로 뜨지 않게)

/** 안내 창. first: 처음 시작 직후(본 적 없을 때만). → Promise(닫힐 때) */
export function openGuide({ first = false } = {}) {
  if (openNow) return openNow;
  if (first && guideSeen()) return Promise.resolve();
  if (first) markSeen(); // 여는 순간 '봤음' — 시작이 두 번 불려도 다시 뜨지 않는다
  openNow = new Promise((resolve) => {
    const ps = pages({ first });
    let i = 0;
    const back = el("div", { class: "dlg-back" });
    const box = el("div", { class: "dlg gd", attrs: { role: "dialog", "aria-modal": "true", "aria-label": "사용 안내" } });
    const close = () => { markSeen(); openNow = null; back.remove(); document.removeEventListener("keydown", onKey, true); resolve(); };
    const onKey = (e) => {
      if (e.key === "Escape") { e.stopPropagation(); close(); }
      else if (e.key === "ArrowRight" && i < ps.length - 1) { i++; draw(); }
      else if (e.key === "ArrowLeft" && i > 0) { i--; draw(); }
    };
    function draw() {
      const p = ps[i];
      const last = i === ps.length - 1;
      box.textContent = "";
      box.append(...[
        el("div", { class: "gd-dots", attrs: { "aria-hidden": "true" } }, ...ps.map((_, k) => el("i", { class: k === i ? "on" : "" }))),
        el("h3", { text: p.title }),
        p.lead ? el("p", { class: "gd-lead", text: p.lead }) : null,
        el("div", { class: "gd-body" }, ...p.body),
        el("div", { class: "dlg-act" },
          i === 0 ? el("button", { class: "tb", text: "건너뛰기", attrs: { type: "button" }, on: { click: close } })
            : el("button", { class: "tb", text: "이전", attrs: { type: "button" }, on: { click: () => { i--; draw(); } } }),
          el("button", { class: "tb pri", text: last ? (first ? "시작하기" : "닫기") : "다음", attrs: { type: "button" },
            on: { click: () => { if (last) close(); else { i++; draw(); } } } }))].filter(Boolean));
      box.querySelector(".tb.pri").focus();
    }
    draw();
    back.append(box);
    back.addEventListener("mousedown", (e) => { if (e.target === back) close(); });
    document.addEventListener("keydown", onKey, true);
    document.body.append(back);
  });
  return openNow;
}
