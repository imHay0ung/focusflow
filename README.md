# FocusFlow 🧠

> **온디바이스 AI 집중력 관리** — 모든 데이터는 당신의 기기 안에서만 처리됩니다.

macOS 메뉴바 앱 + Chrome Extension이 함께 작동하는 행동 추적 & 집중력 코칭 도구입니다.  
외부 AI API를 사용하지 않습니다. 로컬 Ollama 모델이 당신의 브라우저 습관을 분석해 다음 행동을 추천합니다.

---

## 주요 기능

| 기능 | 설명 |
|------|------|
| **탭 활동 추적** | 방문한 사이트를 7개 카테고리로 자동 분류 (코딩, 생산성, 영상, 쇼핑, 소셜, 뉴스, 기타) |
| **뽀모도로 타이머** | 메뉴바에서 바로 시작. `Cmd+Shift+P` 단축키 지원 |
| **온디바이스 AI 추론** | 로컬 Ollama 모델이 행동 패턴을 분석해 맞춤 추천 제공 |
| **스마트 알림** | 방해 요소 30분 초과 감지, 맥락 기반 리마인더, 뽀모도로 제안 |
| **프롬프트 팩** | JSON 파일만 교체하면 앱 재배포 없이 AI 동작 변경 가능 |
| **네이티브 모니터링** | Extension 없이도 macOS 활성 앱 수준 추적 (osascript 기반) |
| **완전한 프라이버시** | 모든 데이터는 `~/.focusflow/`에만 저장. 외부 서버 전송 없음 |

---

## 아키텍처

```
Chrome Extension
       │ POST /activity (localhost:7777)
       ▼
Electron 메뉴바 앱  ←─→  SQLite DB (~/.focusflow/data.db)
       │
       ▼
  Ollama (localhost:11434)
  [로컬 AI 모델 — 외부 인터넷 없음]
```

- **Chrome Extension** — 탭 이벤트를 감지해 체류 시간을 측정, Electron 앱으로 전송
- **Electron 앱** — Express 서버(`:7777`)로 데이터를 수신해 SQLite에 저장, 트레이 UI 제공
- **Ollama** — 로컬에서 실행되는 AI. 행동 데이터를 받아 집중력 코칭 문장 생성

---

## 설치

### 요구사항

- macOS (Apple Silicon / Intel 모두 지원)
- Node.js 18+
- [Ollama](https://ollama.com) (AI 기능 사용 시)
- Chrome / Chromium 계열 브라우저

### 빠른 시작

```bash
# 1. 저장소 클론
git clone https://github.com/<YOUR_USERNAME>/focusflow.git
cd focusflow

# 2. Electron 앱 설치 & 실행
cd focusflow-electron
npm install

# Node 버전이 다른 경우 네이티브 모듈 리빌드
# npx electron-rebuild --module=better-sqlite3

npm start
```

### Chrome Extension 설치

1. Chrome에서 `chrome://extensions` 열기
2. **개발자 모드** 활성화
3. **압축해제된 확장 프로그램 로드** → `focusflow-extension/` 폴더 선택

### Ollama 설치 (AI 기능)

```bash
# Ollama 설치 후 모델 다운로드 (택 1)
ollama pull llama3        # 추천 — 균형 잡힌 성능
ollama pull tinyllama     # 경량 — 저사양 환경
ollama pull qwen2.5       # 한국어 이해도 높음
```

---

## 프로젝트 구조

```
FocusFlow/
├── focusflow-electron/          # Electron 메뉴바 앱
│   └── src/
│       ├── main/
│       │   ├── index.js         # 트레이, 팝업, 단축키, 타이머
│       │   ├── server.js        # Express 로컬 서버 (port 7777)
│       │   └── smartNotifications.js  # 맥락 기반 스마트 알림
│       ├── ai/
│       │   ├── ollama.js        # Ollama API 호출 & 프롬프트 렌더링
│       │   └── promptPacks.js   # 팩 로드/저장/임포트/익스포트
│       ├── db/
│       │   └── database.js      # SQLite 초기화 & 쿼리
│       ├── prompts/packs/       # 내장 프롬프트 팩 (JSON)
│       │   ├── default.json
│       │   ├── developer.json
│       │   └── student.json
│       └── renderer/            # 팝업/설정/온보딩 HTML
│           ├── popup.html
│           ├── settings.html
│           ├── onboarding.html
│           └── preload.js
│
└── focusflow-extension/         # Chrome Extension (Manifest V3)
    ├── manifest.json
    ├── background.js            # 탭 이벤트 Service Worker
    ├── popup.html / popup.js    # 익스텐션 팝업 UI
    └── popup.css
```

---

## 프롬프트 팩

AI 동작을 앱 재배포 없이 바꿀 수 있는 핵심 기능입니다.

### 내장 팩

| 팩 ID | 이름 | 대상 |
|-------|------|------|
| `default` | 기본 팩 | 일반 사용자 |
| `developer` | 개발자 팩 | 코딩 집중 패턴 분석 |
| `student` | 학생 팩 | 과제/학습 관리 |

### 커스텀 팩 만들기

`~/.focusflow/packs/myprompt.json` 파일을 생성하면 앱이 자동으로 로드합니다.

```json
{
  "id": "myprompt",
  "name": "내 커스텀 팩",
  "version": "1.0.0",
  "tier": "free",
  "systemPrompt": "당신은 집중력 코치입니다. 한국어로 답하세요.",
  "analysisPrompt": "최근 활동:\n{activitySummary}\n\n다음 행동을 추천해주세요.",
  "categoryAnalysisPrompt": "카테고리 분석:\n{categoryBreakdown}\n\n진단해주세요."
}
```

사용 가능한 템플릿 변수: `{activitySummary}`, `{categoryBreakdown}`, `{userContext}`

---

## 단축키

| 단축키 | 동작 |
|--------|------|
| `Cmd+Shift+F` | FocusFlow 팝업 열기/닫기 |
| `Cmd+Shift+P` | 뽀모도로 25분 즉시 시작 |

---

## 데이터 저장 위치

```
~/.focusflow/
├── data.db          # SQLite 활동 로그 (tab_sessions, settings 테이블)
└── packs/           # 사용자 커스텀 프롬프트 팩
```

**삭제 방법:** `rm -rf ~/.focusflow/` 로 모든 데이터를 완전히 제거할 수 있습니다.

---

## 개발 현황

| Phase | 내용 | 상태 |
|-------|------|------|
| Phase 1 | Chrome Extension — 탭 추적 & 로컬 저장 | ✅ 완료 |
| Phase 2 | Electron 메뉴바 앱 — SQLite 연동, 트레이 UI | ✅ 완료 |
| Phase 3 | 온디바이스 AI 연동 (Ollama) + 프롬프트 팩 | ✅ 완료 |
| Phase 4 | 뽀모도로, 스마트 알림, 글로벌 단축키 | ✅ 완료 |

---

## 기술 스택

- **Electron** (Manifest V3 Chrome Extension + macOS 메뉴바 앱)
- **better-sqlite3** — 동기 SQLite (Electron 메인 프로세스 안전)
- **Express** — localhost:7777 로컬 서버
- **Ollama** — 로컬 LLM 추론 (llama3, qwen2.5, tinyllama 등)
- **osascript** — macOS 네이티브 앱 모니터링

---

## 라이선스

MIT License — 자유롭게 사용, 수정, 배포하세요.
