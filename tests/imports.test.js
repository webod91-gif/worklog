// 빠진 import 찾기(1.20.1): 1.20.0에서 manager-view.js가 isOn을 import하지 않은 채 배포돼 설정 화면이 열리지 않았다.
// 화면 코드는 node에서 실행해 볼 수 없으므로, 다른 파일이 export하는 이름을 이 파일에서 불러 쓰는데
// import도 선언도 하지 않았으면 실패시킨다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const ROOT = new URL("../js/", import.meta.url).pathname;
const files = [];
(function walk(d) {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p); else if (f.endsWith(".js")) files.push(p);
  }
})(ROOT);

const strip = (src) => src
  .replace(/\/\*[\s\S]*?\*\//g, " ")
  .replace(/(^|[^:\\])\/\/.*$/gm, "$1")
  .replace(/`(?:\\[\s\S]|\$\{[^}]*\}|[^`\\])*`/g, "``")
  .replace(/"(?:\\.|[^"\\\n])*"/g, '""')
  .replace(/'(?:\\.|[^'\\\n])*'/g, "''");

// 모든 파일이 export하는 함수·상수 이름
const exported = new Set();
for (const f of files) {
  const src = readFileSync(f, "utf8");
  for (const m of src.matchAll(/export\s+(?:async\s+)?(?:function\*?|const|let|class)\s+([A-Za-z_$][\w$]*)/g)) exported.add(m[1]);
}

test("다른 파일의 export를 쓰면 import하거나 직접 선언한다", () => {
  const problems = [];
  for (const f of files) {
    const raw = readFileSync(f, "utf8");
    const src = strip(raw);
    const known = new Set();
    // import { a, b as c } / import * as X / import X
    for (const m of raw.matchAll(/import\s*\{([^}]*)\}\s*from/g))
      m[1].split(",").forEach((s) => { const n = s.trim().split(/\s+as\s+/).pop(); if (n) known.add(n); });
    for (const m of raw.matchAll(/import\s+\*\s+as\s+([\w$]+)/g)) known.add(m[1]);
    for (const m of raw.matchAll(/import\s+([\w$]+)\s*(?:,|from)/g)) known.add(m[1]);
    // 이 파일 안의 선언(함수·변수·매개변수·구조 분해까지 넓게)
    for (const m of src.matchAll(/(?:function\*?|const|let|var|class)\s+([A-Za-z_$][\w$]*)/g)) known.add(m[1]);
    for (const m of src.matchAll(/(?:const|let|var)\s*\{([^}]*)\}/g))
      m[1].split(",").forEach((s) => { const n = s.trim().split(/\s*[:=]\s*/).pop().trim(); if (n) known.add(n); });
    for (const m of src.matchAll(/(?:const|let|var)\s*\[([^\]]*)\]/g))
      m[1].split(",").forEach((s) => { const n = s.trim().split("=")[0].trim(); if (n) known.add(n); });
    for (const m of src.matchAll(/\(([^()]*)\)\s*=>|function\s*[\w$]*\s*\(([^()]*)\)/g))
      (m[1] || m[2] || "").replace(/[{}\[\]]/g, ",").split(",").forEach((s) => { const n = s.trim().split(/[=:\s]/)[0]; if (n) known.add(n); });
    for (const m of src.matchAll(/([A-Za-z_$][\w$]*)\s*=>/g)) known.add(m[1]);
    // 클래스·객체의 메서드 정의(async name() { … })는 부르는 것이 아니다
    for (const m of src.matchAll(/^\s*(?:async\s+|static\s+|get\s+|set\s+)*([A-Za-z_$][\w$]*)\s*\([^()]*\)\s*\{/gm)) known.add(m[1]);
    // 다른 파일의 export 이름을 함수로 부르는데(앞에 . 없이) 모르는 이름이면 문제
    for (const m of src.matchAll(/(^|[^.\w$])([A-Za-z_$][\w$]*)\s*\(/g)) {
      const name = m[2];
      if (exported.has(name) && !known.has(name)) problems.push(`${f.slice(ROOT.length)}: ${name}`);
    }
  }
  assert.deepEqual([...new Set(problems)], []);
});
