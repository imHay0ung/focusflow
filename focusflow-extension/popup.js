/**
 * FocusFlow — Extension popup.js (v2)
 * 역할: Electron 로컬 서버(localhost:7777)에서 요약 데이터를 가져와 표시한다.
 *
 * 변경 이유:
 *   - 이전: chrome.storage.local에서만 읽어 Electron DB와 데이터가 달랐음
 *   - 현재: localhost:7777/summary 직접 호출 → Electron DB와 동일한 데이터 표시
 *   - Electron이 꺼진 경우만 chrome.storage.local 폴백 사용
 */

// ─── 상수 ────────────────────────────────────────────────────────────────────

const ELECTRON_SUMMARY_URL = 'http://localhost:7777/summary';
const REQUEST_TIMEOUT_MS   = 3000; // 3초 안에 응답 없으면 폴백

const CATEGORY_META = {
  coding:        { label: '코딩',   emoji: '💻', colorClass: 'cat-coding' },
  productivity:  { label: '생산성', emoji: '📝', colorClass: 'cat-productivity' },
  entertainment: { label: '엔터',   emoji: '🎬', colorClass: 'cat-entertainment' },
  shopping:      { label: '쇼핑',   emoji: '🛍️', colorClass: 'cat-shopping' },
  social:        { label: '소셜',   emoji: '💬', colorClass: 'cat-social' },
  news:          { label: '뉴스',   emoji: '📰', colorClass: 'cat-news' },
  other:         { label: '기타',   emoji: '🌐', colorClass: 'cat-other' },
};

// ─── 유틸리티 ─────────────────────────────────────────────────────────────────

function formatDuration(seconds) {
  if (!seconds || seconds < 0) return '0초';
  if (seconds < 60) return `${seconds}초`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}분`;
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return m > 0 ? `${h}시간 ${m}분` : `${h}시간`;
}

function todayStr() {
  return new Date().toISOString().split('T')[0];
}

// ─── 데이터 소스 ──────────────────────────────────────────────────────────────

/**
 * 1순위: Electron 서버(localhost:7777/summary)에서 가져온다.
 * Electron이 꺼진 경우 2순위로 chrome.storage.local 폴백을 사용한다.
 */
async function fetchSummaryData() {
  // ── 1순위: Electron 서버 ────────────────────────────────────────────────
  try {
    const res = await fetch(ELECTRON_SUMMARY_URL, {
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (res.ok) {
      const data = await res.json();
      // 서버 응답을 로컬 포맷으로 변환
      return {
        source: 'electron',
        categories: data.categories || [],
        sessions: data.recent || [],
      };
    }
  } catch {
    // Electron 서버가 꺼진 경우 → 폴백으로 진행
  }

  // ── 2순위: chrome.storage.local 폴백 ──────────────────────────────────
  const log = await new Promise(resolve => {
    chrome.storage.local.get(['sessionLog'], result => {
      resolve(result.sessionLog || []);
    });
  });

  const today = todayStr();
  const todayLog = log.filter(e => !e.date || e.date === today);

  // 카테고리별 집계
  const catMap = {};
  for (const e of todayLog) {
    const cat = e.category || 'other';
    if (!catMap[cat]) catMap[cat] = { category: cat, total_duration: 0, count: 0 };
    catMap[cat].total_duration += e.duration || 0;
    catMap[cat].count++;
  }
  const categories = Object.values(catMap).sort((a, b) => b.total_duration - a.total_duration);

  return {
    source: 'local',
    categories,
    sessions: [...todayLog].sort((a, b) => b.startTime - a.startTime).slice(0, 30),
  };
}

// ─── 렌더링 함수 ─────────────────────────────────────────────────────────────

function renderStatus(source) {
  const el = document.getElementById('dataSource');
  if (!el) return;
  if (source === 'electron') {
    el.innerHTML = '🟢 FocusFlow 앱 연결됨';
    el.style.color = '#34d399';
  } else {
    el.innerHTML = '🟡 앱 미연결 — 로컬 데이터 표시 중';
    el.style.color = '#fbbf24';
  }
}

function renderStats(categories, sessions) {
  const totalSec = categories.reduce((s, c) => s + (c.total_duration || 0), 0);
  const tabCount = sessions.length;
  const top = categories[0];

  document.getElementById('totalTabs').textContent = tabCount;
  document.getElementById('totalTime').textContent = formatDuration(totalSec);
  document.getElementById('topCategory').textContent = top
    ? (CATEGORY_META[top.category]?.emoji || '🌐')
    : '—';
}

function renderCategoryBars(categories) {
  const container = document.getElementById('categoryBars');
  if (!container) return;
  if (categories.length === 0) {
    container.innerHTML = '<div class="empty-state">아직 활동 없음</div>';
    return;
  }
  const maxTime = categories[0].total_duration || 1;
  container.innerHTML = categories.map(({ category, total_duration }) => {
    const meta = CATEGORY_META[category] || CATEGORY_META.other;
    const pct  = Math.round((total_duration / maxTime) * 100);
    return `
      <div class="category-item">
        <span class="category-emoji">${meta.emoji}</span>
        <span class="category-label">${meta.label}</span>
        <div class="category-bar-wrap">
          <div class="category-bar-fill ${meta.colorClass}" style="width:${pct}%"></div>
        </div>
        <span class="category-time">${formatDuration(total_duration)}</span>
      </div>`;
  }).join('');
}

function renderTabList(sessions) {
  const container = document.getElementById('tabList');
  if (!container) return;
  if (sessions.length === 0) {
    container.innerHTML = '<div class="empty-state">아직 기록된 탭이 없습니다.</div>';
    return;
  }
  container.innerHTML = sessions.slice(0, 20).map(e => {
    const meta = CATEGORY_META[e.category] || CATEGORY_META.other;
    const ts   = e.start_time || e.startTime;
    const time = ts ? new Date(ts).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' }) : '';
    const title  = e.title || e.domain || e.url;
    const domain = e.domain || '';
    const dur    = e.duration ?? 0;
    return `
      <div class="tab-item">
        <div class="tab-cat-dot ${meta.colorClass}"></div>
        <div class="tab-info">
          <div class="tab-title" title="${e.url || ''}">${title}</div>
          <div class="tab-meta">${domain} · ${time}</div>
        </div>
        <div class="tab-duration">${formatDuration(dur)}</div>
      </div>`;
  }).join('');
}

async function renderCurrentStatus() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const el = document.getElementById('currentStatus');
    if (!el) return;
    if (tab && tab.url && !tab.url.startsWith('chrome://')) {
      const url = tab.url.toLowerCase();
      let status = '🌐 웹 서핑 중';
      if (url.includes('youtube') || url.includes('netflix') || url.includes('twitch')) status = '🎬 영상 감상 중';
      else if (url.includes('github') || url.includes('stackoverflow') || url.includes('gitlab')) status = '💻 코딩 중';
      else if (url.includes('notion') || url.includes('docs.google')) status = '📝 문서 작업 중';
      else if (url.includes('coupang') || url.includes('shopping')) status = '🛍️ 쇼핑 중';
      else if (url.includes('twitter') || url.includes('instagram') || url.includes('x.com')) status = '💬 소셜 중';
      el.textContent = status;
    } else {
      el.textContent = '탭 없음';
    }
  } catch {
    const el = document.getElementById('currentStatus');
    if (el) el.textContent = '상태 불명';
  }
}

// ─── 메인 초기화 ─────────────────────────────────────────────────────────────

async function init() {
  const { source, categories, sessions } = await fetchSummaryData();

  renderStatus(source);
  renderStats(categories, sessions);
  renderCategoryBars(categories);
  renderTabList(sessions);
  await renderCurrentStatus();

  // ─── 버튼 이벤트 ─────────────────────────────────────────────────────────

  // JSON 내보내기
  const exportBtn = document.getElementById('exportBtn');
  if (exportBtn) {
    exportBtn.addEventListener('click', () => {
      const blob = new Blob([JSON.stringify({ categories, sessions }, null, 2)], { type: 'application/json' });
      const url  = URL.createObjectURL(blob);
      const a    = document.createElement('a');
      a.href     = url;
      a.download = `focusflow_${todayStr()}.json`;
      a.click();
      URL.revokeObjectURL(url);
    });
  }

  // 오늘 데이터 초기화
  const clearBtn = document.getElementById('clearBtn');
  if (clearBtn) {
    clearBtn.addEventListener('click', async () => {
      if (!confirm('오늘의 탭 기록을 모두 삭제할까요?')) return;
      const allLog = await new Promise(r =>
        chrome.storage.local.get(['sessionLog'], res => r(res.sessionLog || []))
      );
      const today    = todayStr();
      const filtered = allLog.filter(e => e.date && e.date !== today);
      await new Promise(r => chrome.storage.local.set({ sessionLog: filtered }, r));
      window.location.reload();
    });
  }
}

document.addEventListener('DOMContentLoaded', init);
