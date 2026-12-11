// 색 테마를 화면이 그려지기 전에 적용한다(청록이 잠깐 보였다 바뀌는 것을 막기 위해).
// 모듈이 아닌 일반 스크립트로 <head>에서 바로 실행된다. 실제 값은 설정(동기화)에 있고,
// 이 기기에 마지막으로 쓴 값을 localStorage에 복사해 두었다가 여기서 읽는다.
// 상태바 색(theme-color)도 함께 바꾼다 — 값은 js/main.js COLORS의 bar와 같다([밝은 화면, 어두운 화면]).
(function () {
  var BAR = { navy: ["#E0E8F6", "#121A2A"], graphite: ["#E9E7E2", "#191918"] };
  try {
    var c = localStorage.getItem("worklog.color");
    if (c === "navy" || c === "graphite") {
      document.documentElement.setAttribute("data-color", c);
      var metas = document.querySelectorAll('meta[name="theme-color"]');
      for (var i = 0; i < metas.length; i++) metas[i].content = BAR[c][i] || BAR[c][0];
    }
  } catch (e) { /* 저장소를 못 쓰면 기본 청록 */ }
})();
