// 빈 자리 그림(docs/ILLUSTRATION-PLAN.md): 보여 줄 업무가 없는 화면에만 둔다.
// - 장식이므로 스크린리더가 읽지 않는다(aria-hidden). 안내 문구는 그림과 따로 그대로 둔다.
// - 경로 데이터(약 110KB)는 처음 그림이 필요할 때 한 번만 불러온다. 그동안 자리는 비율대로 비워 둬
//   화면이 밀리지 않게 한다. 한 번 불러온 뒤에는 다시 그릴 때 곧바로 채운다.
// - 색은 CSS(.ill)에서 앱 색 변수로 칠한다: 진한 면 = 테마 대표색, 선 = 글자색, 안쪽 면 = 카드 바탕(다크 모드 대응).

const NS = "http://www.w3.org/2000/svg";
// 그림별 원본 비율(viewBox). 데이터를 받기 전에 자리를 잡는 데 쓴다.
const SIZE = {
  welcome: [654, 846], signIn: [1361, 657], loading: [460, 885], empty: [1361, 685], noResult: [1361, 619],
  holiday: [959, 739], clear: [1361, 619], archive: [1361, 773], memo: [903, 706],
};

let data = null;
let loading = null;
function load() {
  if (!loading) loading = import("./illust-data.js?v=86").then((m) => (data = m.ILLUST)).catch(() => { loading = null; });
  return loading;
}

function fill(box, name) {
  const g = data && data[name];
  if (!g) return;
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${g.w} ${g.h}`);
  svg.setAttribute("focusable", "false");
  for (const part of ["accent", "line", "inner"]) {
    const p = document.createElementNS(NS, "path");
    p.setAttribute("class", "ill-" + part);
    p.setAttribute("fill-rule", "evenodd");
    p.setAttribute("d", g[part]);
    svg.append(p);
  }
  box.replaceChildren(svg);
}

/** name: SIZE의 이름, size: "lg" | "md" | "sm" (높이). 그림 하나를 담은 <div>를 돌려준다. */
export function illust(name, size = "md") {
  const box = document.createElement("div");
  box.className = `ill ill-${size}`;
  box.setAttribute("aria-hidden", "true");
  const [w, h] = SIZE[name] || [1, 1];
  box.style.aspectRatio = `${w} / ${h}`;
  if (data) fill(box, name);
  else load().then(() => fill(box, name));
  return box;
}
