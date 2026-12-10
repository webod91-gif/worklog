#!/bin/sh
# 배포 전에 캐시 버전 번호를 올린다: 모든 상대 import, index.html, sw.js의 ?v= / VERSION.
# 사용법: sh tools/bump-version.sh 26
set -e
V="$1"
[ -n "$V" ] || { echo "사용법: sh tools/bump-version.sh <번호>"; exit 1; }
cd "$(dirname "$0")/.."
for f in $(grep -rlE 'from "\.{1,2}/|import\("\.{1,2}/' js); do
  perl -pi -e 's#((?:from|import\()\s*"\.{1,2}/[^"?]+\.js)(\?v=\d+)?"#$1?v='"$V"'"#g' "$f"
done
perl -pi -e 's#(css/app\.css|js/main\.js|js/color-boot\.js)\?v=\d+#$1?v='"$V"'#g' index.html
perl -pi -e 's#^const VERSION = "\d+";#const VERSION = "'"$V"'";#' sw.js
# 테스트 중 버전을 붙여 불러오는 곳(sync-safety)도 같은 번호로 — 다르면 모듈이 두 벌 생긴다
perl -pi -e 's#(\.js)\?v=\d+"#$1?v='"$V"'"#g' tests/*.test.js
echo "버전 $V 로 바꿨습니다. npm test 로 확인하세요."
