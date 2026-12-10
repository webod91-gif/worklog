// 색 테마를 화면이 그려지기 전에 적용한다(청록이 잠깐 보였다 바뀌는 것을 막기 위해).
// 모듈이 아닌 일반 스크립트로 <head>에서 바로 실행된다. 실제 값은 설정(동기화)에 있고,
// 이 기기에 마지막으로 쓴 값을 localStorage에 복사해 두었다가 여기서 읽는다.
(function () {
  try {
    var c = localStorage.getItem("worklog.color");
    if (c === "navy" || c === "graphite") document.documentElement.setAttribute("data-color", c);
  } catch (e) { /* 저장소를 못 쓰면 기본 청록 */ }
})();
