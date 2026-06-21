#!/bin/bash
# ─────────────────────────────────────────────────────────────
#  FocusFlow 설치 스크립트
#  사용법: bash install.sh
# ─────────────────────────────────────────────────────────────

set -e

GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

echo ""
echo -e "${BLUE}🧠 FocusFlow 설치 스크립트${NC}"
echo "───────────────────────────────────"
echo ""

# ─── 1. Node.js 확인 ─────────────────────────────────────────
echo -e "${YELLOW}[1/4] Node.js 확인 중...${NC}"
if ! command -v node &>/dev/null; then
  echo -e "${RED}❌ Node.js가 없습니다. https://nodejs.org 에서 설치하세요.${NC}"
  exit 1
fi
NODE_VER=$(node --version)
echo -e "  ✅ Node.js ${NODE_VER}"

# ─── 2. Ollama 확인 ──────────────────────────────────────────
echo -e "${YELLOW}[2/4] Ollama 확인 중...${NC}"
if ! command -v ollama &>/dev/null; then
  echo -e "${RED}  ❌ Ollama가 없습니다.${NC}"
  echo "  설치 방법: brew install ollama"
  echo "  또는: https://ollama.ai 에서 다운로드"
  exit 1
fi
echo -e "  ✅ Ollama $(ollama --version 2>/dev/null | head -1)"

# 설치된 모델 확인
echo ""
echo -e "  ${BLUE}설치된 모델:${NC}"
ollama list 2>/dev/null | tail -n +2 | while read -r line; do
  echo "    · $line"
done

# 권장 모델이 없으면 안내
if ! ollama list 2>/dev/null | grep -qE 'qwen|llama|mistral'; then
  echo -e "  ${YELLOW}⚠️  권장 모델이 없습니다. 아래 명령어로 설치하세요:${NC}"
  echo "     ollama pull qwen2.5vl:7b   (권장, M2 16GB에서 쾌적)"
  echo "     ollama pull tinyllama      (경량, 빠른 테스트용)"
fi

# ─── 3. npm 패키지 설치 ──────────────────────────────────────
echo ""
echo -e "${YELLOW}[3/5] npm 패키지 설치 중...${NC}"
cd "$(dirname "$0")/focusflow-electron"
npm install --silent
echo -e "  ✅ 패키지 설치 완료"

# ─── 3-b. better-sqlite3 Electron용 리빌드 ───────────────────
echo ""
echo -e "${YELLOW}[4/5] better-sqlite3 Electron 버전으로 빌드 중...${NC}"
echo "  (처음에만 약 1~2분 소요됩니다)"
npx electron-rebuild --module=better-sqlite3 --silent 2>/dev/null && \
  echo -e "  ✅ better-sqlite3 빌드 완료" || \
  echo -e "  ${YELLOW}⚠️  빌드 실패 시 메모리 모드로 동작합니다 (재시작 시 데이터 초기화)${NC}"

# ─── 4. .focusflow 디렉터리 생성 ─────────────────────────────
echo ""
echo -e "${YELLOW}[5/5] 데이터 디렉터리 설정 중...${NC}"
mkdir -p "$HOME/.focusflow/packs"
echo -e "  ✅ ~/.focusflow/ 생성 완료 (모든 데이터 저장 위치)"

# ─── 완료 안내 ───────────────────────────────────────────────
echo ""
echo "───────────────────────────────────"
echo -e "${GREEN}✅ 설치 완료!${NC}"
echo ""
echo -e "${BLUE}▶ 실행 순서:${NC}"
echo ""
echo "  1) Ollama 서버 시작 (새 터미널에서):"
echo -e "     ${YELLOW}ollama serve${NC}"
echo ""
echo "  2) FocusFlow 앱 실행:"
echo -e "     ${YELLOW}cd focusflow-electron && npm start${NC}"
echo ""
echo "  3) Chrome Extension 설치:"
echo "     Chrome → chrome://extensions → 개발자 모드 ON"
echo "     → '압축 해제된 확장 프로그램 로드' → focusflow-extension/ 폴더 선택"
echo ""
echo -e "${BLUE}⌨️  단축키:${NC}"
echo "  · Cmd+Shift+F  → 팝업 열기 (메뉴바 안 보여도 OK)"
echo "  · Cmd+Shift+P  → 뽀모도로 25분 즉시 시작"
echo ""
echo -e "${BLUE}💡 메뉴바 아이콘이 안 보이면:${NC}"
echo "  · 메뉴바 오른쪽에서 Cmd+드래그로 아이콘 순서 조정"
echo "  · 또는 그냥 Cmd+Shift+F 단축키 사용"
echo "  · AI 추천이 느리면 tinyllama 모델이 더 빠릅니다"
echo ""
