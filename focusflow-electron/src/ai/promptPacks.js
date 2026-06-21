/**
 * FocusFlow — promptPacks.js
 * 역할: 프롬프트 팩 파일을 런타임에 로드/저장/관리한다.
 *
 * 설계 철학:
 * - 프롬프트는 절대 코드에 하드코딩하지 않는다.
 * - 모든 프롬프트 템플릿은 외부 JSON 파일(packs/*.json)에서 런타임에 로드된다.
 * - 앱을 재배포하지 않고 팩 파일만 교체해서 AI 동작을 바꿀 수 있다.
 * - 티어 구조: free(기본 팩), pro(큐레이션 팩), concierge(완전 맞춤)
 *
 * 팩 파일 위치:
 * - 내장 팩: [앱경로]/src/prompts/packs/*.json  (앱과 함께 배포)
 * - 사용자 팩: ~/.focusflow/packs/*.json          (사용자가 추가/임포트)
 */

const fs = require('fs');
const path = require('path');
const os = require('os');

// ─── 경로 설정 ────────────────────────────────────────────────────────────────

// 내장 팩 디렉터리 (앱 소스 내부)
const BUILTIN_PACKS_DIR = path.join(__dirname, '../prompts/packs');

// 사용자 팩 디렉터리 (홈 디렉터리 아래 .focusflow/packs/)
const USER_PACKS_DIR = path.join(os.homedir(), '.focusflow', 'packs');

// 사용자 팩 디렉터리가 없으면 생성
if (!fs.existsSync(USER_PACKS_DIR)) {
  fs.mkdirSync(USER_PACKS_DIR, { recursive: true });
}

// ─── 팩 로드 ─────────────────────────────────────────────────────────────────

/**
 * 팩 ID로 팩 데이터를 로드한다.
 * 우선순위: 사용자 팩 > 내장 팩
 * @param {string} packId - 팩 ID (예: 'default', 'developer', 'student')
 * @returns {Object|null} 팩 데이터 객체 또는 null
 */
function loadPromptPack(packId) {
  // 1. 사용자 팩 디렉터리에서 먼저 찾기 (사용자 커스터마이징 우선)
  const userPackPath = path.join(USER_PACKS_DIR, `${packId}.json`);
  if (fs.existsSync(userPackPath)) {
    try {
      const raw = fs.readFileSync(userPackPath, 'utf-8');
      return JSON.parse(raw);
    } catch (err) {
      console.error(`[팩] 사용자 팩 로드 실패 (${packId}):`, err.message);
    }
  }

  // 2. 내장 팩에서 찾기
  const builtinPackPath = path.join(BUILTIN_PACKS_DIR, `${packId}.json`);
  if (fs.existsSync(builtinPackPath)) {
    try {
      const raw = fs.readFileSync(builtinPackPath, 'utf-8');
      return JSON.parse(raw);
    } catch (err) {
      console.error(`[팩] 내장 팩 로드 실패 (${packId}):`, err.message);
    }
  }

  console.warn(`[팩] 팩을 찾을 수 없음: ${packId}`);
  return null;
}

/**
 * 모든 사용 가능한 팩의 목록을 반환한다.
 * 내장 팩과 사용자 팩을 합쳐서 반환 (중복 시 사용자 팩 우선).
 * @returns {Array} 팩 메타데이터 배열
 */
function listPromptPacks() {
  const packs = {};

  // 내장 팩 목록 수집
  try {
    const builtinFiles = fs.readdirSync(BUILTIN_PACKS_DIR).filter(f => f.endsWith('.json'));
    for (const file of builtinFiles) {
      try {
        const raw = fs.readFileSync(path.join(BUILTIN_PACKS_DIR, file), 'utf-8');
        const pack = JSON.parse(raw);
        packs[pack.id] = { ...pack, source: 'builtin' };
      } catch {}
    }
  } catch {}

  // 사용자 팩 목록 수집 (덮어쓰기)
  try {
    const userFiles = fs.readdirSync(USER_PACKS_DIR).filter(f => f.endsWith('.json'));
    for (const file of userFiles) {
      try {
        const raw = fs.readFileSync(path.join(USER_PACKS_DIR, file), 'utf-8');
        const pack = JSON.parse(raw);
        packs[pack.id] = { ...pack, source: 'user' };
      } catch {}
    }
  } catch {}

  // 메타데이터만 반환 (프롬프트 내용 제외 — 목록에는 불필요)
  return Object.values(packs).map(p => ({
    id: p.id,
    name: p.name,
    description: p.description,
    tier: p.tier,
    author: p.author,
    tags: p.tags,
    source: p.source,
    version: p.version,
  }));
}

/**
 * 사용자 팩을 저장한다 (새로 만들거나 기존 팩 편집).
 * @param {Object} pack - 팩 데이터 (id 필드 필수)
 */
function savePromptPack(pack) {
  if (!pack.id) throw new Error('팩 id가 없습니다');

  // 기본 메타데이터 보완
  pack.version = pack.version || '1.0.0';
  pack.exportable = pack.exportable !== false;
  pack.updatedAt = new Date().toISOString();

  const packPath = path.join(USER_PACKS_DIR, `${pack.id}.json`);
  fs.writeFileSync(packPath, JSON.stringify(pack, null, 2), 'utf-8');
  console.log(`[팩] 저장 완료: ${packPath}`);
}

/**
 * 외부 JSON 파일을 팩으로 임포트한다.
 * @param {string} filePath - 임포트할 파일 경로
 * @returns {Object} 임포트된 팩 데이터
 */
function importPromptPack(filePath) {
  const raw = fs.readFileSync(filePath, 'utf-8');
  const pack = JSON.parse(raw);

  // 최소 유효성 검사
  if (!pack.id || !pack.name) throw new Error('유효하지 않은 팩 파일: id와 name이 필요합니다');

  savePromptPack(pack);
  return pack;
}

/**
 * 팩을 외부 JSON 파일로 익스포트한다.
 * @param {string} packId - 익스포트할 팩 ID
 * @param {string} destPath - 저장할 경로
 */
function exportPromptPack(packId, destPath) {
  const pack = loadPromptPack(packId);
  if (!pack) throw new Error(`팩을 찾을 수 없음: ${packId}`);
  if (!pack.exportable) throw new Error('이 팩은 익스포트가 허용되지 않습니다');

  fs.writeFileSync(destPath, JSON.stringify(pack, null, 2), 'utf-8');
  console.log(`[팩] 익스포트 완료: ${destPath}`);
}

/**
 * 팩 삭제 (사용자 팩만 삭제 가능, 내장 팩은 불가)
 */
function deletePromptPack(packId) {
  const packPath = path.join(USER_PACKS_DIR, `${packId}.json`);
  if (fs.existsSync(packPath)) {
    fs.unlinkSync(packPath);
    console.log(`[팩] 삭제 완료: ${packId}`);
    return true;
  }
  return false; // 내장 팩은 삭제 불가
}

/**
 * 프롬프트 템플릿의 변수를 실제 데이터로 치환한다.
 * {activitySummary}, {userContext}, {categoryBreakdown} 같은 플레이스홀더를 교체.
 * @param {string} template - 플레이스홀더가 포함된 템플릿 문자열
 * @param {Object} variables - 치환할 변수 객체
 * @returns {string} 치환 완료된 프롬프트 문자열
 */
function renderPromptTemplate(template, variables) {
  return template.replace(/\{(\w+)\}/g, (match, key) => {
    return variables[key] !== undefined ? variables[key] : match;
  });
}

module.exports = {
  loadPromptPack,
  listPromptPacks,
  savePromptPack,
  importPromptPack,
  exportPromptPack,
  deletePromptPack,
  renderPromptTemplate,
};
