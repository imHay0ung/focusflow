/**
 * FocusFlow — ollama.js
 * 역할: 로컬 Ollama AI에 프롬프트를 전송하고 추론 결과를 받아온다.
 *
 * 핵심 제약:
 * - 오직 http://localhost:11434 (로컬 Ollama)만 사용
 * - 외부 AI API (OpenAI, Anthropic 등) 절대 사용 금지
 * - 모든 행동 데이터는 이 함수 안에서만 처리되고 외부로 전송되지 않음
 *
 * 프롬프트 흐름:
 * 1. promptPacks.js에서 팩 파일 로드 (런타임 동적 로드)
 * 2. 최근 행동 데이터 + 사용자 컨텍스트로 프롬프트 렌더링
 * 3. Ollama로 전송 → 추론 결과 반환
 */

const { loadPromptPack, renderPromptTemplate } = require('./promptPacks');
const { getRecentSessions, getTodayCategorySummary, getSetting } = require('../db/database');

const OLLAMA_URL = 'http://localhost:11434/api/generate';
// 설치된 모델 우선순위: 실제 올라마에 있는 모델을 자동 감지해서 사용
const PREFERRED_MODELS = ['qwen2.5vl', 'qwen2.5', 'llama3', 'mistral', 'tinyllama', 'llama2', 'phi3'];

// ─── Ollama 연결 확인 ─────────────────────────────────────────────────────────

/**
 * Ollama가 실행 중인지 확인하고, 사용 가능한 모델을 반환한다.
 * @returns {string|null} 사용할 모델 이름, 또는 null (Ollama 없음)
 */
async function getAvailableModel() {
  try {
    const res = await fetch('http://localhost:11434/api/tags', { signal: AbortSignal.timeout(3000) });
    if (!res.ok) return null;
    const data = await res.json();
    const models = (data.models || []).map(m => m.name.split(':')[0]);

    // 선호 순서대로 사용 가능한 모델 찾기
    for (const preferred of PREFERRED_MODELS) {
      if (models.some(m => m.includes(preferred))) {
        return models.find(m => m.includes(preferred));
      }
    }
    // 아무거나 있으면 첫 번째 사용
    return models[0] || null;
  } catch {
    return null; // Ollama가 꺼져 있음
  }
}

// ─── 행동 데이터 → 텍스트 변환 ───────────────────────────────────────────────

/**
 * 최근 세션 로그를 프롬프트에 삽입할 수 있는 텍스트로 변환한다.
 * 예시 출력:
 *   - 09:00~09:30: github.com (코딩, 30분)
 *   - 09:30~09:45: youtube.com (엔터테인먼트, 15분)
 */
function formatActivitySummary(sessions) {
  if (!sessions || sessions.length === 0) {
    return '최근 1시간 활동 기록 없음';
  }

  const CAT_KR = {
    coding: '코딩', productivity: '생산성/문서', entertainment: '영상/엔터',
    shopping: '쇼핑', social: '소셜미디어', news: '뉴스', other: '기타 웹서핑',
  };

  // 최근 10개만 사용 (토큰 절약)
  const recent = sessions.slice(0, 10);

  return recent.map(s => {
    const start = new Date(s.start_time || s.startTime);
    const startStr = start.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
    const dur = Math.floor((s.duration || 0) / 60);
    const catKr = CAT_KR[s.category] || '기타';
    return `- ${startStr}: ${s.domain || s.url} (${catKr}, ${dur}분)`;
  }).join('\n');
}

/**
 * 카테고리별 통계를 텍스트로 변환한다.
 */
function formatCategoryBreakdown(categories) {
  if (!categories || categories.length === 0) return '활동 데이터 없음';

  const CAT_KR = {
    coding: '코딩/개발', productivity: '생산성/문서', entertainment: '영상/엔터',
    shopping: '쇼핑', social: '소셜미디어', news: '뉴스', other: '기타',
  };

  return categories.map(c => {
    const min = Math.floor((c.total_duration || 0) / 60);
    return `- ${CAT_KR[c.category] || c.category}: ${min}분`;
  }).join('\n');
}

/**
 * DB에 저장된 사용자 컨텍스트를 텍스트로 변환한다.
 * settings 테이블에서 user_context_{packId} 키로 저장된 JSON을 읽어온다.
 */
function formatUserContext(packId) {
  try {
    const raw = getSetting(`user_context_${packId}`);
    if (!raw) return '(사용자 설정된 컨텍스트 없음)';
    const ctx = JSON.parse(raw);
    return Object.entries(ctx)
      .filter(([, v]) => v && String(v).trim())
      .map(([k, v]) => `- ${k}: ${v}`)
      .join('\n');
  } catch {
    return '(컨텍스트 파싱 오류)';
  }
}

// ─── 메인 AI 추론 함수 ────────────────────────────────────────────────────────

/**
 * 현재 행동 데이터를 기반으로 Ollama AI에 추론을 요청한다.
 *
 * @param {string} packId - 사용할 프롬프트 팩 ID (기본값: 'default')
 * @returns {Object} { suggestion: string, model: string, packId: string, error?: string }
 */
async function getAISuggestion(packId = 'default') {
  // 1. Ollama 연결 확인
  const model = await getAvailableModel();
  if (!model) {
    return {
      suggestion: 'Ollama가 실행되지 않고 있습니다. 터미널에서 "ollama run llama3"를 실행해주세요.',
      model: null,
      packId,
      error: 'ollama_not_running',
    };
  }

  // 2. 프롬프트 팩 로드 (런타임 동적 로드 — 팩 파일만 바꾸면 앱 재시작 없이 반영)
  const pack = loadPromptPack(packId);
  if (!pack) {
    return {
      suggestion: `프롬프트 팩 '${packId}'를 찾을 수 없습니다.`,
      model,
      packId,
      error: 'pack_not_found',
    };
  }

  // 3. 행동 데이터 수집
  const sessions = getRecentSessions(20);
  const categories = getTodayCategorySummary();
  const activitySummary = formatActivitySummary(sessions);
  const categoryBreakdown = formatCategoryBreakdown(categories);
  const userContext = formatUserContext(packId);

  // 4. 프롬프트 템플릿 렌더링 (변수 치환)
  const prompt = renderPromptTemplate(pack.analysisPrompt, {
    activitySummary,
    categoryBreakdown,
    userContext,
  });

  // 5. 시스템 프롬프트 + 분석 프롬프트 결합
  const fullPrompt = `${pack.systemPrompt}\n\n${prompt}`;

  // 6. Ollama API 호출 (streaming 비활성화 — 간단한 단일 응답)
  try {
    console.log(`[AI] ${model} 모델로 추론 시작 (팩: ${packId})`);

    const res = await fetch(OLLAMA_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        prompt: fullPrompt,
        stream: false,
        options: {
          temperature: 0.7,  // 창의성과 일관성의 균형
          top_p: 0.9,
          num_predict: 200,  // 최대 200 토큰 (간결한 답변)
          stop: ['\n\n\n'],  // 과도한 출력 방지
        },
      }),
      signal: AbortSignal.timeout(10000), // 10초 타임아웃 (UI 블로킹 방지)
    });

    if (!res.ok) {
      throw new Error(`Ollama API 오류: ${res.status}`);
    }

    const data = await res.json();
    const suggestion = (data.response || '').trim();

    console.log(`[AI] 추론 완료: ${suggestion.substring(0, 50)}...`);

    return { suggestion, model, packId };
  } catch (err) {
    console.error('[AI] 추론 오류:', err.message);
    // 타임아웃은 별도 안내
    if (err.name === 'TimeoutError' || err.message.includes('abort')) {
      return {
        suggestion: 'AI 응답이 10초를 초과했습니다. tinyllama 같은 경량 모델을 추천해요 (ollama pull tinyllama).',
        model,
        packId,
        error: 'timeout',
      };
    }
    return {
      suggestion: `AI 추론 오류: ${err.message}`,
      model,
      packId,
      error: err.message,
    };
  }
}

/**
 * 카테고리 분석 전용 추론 (더 가벼운 버전).
 * 팝업의 카테고리 섹션에서 클릭 시 호출.
 */
async function getCategoryAnalysis(packId = 'default') {
  const model = await getAvailableModel();
  if (!model) return { analysis: 'Ollama 연결 필요', error: 'ollama_not_running' };

  const pack = loadPromptPack(packId);
  if (!pack) return { analysis: '팩 없음', error: 'pack_not_found' };

  const categories = getTodayCategorySummary();
  const categoryBreakdown = formatCategoryBreakdown(categories);

  const prompt = `${pack.systemPrompt}\n\n${renderPromptTemplate(pack.categoryAnalysisPrompt, { categoryBreakdown })}`;

  try {
    const res = await fetch(OLLAMA_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, prompt, stream: false, options: { temperature: 0.6, num_predict: 150 } }),
      signal: AbortSignal.timeout(20000),
    });
    const data = await res.json();
    return { analysis: data.response?.trim() || '분석 결과 없음', model, packId };
  } catch (err) {
    return { analysis: `오류: ${err.message}`, error: err.message };
  }
}

module.exports = { getAISuggestion, getCategoryAnalysis, getAvailableModel };
