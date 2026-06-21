/**
 * FocusFlow — database.js
 * 역할: SQLite 데이터베이스를 초기화하고, 탭 활동 로그를 저장/조회하는 함수들을 제공한다.
 * better-sqlite3 라이브러리를 사용해 동기적으로 DB를 조작한다 (Electron 메인 프로세스에서 안전).
 * 모든 데이터는 macOS 앱 데이터 경로(~/Library/Application Support/FocusFlow)에 저장된다.
 */

const path = require('path');
const os = require('os');
const fs = require('fs');

// DB 파일 경로: 홈 디렉터리 아래 .focusflow/에 저장
const DB_DIR = path.join(os.homedir(), '.focusflow');
const DB_PATH = path.join(DB_DIR, 'data.db');

// DB 디렉터리가 없으면 생성
if (!fs.existsSync(DB_DIR)) {
  fs.mkdirSync(DB_DIR, { recursive: true });
}

let db;

/**
 * DB를 초기화한다.
 * better-sqlite3가 없는 환경에서는 메모리 기반 폴백 모드로 작동.
 */
function initDB() {
  try {
    const Database = require('better-sqlite3');
    db = new Database(DB_PATH);

    // WAL 모드: 읽기/쓰기 성능 향상 (Write-Ahead Logging)
    db.pragma('journal_mode = WAL');

    // ─── 테이블 생성 ───────────────────────────────────────────────────────────

    // 탭 활동 로그 테이블
    db.exec(`
      CREATE TABLE IF NOT EXISTS tab_sessions (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        tab_id      INTEGER,
        url         TEXT NOT NULL,
        title       TEXT,
        domain      TEXT,
        category    TEXT DEFAULT 'other',
        start_time  INTEGER NOT NULL,  -- Unix timestamp (ms)
        end_time    INTEGER,
        duration    INTEGER DEFAULT 0, -- 초 단위
        date        TEXT,              -- YYYY-MM-DD (빠른 날짜별 조회용)
        created_at  INTEGER DEFAULT (strftime('%s', 'now') * 1000)
      );
    `);

    // 인덱스: 날짜별, 카테고리별 조회 최적화
    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_date     ON tab_sessions(date);
      CREATE INDEX IF NOT EXISTS idx_category ON tab_sessions(category);
      CREATE INDEX IF NOT EXISTS idx_domain   ON tab_sessions(domain);
    `);

    // 사용자 설정 테이블 (Phase 3에서 활용)
    db.exec(`
      CREATE TABLE IF NOT EXISTS settings (
        key   TEXT PRIMARY KEY,
        value TEXT
      );
    `);

    console.log('[DB] SQLite 초기화 완료:', DB_PATH);
  } catch (err) {
    // better-sqlite3가 설치되지 않은 경우: 인메모리 폴백
    console.warn('[DB] better-sqlite3 없음, 메모리 모드로 실행:', err.message);
    db = null;
  }
}

// ─── 탭 세션 저장 ─────────────────────────────────────────────────────────────

/**
 * 탭 활동 데이터를 DB에 저장한다.
 * @param {Object} entry - { url, title, domain, category, startTime, endTime, duration, date }
 */
function insertSession(entry) {
  // ─── 입력 검증 (필수 필드 확인) ───────────────────────────────────────────
  if (!entry || typeof entry !== 'object') return;
  if (!entry.url || typeof entry.url !== 'string') return;
  if (!entry.startTime || typeof entry.startTime !== 'number') return;

  // 안전한 기본값 채우기
  const safe = {
    tabId:     entry.tabId     ?? null,
    url:       entry.url,
    title:     (entry.title    || '').slice(0, 500),   // 과도한 길이 방지
    domain:    (entry.domain   || '').slice(0, 200),
    category:  ['coding','productivity','entertainment','shopping','social','news','other']
                 .includes(entry.category) ? entry.category : 'other',
    startTime: entry.startTime,
    endTime:   entry.endTime   ?? entry.startTime,
    duration:  (typeof entry.duration === 'number' && entry.duration >= 0) ? Math.min(entry.duration, 86400) : 0,
    date:      entry.date      || new Date(entry.startTime).toISOString().split('T')[0],
  };

  if (!db) {
    // 폴백: 메모리에 보관 (재시작 시 사라짐)
    inMemoryLog.push(safe);
    return;
  }

  const stmt = db.prepare(`
    INSERT INTO tab_sessions (tab_id, url, title, domain, category, start_time, end_time, duration, date)
    VALUES (@tabId, @url, @title, @domain, @category, @startTime, @endTime, @duration, @date)
  `);
  stmt.run(safe);
}

// ─── 조회 ─────────────────────────────────────────────────────────────────────

/**
 * 특정 날짜의 모든 탭 세션을 반환한다.
 * @param {string} date - YYYY-MM-DD 형식
 */
function getSessionsByDate(date) {
  if (!db) return inMemoryLog.filter(e => e.date === date);
  return db.prepare('SELECT * FROM tab_sessions WHERE date = ? ORDER BY start_time DESC').all(date);
}

/**
 * 오늘의 카테고리별 총 체류 시간을 집계해서 반환한다.
 * 반환값: [{ category, total_duration, count }, ...]
 */
function getTodayCategorySummary() {
  const today = new Date().toISOString().split('T')[0];
  if (!db) {
    const today_log = inMemoryLog.filter(e => e.date === today);
    const map = {};
    for (const e of today_log) {
      map[e.category] = map[e.category] || { category: e.category, total_duration: 0, count: 0 };
      map[e.category].total_duration += e.duration;
      map[e.category].count++;
    }
    return Object.values(map);
  }
  return db.prepare(`
    SELECT category, SUM(duration) as total_duration, COUNT(*) as count
    FROM tab_sessions WHERE date = ?
    GROUP BY category ORDER BY total_duration DESC
  `).all(today);
}

/**
 * 최근 N개의 탭 세션을 시간 역순으로 반환한다.
 */
function getRecentSessions(limit = 50) {
  const today = new Date().toISOString().split('T')[0];
  if (!db) return inMemoryLog.filter(e => e.date === today).slice(-limit).reverse();
  return db.prepare(
    'SELECT * FROM tab_sessions WHERE date = ? ORDER BY start_time DESC LIMIT ?'
  ).all(today, limit);
}

/**
 * 오늘 특정 카테고리의 총 체류 시간(초)을 반환한다.
 */
function getTodayCategoryTime(category) {
  const today = new Date().toISOString().split('T')[0];
  if (!db) return inMemoryLog.filter(e => e.date === today && e.category === category).reduce((s, e) => s + e.duration, 0);
  const row = db.prepare(
    'SELECT SUM(duration) as total FROM tab_sessions WHERE date = ? AND category = ?'
  ).get(today, category);
  return row?.total || 0;
}

// ─── 설정 저장/조회 ───────────────────────────────────────────────────────────

function getSetting(key) {
  if (!db) return null;
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : null;
}

function setSetting(key, value) {
  if (!db) return;
  db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(key, value);
}

// 폴백용 인메모리 로그
const inMemoryLog = [];

module.exports = {
  initDB,
  insertSession,
  getSessionsByDate,
  getTodayCategorySummary,
  getRecentSessions,
  getTodayCategoryTime,
  getSetting,
  setSetting,
};
