// 운영자 설정 — 이 파일 "한 곳"만 수정하면 됩니다. (CLAUDE.md 17.3)
//
// Google Cloud에서 발급받은 OAuth "웹 애플리케이션" 클라이언트 ID를
// 아래 큰따옴표 안에 그대로 붙여넣으세요. 발급 방법은 docs/SETUP-OWNER.md 참고.
//
// 예시 형태: "1234567890-abcdefghijklmnop.apps.googleusercontent.com"
//
// ⚠ 클라이언트 ID는 공개돼도 되는 값입니다(비밀번호 아님). 안심하고 넣으세요.

export const CONFIG = {
  GOOGLE_CLIENT_ID: "164042792188-aqi602dil8pdp9vtnqqj8otabv1c6u4o.apps.googleusercontent.com",

  // 요청하는 권한 범위 — 앱 전용 숨김 폴더(appDataFolder)와 계정 표시용 이메일만.
  // 이 값은 바꾸지 마세요.
  SCOPES: "https://www.googleapis.com/auth/drive.appdata openid email",
};

// 베타 주소: 같은 Google 드라이브 기록을 쓰는 시험용 주소(…/worklog-beta/).
// 베타는 이 기기의 캐시(IndexedDB)와 버전 기록을 원래 앱과 따로 써서, 같은 브라우저에서도 "다른 기기"처럼 동기화한다.
// 이 값은 바꾸지 마세요.
export const CHANNEL = typeof location !== "undefined" && /\/worklog-beta\//.test(location.pathname) ? "beta" : "main";
/** 이 기기 저장소(localStorage) 이름: 베타는 "worklog-beta."로 따로 쓴다. */
export const lsKey = (k) => (CHANNEL === "beta" ? k.replace(/^worklog\./, "worklog-beta.") : k);
