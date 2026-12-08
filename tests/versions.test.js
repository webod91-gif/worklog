// 배포 캐시 방지: 모든 상대 경로 import와 index.html의 main.js·app.css가 같은 ?v= 번호를 쓰는지 확인한다.
// (Safari가 바뀐 모듈의 옛 사본을 써서 화면이 비는 문제를 막기 위해서다.)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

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
