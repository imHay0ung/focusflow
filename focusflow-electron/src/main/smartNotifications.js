/**
 * FocusFlow — smartNotifications.js
 * 역할: 맥락 기반 스마트 알림 시스템을 담당한다.
 *
 * 구현된 기능:
 * 1. 맥락 기반 팝업: "아까 열어둔 과제 탭, 잊은 거 아니에요?"
 * 2. 웹서핑 기록 자동 정리 제안: "이 페이지들 저장할까요?"
 * 3. 방해 카테고리 감지: entertainment 30분 초과 시 개입
 * 4. 집중 필요 상황 감지 → 뽀모도로 제안
 *
 * 설계 원칙:
 * - Non-Intrusive: 너무 자주 알리지 않는다 (쿨다운 적용)
 * - Context-Aware: 단순 시간 기준이 아니라 실제 상황을 판단
 */

const { Notification } = require('electron');
const { getRecentSessions, getTodayCategoryTime, getTodayCategorySummary } = require('../db/database');

// ─── 알림 쿨다운 관리 ────────────────────────────────────────────────────────
// 같은 종류의 알림을 너무 자주 보내지 않기 위해 마지막 알림 시간을 기록한다.
const notificationCooldowns = {
  distraction: 0,       // 방해 카테고리 감지
  contextReminder: 0,   // 과제/작업 탭 리마인더
  sessionSummary: 0,    // 세션 종료 후 정리 제안
  pomodoroSuggest: 0,   // 뽀모도로 제안
};

const COOLDOWN_MS = {
  distraction: 30 * 60 * 1000,     // 30분에 한 번
  contextReminder: 60 * 60 * 1000, // 1시간에 한 번
  sessionSummary: 4 * 60 * 60 * 1000, // 4시간에 한 번
  pomodoroSuggest: 45 * 60 * 1000, // 45분에 한 번
};

/**
 * 쿨다운이 지났는지 확인하고, 지났으면 쿨다운을 리셋한다.
 */
function checkCooldown(type) {
  const now = Date.now();
  if (now - notificationCooldowns[type] >= COOLDOWN_MS[type]) {
    notificationCooldowns[type] = now;
    return true; // 알림 보낼 수 있음
  }
  return false; // 아직 쿨다운 중
}

// ─── 알림 헬퍼 ────────────────────────────────────────────────────────────────

/**
 * macOS 알림을 보낸다.
 * @param {string} title - 알림 제목
 * @param {string} body - 알림 내용
 * @param {Function} onClick - 알림 클릭 시 콜백 (선택)
 */
function sendNotification(title, body, onClick = null) {
  const notification = new Notification({ title, body });
  if (onClick) {
    notification.on('click', onClick);
  }
  notification.show();
  console.log(`[알림] ${title}: ${body.substring(0, 50)}`);
}

// ─── 알림 로직 ────────────────────────────────────────────────────────────────

/**
 * 1. 방해 카테고리 감지 알림
 * entertainment 카테고리 체류 시간이 30분을 초과하면 부드럽게 개입한다.
 * @param {string} currentCategory - 현재 사용자가 보고 있는 카테고리
 */
function checkDistractionAlert(currentCategory) {
  if (!['entertainment', 'shopping', 'social'].includes(currentCategory)) return;

  const entertainmentMin = Math.floor(getTodayCategoryTime('entertainment') / 60);
  const shoppingMin = Math.floor(getTodayCategoryTime('shopping') / 60);
  const socialMin = Math.floor(getTodayCategoryTime('social') / 60);
  const totalDistractionMin = entertainmentMin + shoppingMin + socialMin;

  if (totalDistractionMin < 30) return; // 30분 미만이면 조용히

  if (!checkCooldown('distraction')) return;

  const msgs = {
    entertainment: `유튜브/영상을 오늘 ${entertainmentMin}분 봤어요 👀\n잠깐 집중력을 되찾아볼까요?`,
    shopping: `쇼핑 탭을 ${shoppingMin}분 동안 열어뒀어요 🛍️\n필요한 게 있으면 장바구니에 담고 창 닫는 건 어떨까요?`,
    social: `소셜미디어에 ${socialMin}분을 썼어요 📱\n남은 오늘을 의미있게 쓸 수 있을 거예요!`,
  };

  sendNotification(
    'FocusFlow 👀',
    msgs[currentCategory] || `오늘 방해 요소에 ${totalDistractionMin}분을 사용했어요. 잠깐 집중해볼까요?`
  );
}

/**
 * 2. 맥락 기반 리마인더
 * productivity 탭(과제/문서 관련)을 열어두고 entertainment로 넘어간 경우 리마인드.
 * @param {string} currentCategory - 현재 카테고리
 * @param {Array} recentSessions - 최근 세션 배열
 */
function checkContextReminder(currentCategory, recentSessions) {
  // entertainment로 전환된 상황에서만 체크
  if (currentCategory !== 'entertainment' && currentCategory !== 'social') return;

  if (!checkCooldown('contextReminder')) return;

  // 최근 2시간 내 productivity 탭이 있었는지 확인
  const twoHoursAgo = Date.now() - 2 * 60 * 60 * 1000;
  const recentProductivity = recentSessions.filter(s =>
    s.category === 'productivity' &&
    (s.start_time || s.startTime) > twoHoursAgo
  );

  if (recentProductivity.length === 0) return;

  const latestProd = recentProductivity[0];
  const domain = latestProd.domain || '작업 탭';

  sendNotification(
    'FocusFlow 🧠 아까 열어둔 거 기억나요?',
    `${domain}에서 하던 작업이 있었어요.\n잠깐 집중력을 되찾아볼까요? 💪`
  );
}

/**
 * 3. 세션 정리 제안
 * 오늘 방문한 탭 중 '저장할 가치가 있어 보이는' 탭들을 정리하도록 제안한다.
 * productivity / coding 카테고리 탭이 많을 때만 제안.
 */
function checkSessionSummaryPrompt() {
  if (!checkCooldown('sessionSummary')) return;

  const sessions = getRecentSessions(50);
  const savableCategories = ['coding', 'productivity'];
  const savable = sessions.filter(s => savableCategories.includes(s.category));

  if (savable.length < 3) return; // 저장할 게 충분히 없으면 제안 안 함

  sendNotification(
    'FocusFlow 📚 오늘 방문한 탭 정리',
    `오늘 ${savable.length}개의 코딩/문서 탭을 열었어요.\n중요한 탭은 북마크에 저장해두면 어떨까요?`
  );
}

/**
 * 4. 뽀모도로 제안
 * 집중이 필요한 상황을 감지해서 뽀모도로를 제안한다.
 * - 최근 1시간에 productivity/coding 탭이 있었지만 지금 딴짓 중인 경우
 * - 탭 전환이 너무 잦은 경우 (ADHD 패턴 감지)
 * @param {Function} startPomodoroCallback - 뽀모도로 시작 함수
 */
function checkPomodoroSuggestion(currentCategory, recentSessions, startPomodoroCallback) {
  if (!checkCooldown('pomodoroSuggest')) return;

  // 탭 전환 빈도 계산 (최근 30분 내 전환 횟수)
  const thirtyMinAgo = Date.now() - 30 * 60 * 1000;
  const recentSwitches = recentSessions.filter(s => (s.start_time || s.startTime) > thirtyMinAgo);

  // 30분 내 10번 이상 탭 전환 = 집중 못하는 패턴
  const isTooScattered = recentSwitches.length >= 10;

  // productivity/coding 작업이 있었는데 지금 딴짓 중
  const hasWorkPending = recentSessions.some(s =>
    ['coding', 'productivity'].includes(s.category) &&
    (s.start_time || s.startTime) > Date.now() - 60 * 60 * 1000
  );

  const isCurrentlyDistracted = ['entertainment', 'shopping', 'social'].includes(currentCategory);

  if (!(isTooScattered || (hasWorkPending && isCurrentlyDistracted))) return;

  const reason = isTooScattered
    ? `최근 30분간 탭을 ${recentSwitches.length}번 전환했어요.`
    : '아까 하던 작업이 있었는데 잠시 다른 곳에 있네요.';

  const notification = new Notification({
    title: 'FocusFlow ⏱ 집중 모드를 시작해볼까요?',
    body: `${reason}\n25분 뽀모도로 타이머를 시작할까요?`,
    actions: [{ type: 'button', text: '▶️ 시작' }],
  });

  notification.on('action', () => {
    if (startPomodoroCallback) startPomodoroCallback(25);
  });

  notification.show();
}

// ─── 메인 체크 함수 ───────────────────────────────────────────────────────────

/**
 * 모든 스마트 알림 조건을 한 번에 체크한다.
 * Electron 메인 프로세스에서 주기적으로 호출 (예: 5분마다).
 * @param {string} currentCategory - 현재 사용자 활동 카테고리
 * @param {Function} startPomodoroCallback - 뽀모도로 시작 함수
 */
function runSmartNotificationCheck(currentCategory, startPomodoroCallback) {
  try {
    const recentSessions = getRecentSessions(50);

    checkDistractionAlert(currentCategory);
    checkContextReminder(currentCategory, recentSessions);
    checkPomodoroSuggestion(currentCategory, recentSessions, startPomodoroCallback);

    // 세션 정리 제안은 저녁 시간대에만 (오후 6시 이후)
    const hour = new Date().getHours();
    if (hour >= 18) {
      checkSessionSummaryPrompt();
    }
  } catch (err) {
    console.error('[알림] 스마트 알림 체크 오류:', err.message);
  }
}

module.exports = { runSmartNotificationCheck, sendNotification };
