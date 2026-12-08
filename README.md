# 주간업무일지 (WorkLog)

프로젝트 · 반복업무 · 주간 업무를 주차별로 기록하는 개인용 웹앱입니다. 매주 새 주차를 열면 진행 중인 업무와 지난주 미완료 업무가 자동으로 이어집니다.

> 개발 중입니다. 주간 화면, 주간 마감 점검, 회의·연수 메모, 프로젝트 이력, 구분별 목록·완료 화면, 검색, 저장·동기화가 동작합니다. 홈 화면 앱(PWA)과 첫 실행 안내는 준비 중입니다.

## 특징

- 빌드 도구 없는 순수 HTML·CSS·JavaScript (ES Modules)
- 데이터는 사용자 본인의 Google 드라이브 앱 전용 공간(appDataFolder) 또는 이 기기(IndexedDB)에만 저장
- 여러 기기에서 고쳐도 업무 단위로 병합하고, 매주 자동 백업(최근 12개)
- 접근 토큰은 메모리에만 두고 브라우저 저장소에 남기지 않음
- 외부 스크립트는 Google 로그인 스크립트 하나만 사용

## 폴더 구성

| 위치 | 내용 |
|---|---|
| `index.html` | 앱 화면 |
| `css/app.css` | 스타일 |
| `js/main.js` | 화면 렌더링·조작 |
| `js/controller.js` | 저장 방식·Google 연결·백업·가져오기/내보내기 |
| `js/storage/` | 저장 어댑터 (`local` IndexedDB, `gdrive` 드라이브), 동기화 엔진 `sync`, 로그인 `auth` |
| `js/ui/` | 화면 모듈 (주간 점검, 메모 편집기, 프로젝트 이력, 목록·완료, 검색, 주차 달력, 대화상자·알림) |
| `js/core/` | 순수 로직 (날짜·주차, 표시 규칙, 주간 점검, 프로젝트 이력, 목록·검색 보조, 메모, 병합, 검색, 백업, 보고용 텍스트, 스키마) |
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
