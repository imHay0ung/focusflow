/**
 * FocusFlow — main/index.js (Electron 메인 프로세스)
 * 역할: macOS 메뉴바 트레이 아이콘을 생성하고, 팝업 윈도우를 관리한다.
 *       HTTP 서버를 시작하고, SQLite DB를 초기화한다.
 *       Phase 4의 뽀모도로 타이머도 이 파일에서 제어한다.
 */

const { app, BrowserWindow, Tray, Menu, nativeImage, ipcMain, Notification, shell, globalShortcut, screen } = require('electron');
const path = require('path');
const { initDB, getTodayCategorySummary, getRecentSessions, getTodayCategoryTime, getSetting, setSetting, insertSession } = require('../db/database');
const { startServer, stopServer } = require('./server');
const { runSmartNotificationCheck } = require('./smartNotifications');

// ─── 전역 변수 ────────────────────────────────────────────────────────────────
let tray = null;         // 트레이 아이콘 인스턴스
let popupWindow = null;  // 팝업 윈도우 인스턴스
let currentCategory = 'other';        // 현재 감지된 활동 카테고리
let currentDomain = '';               // 현재 활성 도메인
let isDevMode = process.argv.includes('--dev');

// ─── 카테고리 → 이모티콘 매핑 ─────────────────────────────────────────────────
const TRAY_ICONS = {
  coding:        '💻',
  productivity:  '📝',
  entertainment: '🎬',
  shopping:      '🛍️',
  social:        '💬',
  news:          '📰',
  other:         '🌐',
  away:          '😴',
};

// ─── 사용자 선택 가능한 트레이 이모지 목록 ────────────────────────────────────
const SELECTABLE_EMOJIS = [
  '🧠', '🎯', '⚡', '🚀', '💡', '🔥', '✨', '🌟',
  '🦄', '🐙', '🍀', '🌈', '🎸', '☕', '🍎', '🎮',
];
let customTrayEmoji = null; // null이면 카테고리 자동 이모지 사용

// ─── Dock 아이콘 숨기기 (메뉴바 전용 앱) ──────────────────────────────────────
app.dock?.hide();

// ─── 앱 준비 ─────────────────────────────────────────────────────────────────
app.whenReady().then(() => {
  initDB();

  // 저장된 커스텀 이모지 복원
  const savedEmoji = getSetting('tray_emoji');
  if (savedEmoji && SELECTABLE_EMOJIS.includes(savedEmoji)) {
    customTrayEmoji = savedEmoji;
  }

  setupTray();
  startServer();
  setupIPCHandlers();
  setupActivityCallback();
  setupNativeMonitoring(); // Extension 없이도 활동 감지
  setupGlobalShortcuts();  // 메뉴바가 숨겨져도 단축키로 팝업 열기

  // 첫 실행 여부 확인 → 온보딩 창 표시
  if (!getSetting('onboarded')) {
    setTimeout(() => {
      openOnboardingWindow();
      setSetting('onboarded', '1');
    }, 800);
  }

  // 30분마다 장시간 체류 감지
  setInterval(checkLongSession, 30 * 60 * 1000);

  // 5분마다 스마트 알림 체크 (Phase 4)
  setInterval(() => {
    runSmartNotificationCheck(currentCategory, startPomodoro);
  }, 5 * 60 * 1000);
});

app.on('window-all-closed', (e) => {
  // 팝업이 닫혀도 앱은 트레이에서 계속 실행
  e.preventDefault();
});

app.on('before-quit', () => {
  globalShortcut.unregisterAll();
  stopServer();
});

// ─── 트레이 설정 ──────────────────────────────────────────────────────────────

/**
 * macOS 트레이용 최소 유효 PNG를 생성한다.
 * nativeImage.createEmpty()는 일부 macOS 버전에서 거부되므로
 * 실제 16x16 투명 PNG 바이트를 직접 넣는다.
 */
function createTrayIcon() {
  // 16x16 투명 PNG (Base64) — 메뉴바에 자리를 잡기 위한 최소 이미지
  const TRANSPARENT_16x16_PNG = 'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAABmJLR0QA/wD/AP+gvaeTAAAADUlEQVQ4jWNgYGBgAAAABQABpfZFQAAAAABJRU5ErkJggg==';
  const buf = Buffer.from(TRANSPARENT_16x16_PNG, 'base64');
  const img = nativeImage.createFromBuffer(buf);
  img.setTemplateImage(true); // macOS 다크/라이트 모드 자동 대응
  return img;
}

/**
 * macOS 상단 메뉴바에 트레이 아이콘을 생성한다.
 * 실제 PNG 이미지 + setTitle()로 이모티콘 텍스트를 옆에 표시.
 */
function setupTray() {
  const icon = createTrayIcon();
  tray = new Tray(icon);
  tray.setToolTip('FocusFlow — 집중력 관리');

  // 클릭 시 팝업 토글
  tray.on('click', () => {
    togglePopup();
  });

  updateTrayTitle('other');
  updateContextMenu();
}

/**
 * 트레이 타이틀(이모티콘)을 현재 카테고리에 맞게 업데이트한다.
 * customTrayEmoji가 설정된 경우 항상 그 이모지를 고정으로 표시.
 */
function updateTrayTitle(category) {
  if (customTrayEmoji) {
    tray?.setTitle(customTrayEmoji);
  } else {
    const icon = TRAY_ICONS[category] || '🌐';
    tray?.setTitle(icon);
  }
}

/**
 * 트레이 우클릭 컨텍스트 메뉴를 업데이트한다.
 */
function updateContextMenu() {
  const menu = Menu.buildFromTemplate([
    {
      label: `현재 상태: ${TRAY_ICONS[currentCategory]} ${currentDomain || '없음'}`,
      enabled: false,
    },
    { type: 'separator' },
    {
      label: '📊 오늘 활동 보기',
      click: () => togglePopup(),
    },
    {
      label: '⚙️ 설정 & 프롬프트 팩',
      click: () => openSettingsWindow(),
    },
    {
      label: '⏱ 뽀모도로 시작 (25분)',
      click: () => startPomodoro(),
    },
    { type: 'separator' },
    {
      label: '종료',
      click: () => {
        stopServer();
        app.exit(0);
      },
    },
  ]);
  tray?.setContextMenu(menu);
}

// ─── 팝업 윈도우 ──────────────────────────────────────────────────────────────

/**
 * 팝업 윈도우를 열거나 닫는다 (토글).
 * 트레이 아이콘 클릭 시 호출.
 */
function togglePopup() {
  if (popupWindow && !popupWindow.isDestroyed()) {
    popupWindow.hide();
    popupWindow.destroy();
    popupWindow = null;
    return;
  }
  openPopup();
}

/**
 * 메인 대시보드 팝업 윈도우를 생성하고 트레이 아이콘 근처에 위치시킨다.
 */
function openPopup() {
  const { width: screenW } = screen.getPrimaryDisplay().workAreaSize;

  popupWindow = new BrowserWindow({
    width: 340,
    height: 520,
    show: false,
    frame: false,              // 기본 창 틀 없음 (커스텀 UI)
    resizable: false,
    alwaysOnTop: true,         // 항상 위에 표시
    skipTaskbar: true,         // Dock에 표시 안 함
    transparent: true,         // 배경 투명 (border-radius 살리기)
    hasShadow: true,           // macOS 네이티브 그림자
    vibrancy: 'popover',       // macOS 반투명 팝오버 효과
    visualEffectState: 'active',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, '../renderer/preload.js'),
    },
  });

  // 트레이 아이콘이 있는 오른쪽 상단에 팝업 배치
  const trayBounds = tray.getBounds();
  const x = Math.round(trayBounds.x + trayBounds.width / 2 - 190);
  const y = trayBounds.y + trayBounds.height + 4;
  popupWindow.setPosition(x, Math.max(y, 0));

  popupWindow.loadFile(path.join(__dirname, '../renderer/popup.html'));

  popupWindow.once('ready-to-show', () => {
    popupWindow.show();
  });

  // 포커스를 잃으면 팝업 닫기
  popupWindow.on('blur', () => {
    if (popupWindow && !popupWindow.isDestroyed()) {
      popupWindow.destroy();
      popupWindow = null;
    }
  });
}

/**
 * 설정 & 프롬프트 팩 편집 윈도우를 연다.
 */
function openSettingsWindow() {
  const win = new BrowserWindow({
    width: 600,
    height: 700,
    title: 'FocusFlow 설정',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, '../renderer/preload.js'),
    },
  });
  win.loadFile(path.join(__dirname, '../renderer/settings.html'));
}

// ─── 활동 콜백 ────────────────────────────────────────────────────────────────

/**
 * Chrome Extension에서 데이터가 도착하면 트레이 아이콘과 상태를 업데이트한다.
 * server.js에서 global.onActivityReceived를 통해 호출된다.
 */
function setupActivityCallback() {
  global.onActivityReceived = (entry) => {
    currentCategory = entry.category || 'other';
    currentDomain = entry.domain || '';
    updateTrayTitle(currentCategory);
    updateContextMenu();

    // 팝업이 열려 있으면 데이터 갱신
    if (popupWindow && !popupWindow.isDestroyed()) {
      popupWindow.webContents.send('activity-update', entry);
    }
  };
}

// ─── 네이티브 활동 모니터링 (Extension 없이도 동작) ────────────────────────────

/**
 * Electron이 직접 활성 앱/창 정보를 주기적으로 체크한다.
 * Chrome Extension 없이도 기본 활동 현황을 파악할 수 있게 한다.
 *
 * 방식: 5초마다 screen.getAllDisplays() + child_process로 맥OS 활성 앱 확인
 * 단, URL 수준의 세부 추적은 Extension만 가능하므로 "앱 수준" 기록만 남긴다.
 */
function setupNativeMonitoring() {
  const { exec } = require('child_process');

  let nativeSession = null; // 현재 진행 중인 앱 세션

  // macOS 전용: 현재 포커스된 앱 이름을 가져온다
  function getActiveApp(callback) {
    exec(
      `osascript -e 'tell application "System Events" to get name of first application process whose frontmost is true'`,
      { timeout: 2000 },
      (err, stdout) => {
        callback(err ? null : stdout.trim());
      }
    );
  }

  // 앱 이름으로 카테고리 추정
  function classifyApp(appName) {
    if (!appName) return 'other';
    const n = appName.toLowerCase();
    if (['xcode', 'vscode', 'cursor', 'intellij', 'pycharm', 'terminal', 'iterm', 'warp'].some(k => n.includes(k))) return 'coding';
    if (['notion', 'word', 'pages', 'keynote', 'excel', 'numbers', 'slack', 'teams'].some(k => n.includes(k))) return 'productivity';
    if (['youtube', 'netflix', 'vlc', 'iina', 'quicktime'].some(k => n.includes(k))) return 'entertainment';
    if (['chrome', 'safari', 'firefox', 'arc', 'edge', 'brave'].some(k => n.includes(k))) return 'other'; // 브라우저는 Extension이 처리
    return 'other';
  }

  let lastApp = null;
  let sessionStart = Date.now();

  setInterval(() => {
    getActiveApp((appName) => {
      if (!appName) return;

      // 앱이 바뀌었으면 이전 세션 종료 후 새 세션 시작
      if (appName !== lastApp) {
        if (lastApp && lastApp !== 'Google Chrome' && lastApp !== 'Safari' &&
            lastApp !== 'Firefox' && lastApp !== 'Arc') {
          // 브라우저가 아닌 앱만 네이티브 기록 (브라우저는 Extension이 처리)
          const duration = Math.floor((Date.now() - sessionStart) / 1000);
          if (duration >= 5) { // 5초 이상만 기록
            const category = classifyApp(lastApp);
            const now = Date.now();
            insertSession({
              tabId: null,
              url: `app://${lastApp}`,
              title: lastApp,
              domain: lastApp,
              category,
              startTime: sessionStart,
              endTime: now,
              duration,
              date: new Date(sessionStart).toISOString().split('T')[0],
            });

            // 트레이/팝업 업데이트 (코딩 앱 전환 시 즉시 반영)
            if (category !== 'other') {
              currentCategory = category;
              currentDomain = appName;
              updateTrayTitle(category);
              if (popupWindow && !popupWindow.isDestroyed()) {
                popupWindow.webContents.send('activity-update', { category, domain: appName });
              }
            }
          }
        }
        lastApp = appName;
        sessionStart = Date.now();
      }
    });
  }, 5000); // 5초마다 체크

  console.log('[모니터링] 네이티브 앱 모니터링 시작 (Extension 보조용)');
}

// ─── IPC 핸들러 ───────────────────────────────────────────────────────────────

/**
 * Renderer 프로세스(팝업/설정 창)의 요청을 처리한다.
 * contextIsolation + preload를 통해 안전하게 통신.
 */
function setupIPCHandlers() {
  // 오늘 요약 데이터 요청
  ipcMain.handle('get-summary', () => {
    return {
      categories: getTodayCategorySummary(),
      recent: getRecentSessions(30),
      currentCategory,
      currentDomain,
    };
  });

  // 뽀모도로 시작 요청
  ipcMain.handle('start-pomodoro', (_, minutes) => {
    startPomodoro(minutes);
    return { ok: true };
  });

  // AI 추론 요청 (Phase 3)
  ipcMain.handle('get-ai-suggestion', async (_, { packId }) => {
    const { getAISuggestion } = require('../ai/ollama');
    return await getAISuggestion(packId);
  });

  // 프롬프트 팩 저장
  ipcMain.handle('save-prompt-pack', (_, pack) => {
    const { savePromptPack } = require('../ai/promptPacks');
    savePromptPack(pack);
    return { ok: true };
  });

  // 프롬프트 팩 목록 조회
  ipcMain.handle('list-prompt-packs', () => {
    const { listPromptPacks } = require('../ai/promptPacks');
    return listPromptPacks();
  });

  // 설정 저장/조회
  ipcMain.handle('get-setting', (_, key) => {
    const { getSetting } = require('../db/database');
    return getSetting(key);
  });

  ipcMain.handle('set-setting', (_, { key, value }) => {
    const { setSetting } = require('../db/database');
    setSetting(key, value);
    return { ok: true };
  });

  // 팝업 닫기
  ipcMain.handle('close-popup', () => {
    if (popupWindow && !popupWindow.isDestroyed()) {
      popupWindow.destroy();
      popupWindow = null;
    }
  });

  // 설정 창 열기 (팝업 안의 버튼에서 호출)
  ipcMain.handle('open-settings', () => {
    openSettingsWindow();
  });

  // ─── 이모지 선택 관련 IPC ──────────────────────────────────────────────────

  // 선택 가능한 이모지 목록 반환
  ipcMain.handle('get-emoji-list', () => {
    return {
      emojis: SELECTABLE_EMOJIS,
      current: customTrayEmoji,
    };
  });

  // 트레이 이모지 변경
  ipcMain.handle('set-tray-emoji', (_, emoji) => {
    if (emoji === null) {
      // null → 카테고리 자동 이모지로 복원
      customTrayEmoji = null;
      setSetting('tray_emoji', '');
    } else if (SELECTABLE_EMOJIS.includes(emoji)) {
      customTrayEmoji = emoji;
      setSetting('tray_emoji', emoji);
    }
    updateTrayTitle(currentCategory);
    return { ok: true, current: customTrayEmoji };
  });
}

// ─── 뽀모도로 타이머 ──────────────────────────────────────────────────────────

let pomodoroTimer = null;
let pomodoroEnd = null;

/**
 * 뽀모도로 타이머를 시작한다.
 * @param {number} minutes - 집중 시간 (기본 25분)
 */
function startPomodoro(minutes = 25) {
  if (pomodoroTimer) {
    clearTimeout(pomodoroTimer);
  }

  pomodoroEnd = Date.now() + minutes * 60 * 1000;
  tray.setTitle(` ⏱ ${minutes}:00`);

  // 1분마다 트레이 타이틀 업데이트
  const tickInterval = setInterval(() => {
    const remaining = Math.max(0, pomodoroEnd - Date.now());
    const m = Math.floor(remaining / 60000);
    const s = Math.floor((remaining % 60000) / 1000);
    tray.setTitle(` ⏱ ${m}:${String(s).padStart(2, '0')}`);
    if (remaining <= 0) {
      clearInterval(tickInterval);
    }
  }, 1000);

  // 타이머 종료 시 알림
  pomodoroTimer = setTimeout(() => {
    clearInterval(tickInterval);
    updateTrayTitle(currentCategory);

    new Notification({
      title: 'FocusFlow 🧠 뽀모도로 완료!',
      body: `${minutes}분 집중 완료! 5분 휴식을 취하세요.`,
      sound: 'Glass',
    }).show();

    pomodoroTimer = null;
    pomodoroEnd = null;
  }, minutes * 60 * 1000);

  new Notification({
    title: 'FocusFlow ⏱ 뽀모도로 시작',
    body: `${minutes}분 집중 타이머가 시작되었습니다. 화이팅!`,
  }).show();
}

// ─── 글로벌 단축키 ────────────────────────────────────────────────────────────

/**
 * 전역 단축키를 등록한다.
 * 메뉴바 아이콘이 꽉 차서 숨겨진 경우에도 팝업을 열 수 있다.
 *
 * 단축키:
 *   Cmd+Shift+F  → FocusFlow 팝업 토글 (F = Focus)
 *   Cmd+Shift+P  → 뽀모도로 25분 즉시 시작
 */
function setupGlobalShortcuts() {
  // 팝업 토글: Cmd+Shift+F
  const popupOk = globalShortcut.register('CommandOrControl+Shift+F', () => {
    togglePopup();
  });
  if (!popupOk) {
    console.warn('[단축키] Cmd+Shift+F 등록 실패 — 다른 앱이 이미 사용 중');
  } else {
    console.log('[단축키] Cmd+Shift+F → FocusFlow 팝업 토글');
  }

  // 뽀모도로 즉시 시작: Cmd+Shift+P
  const pomoOk = globalShortcut.register('CommandOrControl+Shift+P', () => {
    startPomodoro(25);
    // 팝업이 열려있으면 뽀모도로 탭으로 이동
    if (popupWindow && !popupWindow.isDestroyed()) {
      popupWindow.webContents.executeJavaScript(`
        document.querySelector('[data-tab="pomodoro"]')?.click();
      `);
    }
  });
  if (pomoOk) console.log('[단축키] Cmd+Shift+P → 뽀모도로 25분 시작');
}

// ─── 온보딩 창 ────────────────────────────────────────────────────────────────

/**
 * 첫 실행 시 "이렇게 사용하세요" 온보딩 창을 표시한다.
 * 메뉴바가 꽉 찬 경우 어떻게 해야 하는지도 안내한다.
 */
function openOnboardingWindow() {
  const win = new BrowserWindow({
    width: 480,
    height: 560,
    resizable: false,
    center: true,
    title: 'FocusFlow 시작하기',
    titleBarStyle: 'hiddenInset',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, '../renderer/preload.js'),
    },
  });

  win.loadFile(path.join(__dirname, '../renderer/onboarding.html'));
}

// ─── 장시간 체류 감지 ─────────────────────────────────────────────────────────

/**
 * 30분마다 실행되며 entertainment 카테고리에 장시간 체류 시 알림을 보낸다.
 */
function checkLongSession() {
  const entertainmentTime = getTodayCategoryTime('entertainment');
  if (entertainmentTime > 30 * 60) { // 30분 초과
    const min = Math.floor(entertainmentTime / 60);
    new Notification({
      title: 'FocusFlow 👀',
      body: `오늘 영상/엔터테인먼트에 ${min}분을 사용했어요. 잠깐 할 일을 확인해볼까요?`,
    }).show();
  }
}
