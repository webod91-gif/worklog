# 주간업무일지 (WorkLog)

프로젝트 · 반복업무 · 주간 업무를 주차별로 기록하는 개인용 웹앱입니다. 매주 새 주차를 열면 진행 중인 업무와 지난주 미완료 업무가 자동으로 이어집니다.

> 개발 중입니다. 현재 화면은 샘플 데이터로 동작하며, 입력한 내용은 아직 저장되지 않습니다.

## 특징

- 빌드 도구 없는 순수 HTML·CSS·JavaScript (ES Modules)
- 데이터는 사용자 본인의 Google 드라이브 앱 전용 공간(appDataFolder) 또는 이 기기에만 저장 (개발 예정)
- 외부 스크립트는 Google 로그인 스크립트 하나만 사용

## 폴더 구성

| 위치 | 내용 |
|---|---|
| `index.html` | 앱 화면 |
| `css/app.css` | 스타일 |
| `js/main.js` | 화면 렌더링·조작 |
| `js/core/` | 순수 로직 (날짜·주차, 표시 규칙, 주간 점검, 병합, 검색, 백업, 스키마) |
| `js/config.js` | 운영자 설정 (OAuth 클라이언트 ID, 공개해도 되는 값) |
| `js/sample-data.js` | 가상의 샘플 데이터 |
| `tests/` | 단위 테스트 (`npm test`) |
| `connection-test.html` | Google 드라이브 연결 진단 페이지 |

## 로컬에서 실행

```bash
python3 -m http.server 8000
```

브라우저에서 `http://localhost:8000/index.html`을 엽니다.

## 테스트

```bash
npm test
```

Node.js 18 이상이 필요합니다.
