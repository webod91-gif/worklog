// 서비스 워커 (CLAUDE.md 11장 PWA)
// - 앱 화면 파일(HTML·CSS·JS·아이콘)만 캐시해 오프라인에서도 열린다.
// - Google 로그인 스크립트와 Google API 응답은 건드리지 않는다(다른 출처 요청은 그대로 통과).
// - 새 버전을 배포하면 VERSION이 바뀌어 새 워커가 설치되고, 화면에 "새 버전이 있습니다 [새로고침]"이 뜬다.
//   사용자가 누를 때까지 기다린다(SKIP_WAITING 메시지).
// 배포할 때 VERSION은 index.html의 ?v= 번호와 같아야 한다(tests/versions.test.js가 확인).
const VERSION = "95";
// 같은 출처(webod91-gif.github.io)의 베타 주소(/worklog-beta/)와 캐시 저장소를 같이 쓰므로, 이름 앞부분을 달리해
// 서로의 캐시를 지우지 않게 한다.
const PREFIX = /\/worklog-beta\/$/.test(self.registration.scope) ? "wlbeta-" : "worklog-";
const CACHE = PREFIX + VERSION;
const v = (f) => `${f}?v=${VERSION}`;

const JS = [
  "js/color-boot.js", "js/config.js", "js/controller.js", "js/main.js", "js/sample-data.js", "js/changelog.js",
  "js/core/backup.js", "js/core/dates.js", "js/core/history.js", "js/core/lists.js", "js/core/merge.js",
  "js/core/manager.js", "js/core/modules.js", "js/core/notes.js", "js/core/report.js", "js/core/review.js", "js/core/rules.js", "js/core/schema.js",
  "js/core/search.js", "js/core/today.js", "js/core/due.js", "js/core/holidays.js", "js/core/leave.js", "js/core/weeks.js", "js/core/actions.js", "js/core/projects.js",
  "js/storage/auth.js", "js/storage/gdrive.js", "js/storage/idb.js", "js/storage/local.js", "js/storage/sync.js",
  "js/ui/app.js", "js/ui/dom.js", "js/ui/guide.js", "js/ui/history.js", "js/ui/illust.js", "js/ui/illust-data.js", "js/ui/link-picker.js", "js/ui/lists.js", "js/ui/manager-view.js", "js/ui/modules-view.js",
  "js/ui/note-editor.js", "js/ui/panel.js", "js/ui/report-view.js", "js/ui/review.js", "js/ui/search-view.js", "js/ui/weeks.js",
];
const SHELL = [
  "./", "index.html", "privacy.html", "manifest.json", v("css/app.css"),
  "icons/apple-touch-icon.png?v=4", "icons/icon.svg?v=4", "icons/favicon-32.png?v=4", "icons/icon-192.png?v=4", "icons/icon-512.png?v=4",
  ...JS.map(v),
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: "reload" })))));
});

self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith(PREFIX) && k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener("message", (e) => {
  if (e.data && e.data.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // Google 로그인·드라이브 API는 캐시하지 않는다

  // 화면(HTML): 네트워크 우선 — 온라인이면 항상 최신, 오프라인이면 저장해 둔 화면
  if (req.mode === "navigate") {
    e.respondWith((async () => {
      try {
        const res = await fetch(req);
        if (res.ok) (await caches.open(CACHE)).put(req, res.clone());
        return res;
      } catch {
        return (await caches.match(req, { ignoreSearch: true })) || (await caches.match("index.html"));
      }
    })());
    return;
  }

  // 나머지 파일: 주소에 버전 번호가 붙어 있으므로 캐시 우선
  e.respondWith((async () => {
    const hit = await caches.match(req);
    if (hit) return hit;
    const res = await fetch(req);
    if (res.ok && res.type === "basic") (await caches.open(CACHE)).put(req, res.clone());
    return res;
  })());
});
