/**
 * FocusFlow — server.js
 * 역할: localhost:7777에서 HTTP 서버를 실행한다.
 * Chrome Extension과 통신하는 유일한 인터페이스.
 * 모든 통신은 localhost 루프백만 사용하며 외부 네트워크에는 절대 노출되지 않는다.
 */

const express = require('express');
const { insertSession, getTodayCategorySummary, getRecentSessions } = require('../db/database');

const PORT = 7777;
const app = express();

// JSON 바디 파싱 미들웨어
app.use(express.json());

// ─── CORS: localhost에서만 허용 ────────────────────────────────────────────────
app.use((req, res, next) => {
  const origin = req.headers.origin || '';
  // chrome-extension:// 또는 localhost만 허용
  if (origin.startsWith('chrome-extension://') || origin.includes('localhost') || !origin) {
    res.setHeader('Access-Control-Allow-Origin', origin || '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(200);
  next();
});

// ─── 라우트 ───────────────────────────────────────────────────────────────────

/**
 * POST /activity
 * Chrome Extension이 탭 활동 데이터를 전송할 때 호출.
 * 받은 데이터를 SQLite DB에 저장한다.
 */
app.post('/activity', (req, res) => {
  try {
    const entry = req.body;

    // 필수 필드 검증
    if (!entry.url || !entry.startTime) {
      return res.status(400).json({ error: 'url과 startTime은 필수입니다' });
    }

    // chrome:// 내부 URL 필터링
    if (entry.url.startsWith('chrome://') || entry.url.startsWith('chrome-extension://')) {
      return res.json({ ok: true, skipped: true });
    }

    insertSession(entry);
    console.log(`[서버] 활동 저장: ${entry.domain} (${entry.duration}초, ${entry.category})`);

    // Electron 메인 프로세스로 알림 (상태 업데이트용)
    if (global.mainWindow || global.tray) {
      // 이벤트 방식으로 메인에 전달
      if (global.onActivityReceived) {
        global.onActivityReceived(entry);
      }
    }

    res.json({ ok: true });
  } catch (err) {
    console.error('[서버] /activity 오류:', err);
    res.status(500).json({ error: err.message });
  }
});

/**
 * GET /summary
 * 오늘 하루의 카테고리별 집계 및 최근 탭 목록을 반환한다.
 * Electron UI에서 사용.
 */
app.get('/summary', (req, res) => {
  try {
    const categories = getTodayCategorySummary();
    const recent = getRecentSessions(30);
    res.json({ categories, recent, timestamp: Date.now() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * POST /prompt
 * 사용자 커스텀 프롬프트(컨텍스트)를 저장한다.
 * Phase 3 AI 연동에서 사용.
 */
app.post('/prompt', (req, res) => {
  try {
    const { setSetting } = require('../db/database');
    const { packId, content } = req.body;
    if (!packId || !content) {
      return res.status(400).json({ error: 'packId와 content가 필요합니다' });
    }
    setSetting(`prompt_pack_${packId}`, JSON.stringify(content));
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * GET /health
 * 앱이 살아있는지 확인하는 헬스체크 엔드포인트.
 */
app.get('/health', (req, res) => {
  res.json({ ok: true, version: '1.0.0', uptime: process.uptime() });
});

// ─── 서버 시작 ────────────────────────────────────────────────────────────────

let serverInstance = null;

function startServer() {
  serverInstance = app.listen(PORT, '127.0.0.1', () => {
    console.log(`[서버] FocusFlow 로컬 서버 시작: http://localhost:${PORT}`);
    console.log('[서버] 외부 네트워크에는 노출되지 않습니다 (127.0.0.1 바인딩)');
  });

  serverInstance.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.log(`[서버] 포트 ${PORT}가 이미 사용 중. 기존 서버를 활용합니다.`);
    } else {
      console.error('[서버] 오류:', err);
    }
  });

  return serverInstance;
}

function stopServer() {
  if (serverInstance) {
    serverInstance.close();
    serverInstance = null;
  }
}

module.exports = { startServer, stopServer };
