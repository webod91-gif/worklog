// 화면 모듈들이 함께 쓰는 공용 연결점. main.js가 시작할 때 state와 공용 함수들을 채운다.
// (화면 모듈 → main.js 순환 import를 피하기 위해 이 객체를 거친다)
export const app = {};
