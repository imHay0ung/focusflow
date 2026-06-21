/**
 * FocusFlow — preload.js
 * 역할: Electron의 contextIsolation 보안 모델에서 메인 프로세스와 렌더러 프로세스 사이의
 *       안전한 브릿지 역할을 한다.
 * contextBridge.exposeInMainWorld를 통해 렌더러에서 window.focusflow.xxx() 형태로 사용 가능.
 */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('focusflow', {
  // 오늘 활동 요약 가져오기
  getSummary: () => ipcRenderer.invoke('get-summary'),

  // AI 추론 요청
  getAISuggestion: (packId) => ipcRenderer.invoke('get-ai-suggestion', { packId }),

  // 프롬프트 팩 관련
  savePromptPack: (pack) => ipcRenderer.invoke('save-prompt-pack', pack),
  listPromptPacks: () => ipcRenderer.invoke('list-prompt-packs'),

  // 뽀모도로
  startPomodoro: (minutes) => ipcRenderer.invoke('start-pomodoro', minutes),

  // 설정
  getSetting: (key) => ipcRenderer.invoke('get-setting', key),
  setSetting: (key, value) => ipcRenderer.invoke('set-setting', { key, value }),

  // 팝업 닫기
  closePopup: () => ipcRenderer.invoke('close-popup'),

  // 설정 창 열기
  openSettings: () => ipcRenderer.invoke('open-settings'),

  // 실시간 활동 업데이트 구독
  onActivityUpdate: (callback) => {
    ipcRenderer.on('activity-update', (_, data) => callback(data));
  },

  // ─── 트레이 이모지 선택 ───────────────────────────────────────────────────
  // 선택 가능한 이모지 목록과 현재 선택 가져오기
  getEmojiList: () => ipcRenderer.invoke('get-emoji-list'),
  // 이모지 변경 (null이면 카테고리 자동 이모지로 복원)
  setTrayEmoji: (emoji) => ipcRenderer.invoke('set-tray-emoji', emoji),
});
