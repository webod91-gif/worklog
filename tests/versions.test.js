// 배포 캐시 방지: 모든 상대 경로 import와 index.html의 main.js·app.css가 같은 ?v= 번호를 쓰는지 확인한다.
// (Safari가 바뀐 모듈의 옛 사본을 써서 화면이 비는 문제를 막기 위해서다.)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

const root = new URL("..", import.meta.url).pathname;

function jsFiles(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? jsFiles(p) : n.endsWith(".js") ? [p] : [];
  });
}

test("모든 모듈 경로가 index.html과 같은 버전 번호를 쓴다", () => {
  const html = readFileSync(join(root, "index.html"), "utf8");
  const v = html.match(/js\/main\.js\?v=(\d+)/)?.[1];
  assert.ok(v, "index.html의 main.js에 ?v= 번호가 필요합니다");
  assert.match(html, new RegExp(`css/app\\.css\\?v=${v}"`));
  const bad = [];
  for (const f of jsFiles(join(root, "js"))) {
    const src = readFileSync(f, "utf8");
    for (const m of src.matchAll(/(?:from|import\()\s*"(\.{1,2}\/[^"]+)"/g)) {
      if (!m[1].endsWith(`.js?v=${v}`)) bad.push(`${f.slice(root.length)}: ${m[1]}`);
    }
  }
  assert.deepEqual(bad, []);
});

test("서비스 워커: 버전이 같고, 앱 화면 파일을 빠짐없이 미리 저장한다", () => {
  const html = readFileSync(join(root, "index.html"), "utf8");
  const v = html.match(/js\/main\.js\?v=(\d+)/)?.[1];
  const sw = readFileSync(join(root, "sw.js"), "utf8");
  assert.equal(sw.match(/const VERSION = "(\d+)"/)?.[1], v, "sw.js의 VERSION을 index.html의 ?v= 번호와 맞추세요");
  // 모든 js 파일이 JS 목록에 있어야 오프라인에서도 열린다
  const listed = new Set([...sw.matchAll(/"(js\/[^"]+\.js)"/g)].map((m) => m[1]));
  const files = jsFiles(join(root, "js")).map((f) => f.slice(root.length));
  assert.deepEqual(files.filter((f) => !listed.has(f)), [], "sw.js의 JS 목록에 빠진 파일");
  assert.deepEqual([...listed].filter((f) => !files.includes(f)), [], "sw.js의 JS 목록에 없는 파일");
  // index.html이 불러오는 아이콘·manifest도 같은 주소로 미리 저장
  for (const m of html.matchAll(/(?:href|src)="((?:icons|manifest)[^"]*)"/g)) {
    assert.ok(sw.includes(`"${m[1]}"`), `sw.js SHELL에 ${m[1]}이 없습니다`);
  }
});

test("모든 js 파일과 sw.js가 문법 오류 없이 읽힌다", () => {
  for (const f of [...jsFiles(join(root, "js")), join(root, "sw.js")]) {
    execFileSync(process.execPath, ["--check", f], { stdio: "pipe" });
  }
});
