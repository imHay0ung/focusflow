/**
 * FocusFlow — background.js (Service Worker)
 * 역할: 크롬 백그라운드에서 탭 이벤트를 감시하고 체류 시간을 측정하여 로컬에 저장한다.
 * 외부 서버 전송 절대 없음. chrome.storage.local 만 사용.
 */

// ─── 상수 ────────────────────────────────────────────────────────────────────

const ELECTRON_URL = 'http://localhost:7777/activity'; // Electron 앱과 통신하는 로컬 서버 주소
const MAX_SESSION_LOG = 500;                            // 저장할 최대 세션 로그 수

// 카테고리 분류 규칙: 도메인 키워드 → 카테고리
const CATEGORY_RULES = [
  { keywords: ['youtube.com', 'youtu.be', 'netflix.com', 'twitch.tv', 'vimeo.com', 'wavve.com', 'tving.com'], category: 'entertainment' },
  { keywords: ['github.com', 'stackoverflow.com', 'vscode.dev', 'gitlab.com', 'bitbucket.org', 'codepen.io', 'replit.com', 'npmjs.com'], category: 'coding' },
  { keywords: ['notion.so', 'docs.google.com', 'drive.google.com', 'confluence', 'obsidian.md', 'roamresearch.com'], category: 'productivity' },
  { keywords: ['coupang.com', 'musinsa.com', 'shopping.naver.com', 'amazon.com', '11st.co.kr', 'gmarket.co.kr', 'auction.co.kr'], category: 'shopping' },
  { keywords: ['twitter.com', 'x.com', 'instagram.com', 'facebook.com', 'threads.net', 'tiktok.com'], category: 'social' },
  { keywords: ['news', 'naver.com/news', 'yna.co.kr', 'chosun.com', 'joongang.co.kr', 'hani.co.kr'], category: 'news' },
];

// ─── 상태 (메모리) ────────────────────────────────────────────────────────────

let activeSession = {
  tabId: null,
  url: null,
  title: null,
  domain: null,
  startTime: null,
  category: 'other',
};

let isWindowFocused = true; // 크롬 창이 포커스 상태인지 여부

// ─── 유틸리티 함수 ────────────────────────────────────────────────────────────

/**
 * URL에서 도메인만 추출한다. (예: "https://github.com/foo" → "github.com")
 */
function extractDomain(url) {
  try {
    return new URL(url).hostname.replace('www.', '');
  } catch {
    return url;
  }
}

/**
 * 도메인을 보고 카테고리를 자동 분류한다.
 * 매칭되는 규칙이 없으면 'other' 반환.
 */
function classifyCategory(domain, url) {
  const target = (domain + url).toLowerCase();
  for (const rule of CATEGORY_RULES) {
    if (rule.keywords.some(kw => target.includes(kw))) {
      return rule.category;
    }
  }
  return 'other';
}

/**
 * chrome.storage.local에서 sessionLog 배열을 읽어온다.
 */
async function loadSessionLog() {
  return new Promise(resolve => {
    chrome.storage.local.get(['sessionLog'], result => {
      resolve(result.sessionLog || []);
    });
  });
}

/**
 * sessionLog 배열을 chrome.storage.local에 저장한다.
 * 최대 MAX_SESSION_LOG 개수를 초과하면 오래된 것부터 삭제.
 */
async function saveSessionLog(log) {
  // 로그가 너무 많아지면 오래된 항목 제거
  if (log.length > MAX_SESSION_LOG) {
    log = log.slice(log.length - MAX_SESSION_LOG);
  }
  return new Promise(resolve => {
    chrome.storage.local.set({ sessionLog: log }, resolve);
  });
}

/**
 * 활동 로그 하나를 sessionLog에 추가하고, Electron 앱에도 전송을 시도한다.
 * Electron이 꺼져 있어도 오류 없이 무시된다.
 */
async function recordActivity(entry) {
  if (!entry.url || entry.url.startsWith('chrome://') || entry.url.startsWith('chrome-extension://')) {
    return; // 크롬 내부 URL은 기록하지 않음
  }

  const log = await loadSessionLog();
  log.push(entry);
  await saveSessionLog(log);

  // Electron 로컬 서버로 전송 시도 (실패해도 괜찮음, 로컬 통신만)
  try {
    fetch(ELECTRON_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(entry),
    }).catch(() => {}); // Electron이 꺼져 있으면 조용히 무시
  } catch {}
}

// ─── 세션 관리 ────────────────────────────────────────────────────────────────

/**
 * 현재 활성 탭에 대한 세션을 시작한다.
 * startTime을 기록해두고, 나중에 세션 종료 시 체류 시간을 계산한다.
 */
function startSession(tabId, url, title) {
  activeSession = {
    tabId,
    url,
    title: title || '',
    domain: extractDomain(url),
    startTime: Date.now(),
    category: classifyCategory(extractDomain(url), url),
  };
}

/**
 * 현재 활성 세션을 종료하고 체류 시간을 계산하여 저장한다.
 * isWindowFocused가 false인 동안은 시간을 카운트하지 않았으므로 그대로 사용.
 */
async function endSession() {
  if (!activeSession.startTime || !activeSession.url) return;
  if (!isWindowFocused) return; // 포커스 없는 상태에서는 종료 처리 불필요

  const endTime = Date.now();
  const duration = Math.floor((endTime - activeSession.startTime) / 1000); // 초 단위

  if (duration < 2) return; // 2초 미만 체류는 노이즈로 간주하여 무시

  const entry = {
    tabId: activeSession.tabId,
    url: activeSession.url,
    title: activeSession.title,
    domain: activeSession.domain,
    category: activeSession.category,
    startTime: activeSession.startTime,
    endTime,
    duration, // 초
    date: new Date(activeSession.startTime).toISOString().split('T')[0], // YYYY-MM-DD
  };

  await recordActivity(entry);
  activeSession = { tabId: null, url: null, title: null, domain: null, startTime: null, category: 'other' };
}

// ─── 이벤트 리스너 ────────────────────────────────────────────────────────────

/**
 * 탭이 활성화될 때 (다른 탭으로 이동할 때) 호출.
 * 이전 탭의 세션을 종료하고 새 탭의 세션을 시작한다.
 */
chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  await endSession(); // 이전 탭 세션 종료

  if (!isWindowFocused) return;

  try {
    const tab = await chrome.tabs.get(tabId);
    if (tab.url) {
      startSession(tabId, tab.url, tab.title);
    }
  } catch {}
});

/**
 * 탭 URL이 바뀔 때 (같은 탭에서 다른 페이지로 이동) 호출.
 * 이전 URL 세션을 종료하고 새 URL 세션을 시작한다.
 */
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  // status가 'complete'일 때만 처리 (로딩 중간에 여러 번 호출되므로)
  if (changeInfo.status !== 'complete') return;
  if (!tab.active) return; // 현재 활성 탭이 아니면 무시

  await endSession();

  if (tab.url) {
    startSession(tabId, tab.url, tab.title);
  }
});

/**
 * 탭이 닫힐 때 체류 시간을 계산하여 저장한다.
 */
chrome.tabs.onRemoved.addListener(async (tabId) => {
  if (activeSession.tabId === tabId) {
    await endSession();
  }
});

/**
 * 크롬 창의 포커스가 바뀔 때 호출.
 * 크롬 밖으로 나가면 시간을 멈추고, 돌아오면 다시 시작.
 */
chrome.windows.onFocusChanged.addListener(async (windowId) => {
  if (windowId === chrome.windows.WINDOW_ID_NONE) {
    // 크롬 밖으로 포커스가 나갔다 → 현재 세션 일시 중단
    isWindowFocused = false;
    await endSession(); // 지금까지 체류 시간 저장
  } else {
    // 크롬으로 포커스가 돌아왔다 → 현재 활성 탭 세션 재개
    isWindowFocused = true;
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab && tab.url) {
        startSession(tab.id, tab.url, tab.title);
      }
    } catch {}
  }
});

/**
 * 알람: 30분마다 현재 세션 상태를 체크하고 알림을 보낸다.
 * (장시간 같은 카테고리 체류 감지)
 */
chrome.alarms.create('focusCheck', { periodInMinutes: 30 });

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== 'focusCheck') return;
  if (!activeSession.startTime) return;

  const elapsed = Math.floor((Date.now() - activeSession.startTime) / 1000 / 60); // 분

  // 30분 이상 같은 카테고리에 있으면 알림
  if (elapsed >= 30 && activeSession.category === 'entertainment') {
    chrome.notifications.create({
      type: 'basic',
      iconUrl: 'icons/icon48.png',
      title: 'FocusFlow 🧠',
      message: `유튜브/영상을 ${elapsed}분째 보고 있어요. 잠깐 쉬거나 할 일을 확인해볼까요?`,
    });
  }
});

// ─── 초기화 ───────────────────────────────────────────────────────────────────

/**
 * Service Worker가 시작될 때 현재 활성 탭으로 세션을 시작한다.
 * (브라우저 재시작 등의 경우)
 */
(async () => {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab && tab.url) {
      startSession(tab.id, tab.url, tab.title);
    }
  } catch {}
})();
