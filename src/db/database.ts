import * as SQLite from 'expo-sqlite';
import { AppSettings, DayPackSummary, RoadmapQuizPack, VocabWord, WordFilter } from '../types';
import { addDaysToDateKey, getLocalDateKey } from '../utils/parseNoteFile';
import writingResetPack from '../../assets/data/writing_reset_4days_pack.json';
import sampleRoadmap from '../../assets/data/sample_roadmap_pack.json';

export const DB_NAME = 'ielts_pulse_unlimited.db';
export const SCHEMA_VERSION = 8;

export const DEFAULT_SETTINGS: AppSettings = {
  startHour: 7,
  endHour: 24,
  quizStartHour: 23,
  autoNotify: true,
  autoIncludeSpeaking: true,
  themeId: 'mint',
  darkMode: false,
  streak: 1,
  longestStreak: 1,
  lastStudyDate: '',
  streakHistory: [],
  monthlyTarget: 320,
  monthlyDone: 0,
  syncUrl: '',
  syncKey: '',
  driveScriptUrl: '',
  driveScriptToken: '',
  lastPackName: 'Reset & Lộ trình Writing 4 ngày',
};

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

// Cache the promise so concurrent callers (e.g. cold start from a notification) open and seed once.
export function getDb(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) {
    dbPromise = (async () => {
      const db = await SQLite.openDatabaseAsync(DB_NAME);
      await db.execAsync('PRAGMA journal_mode = WAL;');
      await migrateDatabase(db);
      return db;
    })().catch(e => {
      dbPromise = null;
      throw e;
    });
  }
  return dbPromise;
}

/**
 * Schema v8:
 * - One-time clean reset of messy pre-v8 vocabulary memory on upgrade,
 *   seeding the curated 4-day IELTS Writing starter pack (32 high-band words).
 * - Adds `scheduled_hour` (default hour 7..24 set by note file).
 * - Supports future day drag-and-drop reordering while locking today.
 * - Permanently excludes P1-P5 priority ordering.
 */
async function migrateDatabase(db: SQLite.SQLiteDatabase) {
  await db.execAsync(`
    CREATE TABLE IF NOT EXISTS words (
      id TEXT PRIMARY KEY NOT NULL,
      word TEXT NOT NULL UNIQUE COLLATE NOCASE,
      ipa TEXT DEFAULT '',
      pos TEXT DEFAULT 'word',
      band REAL DEFAULT 7.0,
      stage INTEGER DEFAULT 2,
      topic TEXT DEFAULT 'Tùy chỉnh',
      source TEXT DEFAULT 'Lộ trình Writing 4 ngày',
      scheduled_date TEXT DEFAULT '',
      day_index INTEGER DEFAULT 0,
      scheduled_hour INTEGER DEFAULT 0,
      pinned_date TEXT DEFAULT '',
      meaning TEXT NOT NULL,
      writing_example TEXT DEFAULT '',
      writing_example_vi TEXT DEFAULT '',
      speaking_example TEXT DEFAULT '',
      speaking_example_vi TEXT DEFAULT '',
      status TEXT DEFAULT 'learning',
      imported_at INTEGER DEFAULT 0,
      missed INTEGER DEFAULT 0,
      seen_today INTEGER DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY NOT NULL,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS roadmap_packs (
      id TEXT PRIMARY KEY NOT NULL,
      json_payload TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);

  const cols = await db.getAllAsync<{ name: string }>('PRAGMA table_info(words);');
  const colNames = new Set(cols.map(c => c.name));
  if (!colNames.has('scheduled_date')) {
    await db.execAsync("ALTER TABLE words ADD COLUMN scheduled_date TEXT DEFAULT '';");
  }
  if (!colNames.has('day_index')) {
    await db.execAsync('ALTER TABLE words ADD COLUMN day_index INTEGER DEFAULT 0;');
  }
  if (!colNames.has('scheduled_hour')) {
    await db.execAsync('ALTER TABLE words ADD COLUMN scheduled_hour INTEGER DEFAULT 0;');
  }
  if (!colNames.has('pinned_date')) {
    await db.execAsync("ALTER TABLE words ADD COLUMN pinned_date TEXT DEFAULT '';");
  }

  await db.execAsync(`
    CREATE INDEX IF NOT EXISTS idx_words_sched ON words(scheduled_date, scheduled_hour, day_index, word);
    CREATE INDEX IF NOT EXISTS idx_words_pinned ON words(pinned_date);
    CREATE INDEX IF NOT EXISTS idx_words_topic ON words(topic);
    CREATE INDEX IF NOT EXISTS idx_words_source ON words(source);
    CREATE INDEX IF NOT EXISTS idx_words_stage ON words(stage);
    CREATE INDEX IF NOT EXISTS idx_words_band ON words(band);
  `);

  const verRow = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version;');
  const currentVersion = verRow?.user_version ?? 0;

  const countRow = await db.getFirstAsync<{ cnt: number }>('SELECT COUNT(*) as cnt FROM words;');
  const shouldCleanResetToV8 = currentVersion < SCHEMA_VERSION || (countRow?.cnt ?? 0) === 0;

  if (shouldCleanResetToV8) {
    await seedWritingStarterPack(db);
    await db.execAsync(`PRAGMA user_version = ${SCHEMA_VERSION};`);
  }
}

async function seedWritingStarterPack(db: SQLite.SQLiteDatabase) {
  const pack: any = writingResetPack;
  const items = Array.isArray(pack?.words) ? pack.words : [];
  const today = getLocalDateKey();
  const baseStart = String(pack?.startDate || today);
  const now = Date.now();

  await db.withTransactionAsync(async () => {
    await db.runAsync('DELETE FROM words;');
    for (let i = 0; i < items.length; i++) {
      const w = items[i];
      const dayIdx = Number(w.dayIndex || Math.floor(i / 8) + 1);
      // Anchor Day 1 to the pack's startDate if it is today or later; otherwise anchor to today
      const anchorDate = baseStart >= today ? baseStart : today;
      const schedDate =
        w.scheduledDate && baseStart >= today
          ? String(w.scheduledDate)
          : addDaysToDateKey(anchorDate, Math.max(0, dayIdx - 1));
      const schedHour = Number(w.scheduledHour || 0);

      await db.runAsync(
        `INSERT OR REPLACE INTO words
          (id, word, ipa, pos, band, stage, topic, source, scheduled_date, day_index, scheduled_hour, pinned_date,
           meaning, writing_example, writing_example_vi, speaking_example, speaking_example_vi,
           status, imported_at, missed, seen_today)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?, 'learning', ?, 0, 0)`,
        [
          w.id || `w_v8_${i}`,
          w.word,
          w.ipa || '',
          w.pos || 'word',
          Number(w.band || 8.0),
          Number(w.stage || 4),
          w.topic || 'Writing',
          w.source || 'Lộ trình Writing 4 ngày',
          schedDate,
          dayIdx,
          schedHour,
          w.meaning,
          w.writingExample || '',
          w.writingExampleVi || '',
          w.speakingExample || '',
          w.speakingExampleVi || '',
          now - i,
        ]
      );
    }

    const activePackPayload = {
      ...sampleRoadmap,
      packName: pack?.packName || 'Reset & Lộ trình Writing 4 ngày',
      source: pack?.source || 'Lộ trình Writing 4 ngày',
      startDate: baseStart >= today ? baseStart : today,
      schemaVersion: SCHEMA_VERSION,
      roadmap: pack?.roadmap || sampleRoadmap.roadmap,
      quizzes: pack?.quizzes || sampleRoadmap.quizzes,
    };

    await db.runAsync(
      'INSERT OR REPLACE INTO roadmap_packs (id, json_payload, updated_at) VALUES (?, ?, ?)',
      ['active', JSON.stringify(activePackPayload), now]
    );
    await db.runAsync(
      'INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)',
      ['lastPackName', JSON.stringify(activePackPayload.packName)]
    );
  });
}

function rowToWord(r: any): VocabWord {
  return {
    id: r.id,
    word: r.word,
    ipa: r.ipa || '',
    pos: r.pos || 'word',
    band: Number(r.band || 7.0),
    stage: Number(r.stage || 2),
    topic: r.topic || 'Tùy chỉnh',
    source: r.source || 'Tự nhập',
    scheduledDate: r.scheduled_date || '',
    dayIndex: Number(r.day_index || 0),
    scheduledHour: Number(r.scheduled_hour || 0),
    pinnedDate: r.pinned_date || '',
    meaning: r.meaning || '',
    writingExample: r.writing_example || '',
    writingExampleVi: r.writing_example_vi || '',
    speakingExample: r.speaking_example || '',
    speakingExampleVi: r.speaking_example_vi || '',
    status: r.status || 'learning',
    importedAt: Number(r.imported_at || 0),
    missed: Boolean(r.missed),
    seenToday: Boolean(r.seen_today),
  };
}

export async function queryWords(filter: WordFilter = {}): Promise<VocabWord[]> {
  const db = await getDb();
  const clauses: string[] = [];
  const params: any[] = [];

  if (filter.search?.trim()) {
    const q = `%${filter.search.trim().toLowerCase()}%`;
    clauses.push('(LOWER(word) LIKE ? OR LOWER(meaning) LIKE ? OR LOWER(topic) LIKE ? OR LOWER(source) LIKE ?)');
    params.push(q, q, q, q);
  }
  if (filter.topic && filter.topic !== 'Tất cả') {
    clauses.push('topic = ?');
    params.push(filter.topic);
  }
  if (filter.source && filter.source !== 'Tất cả nguồn') {
    clauses.push('source = ?');
    params.push(filter.source);
  }
  if (filter.stage && filter.stage > 0) {
    clauses.push('stage = ?');
    params.push(filter.stage);
  }
  if (filter.band && filter.band !== 'Tất cả') {
    clauses.push('band = ?');
    params.push(Number(filter.band));
  }
  if (filter.scheduledDate) {
    clauses.push('scheduled_date = ?');
    params.push(filter.scheduledDate);
  }
  if (filter.onlyMissed) {
    clauses.push('missed = 1');
  }
  if (filter.onlyPinned) {
    clauses.push("pinned_date != '' AND pinned_date IS NOT NULL");
  }

  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const limit = filter.limit ?? 200;
  const offset = filter.offset ?? 0;

  const rows = await db.getAllAsync(
    `SELECT * FROM words ${where}
     ORDER BY
       CASE WHEN scheduled_date = '' OR scheduled_date IS NULL THEN 1 ELSE 0 END ASC,
       scheduled_date ASC,
       CASE WHEN scheduled_hour > 0 THEN scheduled_hour ELSE 99 END ASC,
       day_index ASC,
       band DESC,
       word ASC
     LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );
  return rows.map(rowToWord);
}

/**
 * Returns the exact daily deck for a specific date (`YYYY-MM-DD`),
 * ordered by explicit `scheduled_hour` (if set), then higher Band first.
 */
export async function getWordsForDate(dateKey: string, fallbackLimit = 12): Promise<VocabWord[]> {
  const scheduled = await queryWords({ scheduledDate: dateKey, limit: 50, offset: 0 });
  if (scheduled.length > 0) return scheduled;

  const db = await getDb();
  const rows = await db.getAllAsync(
    `SELECT * FROM words
     WHERE (scheduled_date = '' OR scheduled_date IS NULL)
     ORDER BY band DESC, stage DESC, word ASC
     LIMIT ?`,
    [fallbackLimit]
  );
  return rows.map(rowToWord);
}

/**
 * Returns all upcoming/current scheduled day packs starting from today.
 * Today's ongoing pack is flagged `isLocked: true` so it cannot be reordered.
 */
export async function getScheduledDayPacks(todayKey: string = getLocalDateKey()): Promise<DayPackSummary[]> {
  const db = await getDb();
  const rows = await db.getAllAsync(
    `SELECT * FROM words
     WHERE scheduled_date >= ? AND scheduled_date != '' AND scheduled_date IS NOT NULL
     ORDER BY scheduled_date ASC, CASE WHEN scheduled_hour > 0 THEN scheduled_hour ELSE 99 END ASC, band DESC, word ASC;`,
    [todayKey]
  );
  const words = rows.map(rowToWord);
  const grouped = new Map<string, VocabWord[]>();
  for (const w of words) {
    const arr = grouped.get(w.scheduledDate) || [];
    arr.push(w);
    grouped.set(w.scheduledDate, arr);
  }

  const dates = Array.from(grouped.keys()).sort();
  return dates.map((d, idx) => ({
    scheduledDate: d,
    dayIndex: idx + 1,
    isLocked: d === todayKey,
    words: grouped.get(d) || [],
  }));
}

/**
 * Reorders FUTURE day packs according to the user's drag-and-drop sequence
 * and reassigns consecutive calendar dates after today (leaving today LOCKED).
 */
export async function reorderFutureDayPacks(
  orderedOldFutureDates: string[],
  todayKey: string = getLocalDateKey()
): Promise<void> {
  const cleanDates = orderedOldFutureDates.filter(d => d > todayKey);
  if (!cleanDates.length) return;

  const db = await getDb();
  const tempPrefix = `__swap_${Date.now()}_`;

  await db.withTransactionAsync(async () => {
    // Phase 1: move future dates into temporary keys to avoid collisions
    for (let i = 0; i < cleanDates.length; i++) {
      await db.runAsync(
        'UPDATE words SET scheduled_date = ? WHERE scheduled_date = ?;',
        [`${tempPrefix}${i}`, cleanDates[i]]
      );
    }
    // Phase 2: assign consecutive dates starting tomorrow (`today + 1`, `today + 2`, ...)
    for (let i = 0; i < cleanDates.length; i++) {
      const nextDate = addDaysToDateKey(todayKey, i + 1);
      await db.runAsync(
        'UPDATE words SET scheduled_date = ?, day_index = ? WHERE scheduled_date = ?;',
        [nextDate, i + 2, `${tempPrefix}${i}`]
      );
    }
  });
}

export async function getPinnedWordsForDate(dateKey: string): Promise<VocabWord[]> {
  const db = await getDb();
  const rows = await db.getAllAsync(
    `SELECT * FROM words WHERE pinned_date = ? ORDER BY band DESC, word ASC;`,
    [dateKey]
  );
  return rows.map(rowToWord);
}

export async function clearExpiredPins(todayKey: string) {
  const db = await getDb();
  await db.runAsync(
    "UPDATE words SET pinned_date = '' WHERE pinned_date != '' AND pinned_date < ?;",
    [todayKey]
  );
}

export async function setWordSwipeDecision(
  id: string,
  decision: 'remember' | 'repeat_tomorrow',
  tomorrowKey: string
) {
  const db = await getDb();
  if (decision === 'remember') {
    await db.runAsync(
      "UPDATE words SET status = 'mastered', missed = 0, seen_today = 1, pinned_date = '' WHERE id = ?;",
      [id]
    );
  } else {
    await db.runAsync(
      "UPDATE words SET status = 'review', missed = 1, seen_today = 1, pinned_date = ? WHERE id = ?;",
      [tomorrowKey, id]
    );
  }
}

export async function getWordById(id: string): Promise<VocabWord | null> {
  const db = await getDb();
  const row = await db.getFirstAsync('SELECT * FROM words WHERE id = ?;', [id]);
  return row ? rowToWord(row) : null;
}

export async function getStats(todayKey: string = getLocalDateKey()) {
  const db = await getDb();
  const row = await db.getFirstAsync<{
    total: number;
    mastered: number;
    todayCount: number;
    pinnedToday: number;
    missed: number;
  }>(
    `SELECT
      COUNT(*) as total,
      SUM(CASE WHEN status = 'mastered' THEN 1 ELSE 0 END) as mastered,
      SUM(CASE WHEN scheduled_date = ? THEN 1 ELSE 0 END) as todayCount,
      SUM(CASE WHEN pinned_date = ? THEN 1 ELSE 0 END) as pinnedToday,
      SUM(CASE WHEN missed = 1 THEN 1 ELSE 0 END) as missed
     FROM words;`,
    [todayKey, todayKey]
  );
  return {
    total: row?.total ?? 0,
    mastered: row?.mastered ?? 0,
    todayCount: row?.todayCount ?? 0,
    pinnedToday: row?.pinnedToday ?? 0,
    missed: row?.missed ?? 0,
  };
}

export async function getDistinctFilters() {
  const db = await getDb();
  const topics = await db.getAllAsync<{ topic: string }>('SELECT DISTINCT topic FROM words ORDER BY topic ASC;');
  const sources = await db.getAllAsync<{ source: string }>('SELECT DISTINCT source FROM words ORDER BY source ASC;');
  return {
    topics: ['Tất cả', ...topics.map(t => t.topic)],
    sources: ['Tất cả nguồn', ...sources.map(s => s.source)],
  };
}

export async function updateWordProgress(
  id: string,
  patch: Partial<Pick<VocabWord, 'status' | 'missed' | 'seenToday' | 'scheduledDate' | 'scheduledHour' | 'pinnedDate'>>
) {
  const db = await getDb();
  const fields: string[] = [];
  const params: any[] = [];
  if (patch.status !== undefined) { fields.push('status = ?'); params.push(patch.status); }
  if (patch.missed !== undefined) { fields.push('missed = ?'); params.push(patch.missed ? 1 : 0); }
  if (patch.seenToday !== undefined) { fields.push('seen_today = ?'); params.push(patch.seenToday ? 1 : 0); }
  if (patch.scheduledDate !== undefined) { fields.push('scheduled_date = ?'); params.push(patch.scheduledDate); }
  if (patch.scheduledHour !== undefined) { fields.push('scheduled_hour = ?'); params.push(patch.scheduledHour); }
  if (patch.pinnedDate !== undefined) { fields.push('pinned_date = ?'); params.push(patch.pinnedDate); }
  if (!fields.length) return;
  params.push(id);
  await db.runAsync(`UPDATE words SET ${fields.join(', ')} WHERE id = ?`, params);
}

/**
 * Clears all existing words and loads a fresh scheduled note pack.
 * Triggered automatically when a note JSON contains `"resetExisting": true`.
 */
export async function resetAndImportWordPack(
  items: any[],
  defaultSource = 'File note tải lên',
  startDate = getLocalDateKey()
): Promise<{ added: number; enriched: number; days: number; reset: true }> {
  const db = await getDb();
  await db.runAsync('DELETE FROM words;');
  const res = await upsertWordPack(items, defaultSource, startDate);
  return { ...res, reset: true };
}

/**
 * Non-destructive upsert for uploaded note packs (.json / .txt / .md).
 * Reads explicit `scheduledDate` ("YYYY-MM-DD"), `dayIndex` (1, 2, 3...),
 * and optional `scheduledHour` (7..24).
 */
export async function upsertWordPack(
  items: any[],
  defaultSource = 'File note tải lên',
  startDate = getLocalDateKey()
): Promise<{ added: number; enriched: number; days: number }> {
  const db = await getDb();
  let added = 0;
  let enriched = 0;
  const now = Date.now();
  const seenDays = new Set<string>();

  await db.withTransactionAsync(async () => {
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (!it || !it.word || !it.meaning) continue;
      const wordClean = String(it.word).trim();
      const dayIdx = Number(it.dayIndex || Math.floor(i / 8) + 1);
      const schedDate = it.scheduledDate
        ? String(it.scheduledDate).trim()
        : addDaysToDateKey(startDate, Math.max(0, dayIdx - 1));
      const rawHour = Number(it.scheduledHour || 0);
      const schedHour = rawHour >= 5 && rawHour <= 24 ? rawHour : 0;
      if (schedDate) seenDays.add(schedDate);

      const existing = await db.getFirstAsync<any>(
        'SELECT * FROM words WHERE LOWER(word) = LOWER(?);',
        [wordClean]
      );

      if (existing) {
        await db.runAsync(
          `UPDATE words SET
            ipa = COALESCE(NULLIF(ipa, ''), ?),
            writing_example = COALESCE(NULLIF(writing_example, ''), ?),
            writing_example_vi = COALESCE(NULLIF(writing_example_vi, ''), ?),
            speaking_example = COALESCE(NULLIF(speaking_example, ''), ?),
            speaking_example_vi = COALESCE(NULLIF(speaking_example_vi, ''), ?),
            scheduled_date = ?,
            day_index = ?,
            scheduled_hour = ?,
            source = ?
           WHERE id = ?`,
          [
            it.ipa || '',
            it.writingExample || '',
            it.writingExampleVi || '',
            it.speakingExample || '',
            it.speakingExampleVi || '',
            schedDate,
            dayIdx,
            schedHour,
            it.source || defaultSource,
            existing.id,
          ]
        );
        enriched++;
      } else {
        const id = it.id || `u_${now}_${i}`;
        await db.runAsync(
          `INSERT OR IGNORE INTO words
            (id, word, ipa, pos, band, stage, topic, source, scheduled_date, day_index, scheduled_hour, pinned_date,
             meaning, writing_example, writing_example_vi, speaking_example, speaking_example_vi,
             status, imported_at, missed, seen_today)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?, 'learning', ?, 0, 0)`,
          [
            id,
            wordClean,
            it.ipa || '',
            it.pos || 'word',
            Number(it.band || 7.0),
            Number(it.stage || 2),
            it.topic || 'Tùy chỉnh',
            it.source || defaultSource,
            schedDate,
            dayIdx,
            schedHour,
            it.meaning,
            it.writingExample || '',
            it.writingExampleVi || '',
            it.speakingExample || '',
            it.speakingExampleVi || '',
            now - i,
          ]
        );
        added++;
      }
    }
  });

  return { added, enriched, days: seenDays.size };
}

export async function loadSettings(): Promise<AppSettings> {
  const db = await getDb();
  const rows = await db.getAllAsync<{ key: string; value: string }>('SELECT key, value FROM settings;');
  const map: Record<string, any> = {};
  for (const r of rows) {
    try { map[r.key] = JSON.parse(r.value); } catch { map[r.key] = r.value; }
  }
  const { app: legacy, ...current } = map;
  return { ...DEFAULT_SETTINGS, ...(legacy || {}), ...current };
}

export async function saveSettings(settings: AppSettings) {
  const db = await getDb();
  await db.withTransactionAsync(async () => {
    for (const [k, v] of Object.entries(settings)) {
      await db.runAsync('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [k, JSON.stringify(v)]);
    }
  });
}

export async function loadActiveRoadmapPack(): Promise<RoadmapQuizPack | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ json_payload: string }>(
    "SELECT json_payload FROM roadmap_packs WHERE id = 'active';"
  );
  if (!row) return null;
  try { return JSON.parse(row.json_payload); } catch { return null; }
}

export async function saveActiveRoadmapPack(pack: RoadmapQuizPack) {
  const db = await getDb();
  await db.runAsync(
    'INSERT OR REPLACE INTO roadmap_packs (id, json_payload, updated_at) VALUES (?, ?, ?)',
    ['active', JSON.stringify(pack), Date.now()]
  );
}

export async function exportFullBackup() {
  const db = await getDb();
  const allRows = await db.getAllAsync('SELECT * FROM words ORDER BY scheduled_date ASC, scheduled_hour ASC, word ASC;');
  const settings = await loadSettings();
  const pack = await loadActiveRoadmapPack();
  return {
    schemaVersion: SCHEMA_VERSION,
    appVersion: '8.1.0',
    exportedAt: new Date().toISOString(),
    settings,
    activeRoadmapPack: pack,
    words: allRows.map(rowToWord),
  };
}

export async function restoreFullBackup(payload: any): Promise<number> {
  if (payload?.settings) {
    await saveSettings({ ...DEFAULT_SETTINGS, ...payload.settings });
  }
  if (payload?.activeRoadmapPack) {
    await saveActiveRoadmapPack(payload.activeRoadmapPack);
  }
  const words = Array.isArray(payload?.words) ? payload.words : [];
  if (words.length) {
    const res = await upsertWordPack(words, 'Khôi phục sao lưu');
    return res.added + res.enriched;
  }
  return 0;
}

export async function recordDailyStudy(todayKey: string = getLocalDateKey()): Promise<AppSettings> {
  const s = await loadSettings();
  if (s.lastStudyDate === todayKey) return s;

  const yesterdayKey = addDaysToDateKey(todayKey, -1);
  const nextStreak = s.lastStudyDate === yesterdayKey ? Math.max(1, (s.streak || 0) + 1) : 1;
  const nextLongest = Math.max(s.longestStreak || 0, nextStreak);
  const historySet = new Set(Array.isArray(s.streakHistory) ? s.streakHistory : []);
  historySet.add(todayKey);
  const sortedHistory = Array.from(historySet).sort().slice(-30);

  const updated: AppSettings = {
    ...s,
    streak: nextStreak,
    longestStreak: nextLongest,
    lastStudyDate: todayKey,
    streakHistory: sortedHistory,
  };
  await saveSettings(updated);
  return updated;
}
