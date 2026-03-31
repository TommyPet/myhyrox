const initSqlJs = require('sql.js')
const fs = require('fs')
const path = require('path')

// ── Helpers ──────────────────────────────────────────────────────────────────

function queryAll(db, sql, params = []) {
  const stmt = db.prepare(sql)
  if (params.length) stmt.bind(params)
  const results = []
  while (stmt.step()) results.push(stmt.getAsObject())
  stmt.free()
  return results
}

function queryOne(db, sql, params = []) {
  const rows = queryAll(db, sql, params)
  return rows.length > 0 ? rows[0] : null
}

// ── Schema ───────────────────────────────────────────────────────────────────

const SCHEMA = `
CREATE TABLE IF NOT EXISTS modules (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  description TEXT NOT NULL,
  default_duration_min INTEGER NOT NULL,
  icon TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS plan_weeks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  week_number INTEGER NOT NULL UNIQUE,
  phase TEXT NOT NULL,
  focus TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS week_modules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  week_number INTEGER NOT NULL,
  module_id TEXT NOT NULL,
  sets TEXT,
  notes TEXT,
  is_basic INTEGER NOT NULL DEFAULT 1,
  day INTEGER
);

CREATE TABLE IF NOT EXISTS workouts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,
  module_id TEXT NOT NULL,
  duration_min REAL,
  notes TEXT,
  completed INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`

// ── createDb ─────────────────────────────────────────────────────────────────

async function createDb(filePath) {
  const SQL = await initSqlJs()

  let db
  if (filePath && filePath !== ':memory:') {
    const resolved = path.resolve(filePath)
    if (fs.existsSync(resolved)) {
      const fileData = fs.readFileSync(resolved)
      db = new SQL.Database(new Uint8Array(fileData))
    } else {
      db = new SQL.Database()
    }
  } else {
    db = new SQL.Database()
  }

  db.run(SCHEMA)

  function save() {
    if (filePath && filePath !== ':memory:') {
      const resolved = path.resolve(filePath)
      const data = db.export()
      fs.mkdirSync(path.dirname(resolved), { recursive: true })
      fs.writeFileSync(resolved, Buffer.from(data))
    }
  }

  return { db, save }
}

// ── Modules ──────────────────────────────────────────────────────────────────

function listModules(db) {
  return queryAll(db, 'SELECT * FROM modules')
}

function getModulesByCategory(db, category) {
  return queryAll(db, 'SELECT * FROM modules WHERE category = ?', [category])
}

// ── Plan ─────────────────────────────────────────────────────────────────────

function getPlan(db) {
  return queryAll(db, 'SELECT * FROM plan_weeks ORDER BY week_number')
}

function getWeekDetail(db, weekNumber) {
  const week = queryOne(db, 'SELECT * FROM plan_weeks WHERE week_number = ?', [weekNumber])
  if (!week) return null

  const modules = queryAll(db, `
    SELECT wm.*, m.name, m.icon, m.category
    FROM week_modules wm
    JOIN modules m ON m.id = wm.module_id
    WHERE wm.week_number = ?
    ORDER BY wm.day IS NULL, wm.day ASC
  `, [weekNumber])

  const byDay = {}
  for (const mod of modules) {
    const key = mod.day != null ? mod.day : 'unscheduled'
    if (!byDay[key]) byDay[key] = []
    byDay[key].push(mod)
  }

  return { week, modules, byDay }
}

function getPlanOverview(db) {
  const weeks = getPlan(db)
  return weeks.map(w => {
    const totalRow = queryOne(db, 'SELECT COUNT(*) AS cnt FROM week_modules WHERE week_number = ?', [w.week_number])
    const total = totalRow ? totalRow.cnt : 0

    const completedRow = queryOne(db, `
      SELECT COUNT(DISTINCT wm.module_id) AS cnt
      FROM week_modules wm
      JOIN workouts wo ON wo.module_id = wm.module_id AND wo.completed = 1
      WHERE wm.week_number = ?
    `, [w.week_number])
    const completed = completedRow ? completedRow.cnt : 0

    return { ...w, total_modules: total, completed_modules: completed }
  })
}

// ── Week Modules ─────────────────────────────────────────────────────────────

function addWeekModule(db, weekNumber, moduleId, sets, notes, isBasic) {
  db.run(
    'INSERT INTO week_modules (week_number, module_id, sets, notes, is_basic) VALUES (?, ?, ?, ?, ?)',
    [weekNumber, moduleId, sets ?? null, notes ?? null, isBasic ? 1 : 0]
  )
  const id = db.exec('SELECT last_insert_rowid() AS id')[0].values[0][0]
  return queryOne(db, 'SELECT * FROM week_modules WHERE id = ?', [id])
}

function removeWeekModule(db, weekNumber, moduleId) {
  const row = queryOne(db,
    'SELECT id, is_basic FROM week_modules WHERE week_number = ? AND module_id = ?',
    [weekNumber, moduleId]
  )
  if (!row) return false
  if (row.is_basic) return false
  db.run('DELETE FROM week_modules WHERE week_number = ? AND module_id = ?', [weekNumber, moduleId])
  return true
}

function getWeekModules(db, weekNumber) {
  return queryAll(db, `
    SELECT wm.*, m.name, m.icon, m.category
    FROM week_modules wm
    JOIN modules m ON m.id = wm.module_id
    WHERE wm.week_number = ?
    ORDER BY wm.day IS NULL, wm.day ASC
  `, [weekNumber])
}

function moveModuleToDay(db, weekNumber, moduleId, day) {
  const row = queryOne(db,
    'SELECT id FROM week_modules WHERE week_number = ? AND module_id = ?',
    [weekNumber, moduleId]
  )
  if (!row) return null
  db.run('UPDATE week_modules SET day = ? WHERE week_number = ? AND module_id = ?',
    [day ?? null, weekNumber, moduleId])
  return queryOne(db, `
    SELECT wm.*, m.name, m.icon, m.category
    FROM week_modules wm
    JOIN modules m ON m.id = wm.module_id
    WHERE wm.week_number = ? AND wm.module_id = ?
  `, [weekNumber, moduleId])
}

// ── Workouts ─────────────────────────────────────────────────────────────────

function listWorkouts(db) {
  return queryAll(db, 'SELECT * FROM workouts ORDER BY date DESC, created_at DESC')
}

function createWorkout(db, w) {
  db.run(
    `INSERT INTO workouts (date, module_id, duration_min, notes, completed)
     VALUES (?, ?, ?, ?, ?)`,
    [w.date, w.module_id, w.duration_min ?? null, w.notes ?? null, w.completed ? 1 : 0]
  )
  const id = db.exec('SELECT last_insert_rowid() AS id')[0].values[0][0]
  return queryOne(db, 'SELECT * FROM workouts WHERE id = ?', [id])
}

function deleteWorkout(db, id) {
  const exists = queryOne(db, 'SELECT id FROM workouts WHERE id = ?', [id])
  if (!exists) return false
  db.run('DELETE FROM workouts WHERE id = ?', [id])
  return true
}

function toggleWorkoutComplete(db, id) {
  const row = queryOne(db, 'SELECT * FROM workouts WHERE id = ?', [id])
  if (!row) return null
  const newVal = row.completed ? 0 : 1
  db.run('UPDATE workouts SET completed = ? WHERE id = ?', [newVal, id])
  return queryOne(db, 'SELECT * FROM workouts WHERE id = ?', [id])
}

// ── Week Completion Stats ────────────────────────────────────────────────────

function getWeekCompletionStats(db, weekNumber, startDate) {
  const start = new Date(startDate)
  const weekStart = new Date(start.getTime() + (weekNumber - 1) * 7 * 24 * 60 * 60 * 1000)
  const weekEnd = new Date(weekStart.getTime() + 6 * 24 * 60 * 60 * 1000)

  const startStr = weekStart.toISOString().slice(0, 10)
  const endStr = weekEnd.toISOString().slice(0, 10)

  const totalRow = queryOne(db, 'SELECT COUNT(*) AS cnt FROM week_modules WHERE week_number = ?', [weekNumber])
  const total = totalRow ? totalRow.cnt : 0

  const completedRow = queryOne(db, `
    SELECT COUNT(DISTINCT wm.module_id) AS cnt
    FROM week_modules wm
    JOIN workouts wo ON wo.module_id = wm.module_id
      AND wo.completed = 1
      AND wo.date >= ? AND wo.date <= ?
    WHERE wm.week_number = ?
  `, [startStr, endStr, weekNumber])
  const completed = completedRow ? completedRow.cnt : 0

  return { week_number: weekNumber, total, completed, start_date: startStr, end_date: endStr }
}

// ── Settings ─────────────────────────────────────────────────────────────────

function getSetting(db, key) {
  const row = queryOne(db, 'SELECT value FROM settings WHERE key = ?', [key])
  return row ? row.value : null
}

function setSetting(db, key, value) {
  db.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [key, value])
}

function getAllSettings(db) {
  const rows = queryAll(db, 'SELECT key, value FROM settings')
  const result = {}
  for (const row of rows) {
    result[row.key] = row.value
  }
  return result
}

// ── Seed Data ────────────────────────────────────────────────────────────────

const SEED_MODULES = [
  // Basic (9)
  { id: 'running',        name: 'Running Intervals',   category: 'basic', description: '8x1km Hyrox run simulation with recovery jogs',  default_duration_min: 45, icon: '\u{1F3C3}' },
  { id: 'skierg',         name: 'SkiErg',              category: 'basic', description: '1000m SkiErg station practice',                   default_duration_min: 20, icon: '\u{26F7}\uFE0F' },
  { id: 'sled-push',      name: 'Sled Push',           category: 'basic', description: '50m loaded sled push technique and power',        default_duration_min: 15, icon: '\u{1F6F7}' },
  { id: 'sled-pull',      name: 'Sled Pull',           category: 'basic', description: '50m rope sled pull technique',                    default_duration_min: 15, icon: '\u{1FAA2}' },
  { id: 'burpee-bj',      name: 'Burpee Broad Jumps',  category: 'basic', description: '80m burpee broad jump station practice',          default_duration_min: 20, icon: '\u{1F4A5}' },
  { id: 'rowing',         name: 'Rowing',              category: 'basic', description: '1000m rowing station practice',                   default_duration_min: 20, icon: '\u{1F6A3}' },
  { id: 'farmers-carry',  name: 'Farmers Carry',       category: 'basic', description: '200m loaded farmers carry',                       default_duration_min: 15, icon: '\u{1F3CB}\uFE0F' },
  { id: 'sandbag-lunges', name: 'Sandbag Lunges',      category: 'basic', description: '100m walking lunges with sandbag',                default_duration_min: 20, icon: '\u{1F392}' },
  { id: 'wall-balls',     name: 'Wall Balls',          category: 'basic', description: '100 reps wall ball station practice',             default_duration_min: 15, icon: '\u{1F3AF}' },
  { id: 'strength',       name: 'Strength Training',   category: 'basic', description: 'Squats, deadlifts, presses for power',            default_duration_min: 45, icon: '\u{1F4AA}' },
  // Extra (5)
  { id: 'hiit',           name: 'HIIT Conditioning',   category: 'extra', description: 'High intensity interval training',                default_duration_min: 30, icon: '\u{1F525}' },
  { id: 'long-run',       name: 'Long Run',            category: 'extra', description: 'Easy 5-10km endurance building',                  default_duration_min: 60, icon: '\u{1F6E3}\uFE0F' },
  { id: 'mobility',       name: 'Mobility & Yoga',     category: 'extra', description: 'Flexibility, stretching, recovery',               default_duration_min: 30, icon: '\u{1F9D8}' },
  { id: 'core',           name: 'Core Work',           category: 'extra', description: 'Planks, carries, anti-rotation exercises',         default_duration_min: 20, icon: '\u{1F9F1}' },
  { id: 'grip',           name: 'Grip Strength',       category: 'extra', description: 'Dead hangs, plate pinches, towel work',            default_duration_min: 15, icon: '\u{270A}' },
]

const SEED_PLAN_WEEKS = [
  // Base phase (weeks 1-4)
  { week_number: 1,  phase: 'base',  focus: 'Foundation & movement patterns' },
  { week_number: 2,  phase: 'base',  focus: 'Station familiarity & pacing' },
  { week_number: 3,  phase: 'base',  focus: 'Endurance base & technique' },
  { week_number: 4,  phase: 'base',  focus: 'Recovery & consolidation' },
  // Build phase (weeks 5-8)
  { week_number: 5,  phase: 'build', focus: 'Volume increase & station combos' },
  { week_number: 6,  phase: 'build', focus: 'Threshold training & transitions' },
  { week_number: 7,  phase: 'build', focus: 'Race pace simulation' },
  { week_number: 8,  phase: 'build', focus: 'Recovery & assessment' },
  // Peak phase (weeks 9-11)
  { week_number: 9,  phase: 'peak',  focus: 'High volume race prep' },
  { week_number: 10, phase: 'peak',  focus: 'Full race simulation' },
  { week_number: 11, phase: 'peak',  focus: 'Peak intensity & sharpening' },
  // Taper (week 12)
  { week_number: 12, phase: 'taper', focus: 'Race week: reduce volume, stay sharp' },
]

const SEED_WEEK_MODULES = [
  // ── Week 1: Base — 4 basic + running ──
  // Mon(1): Running + Strength, Wed(3): station, Thu(4): station, Fri(5): station
  { week_number: 1, module_id: 'running',    sets: '8x400m easy pace',         notes: 'Focus on form, 90s recovery jog', is_basic: 1, day: 1 },
  { week_number: 1, module_id: 'strength',   sets: '3x8 squats, 3x8 deadlift', notes: 'Moderate weight, learn form',    is_basic: 1, day: 1 },
  { week_number: 1, module_id: 'skierg',     sets: '3x500m moderate',          notes: 'Learn rhythm, long pulls',        is_basic: 1, day: 3 },
  { week_number: 1, module_id: 'sled-push',  sets: '5x50m light load',         notes: 'Low stance, drive through legs',  is_basic: 1, day: 3 },
  { week_number: 1, module_id: 'wall-balls', sets: '3x30 reps',               notes: 'Full squat depth, chest up',      is_basic: 1, day: 5 },

  // ── Week 2: Base — 4 basic + running ──
  { week_number: 2, module_id: 'running',       sets: '6x600m easy-moderate',   notes: '75s recovery jog',                   is_basic: 1, day: 1 },
  { week_number: 2, module_id: 'strength',       sets: '3x8 front squat, 3x10 press', notes: 'Build overhead + squat strength', is_basic: 1, day: 1 },
  { week_number: 2, module_id: 'rowing',         sets: '3x500m steady',          notes: 'Legs-back-arms sequence',            is_basic: 1, day: 3 },
  { week_number: 2, module_id: 'burpee-bj',     sets: '3x20m',                  notes: 'Controlled pace, soft landings',     is_basic: 1, day: 3 },
  { week_number: 2, module_id: 'farmers-carry',  sets: '4x100m moderate load',   notes: 'Tall posture, grip endurance',       is_basic: 1, day: 5 },

  // ── Week 3: Base — 4 basic + running ──
  { week_number: 3, module_id: 'running',        sets: '6x800m moderate',         notes: '60s recovery jog',                   is_basic: 1, day: 1 },
  { week_number: 3, module_id: 'strength',       sets: '4x6 deadlift, 3x10 lunges', notes: 'Heavier pulls, unilateral work',  is_basic: 1, day: 1 },
  { week_number: 3, module_id: 'sled-pull',      sets: '5x50m moderate load',     notes: 'Hand-over-hand technique',           is_basic: 1, day: 3 },
  { week_number: 3, module_id: 'sandbag-lunges', sets: '3x50m',                   notes: 'Steady pace, knee control',          is_basic: 1, day: 3 },
  { week_number: 3, module_id: 'skierg',         sets: '4x500m moderate',         notes: 'Consistent stroke rate',             is_basic: 1, day: 5 },

  // ── Week 4: Base recovery — 4 basic + running ──
  { week_number: 4, module_id: 'running',        sets: '6x400m easy',             notes: '2min recovery, stay loose',          is_basic: 1, day: 1 },
  { week_number: 4, module_id: 'strength',       sets: '3x8 goblet squat, 3x10 row', notes: 'Recovery week — light loads',    is_basic: 1, day: 1 },
  { week_number: 4, module_id: 'wall-balls',     sets: '3x25 reps easy',          notes: 'Light weight, focus on form',        is_basic: 1, day: 3 },
  { week_number: 4, module_id: 'rowing',         sets: '3x500m easy',             notes: 'Recovery pace, smooth strokes',      is_basic: 1, day: 3 },
  { week_number: 4, module_id: 'burpee-bj',     sets: '2x20m easy',              notes: 'Controlled, low intensity',          is_basic: 1, day: 5 },

  // ── Week 5: Build — 5 basic + running ──
  { week_number: 5, module_id: 'running',        sets: '8x600m moderate-hard',    notes: '60s recovery jog',                   is_basic: 1, day: 1 },
  { week_number: 5, module_id: 'strength',       sets: '4x5 back squat, 4x5 bench', notes: 'Heavier — build max strength',    is_basic: 1, day: 1 },
  { week_number: 5, module_id: 'skierg',         sets: '4x750m race pace',        notes: 'Push last 250m each set',            is_basic: 1, day: 3 },
  { week_number: 5, module_id: 'sled-push',      sets: '6x50m race weight',       notes: 'Faster transitions, full effort',    is_basic: 1, day: 3 },
  { week_number: 5, module_id: 'sled-pull',      sets: '6x50m race weight',       notes: 'Quick hand-over-hand',               is_basic: 1, day: 4 },
  { week_number: 5, module_id: 'wall-balls',     sets: '4x30 reps',               notes: 'Minimal rest between sets',          is_basic: 1, day: 5 },

  // ── Week 6: Build — 5 basic + running ──
  { week_number: 6, module_id: 'running',         sets: '6x1km moderate-hard',     notes: '60s recovery, target race splits',   is_basic: 1, day: 1 },
  { week_number: 6, module_id: 'strength',        sets: '4x5 deadlift, 3x8 push press', notes: 'Heavy pulls + overhead power', is_basic: 1, day: 1 },
  { week_number: 6, module_id: 'rowing',          sets: '4x750m hard',             notes: 'Aim sub-1:50/500m pace',             is_basic: 1, day: 3 },
  { week_number: 6, module_id: 'burpee-bj',      sets: '4x20m race pace',         notes: 'Quick transitions',                  is_basic: 1, day: 3 },
  { week_number: 6, module_id: 'farmers-carry',   sets: '4x200m race weight',      notes: 'No stops, steady pace',              is_basic: 1, day: 4 },
  { week_number: 6, module_id: 'sandbag-lunges',  sets: '3x100m moderate weight',  notes: 'Full depth, consistent stride',      is_basic: 1, day: 5 },

  // ── Week 7: Build — 5 basic + running ──
  { week_number: 7, module_id: 'running',         sets: '8x800m race pace',        notes: '45s recovery',                       is_basic: 1, day: 1 },
  { week_number: 7, module_id: 'strength',        sets: '5x3 squat, 5x3 deadlift',  notes: 'Peak strength — heavy triples',   is_basic: 1, day: 1 },
  { week_number: 7, module_id: 'skierg',          sets: '4x1000m race pace',       notes: 'Full station simulation',            is_basic: 1, day: 3 },
  { week_number: 7, module_id: 'sled-push',       sets: '5x50m race weight fast',  notes: 'Time each rep',                      is_basic: 1, day: 3 },
  { week_number: 7, module_id: 'sled-pull',       sets: '5x50m race weight fast',  notes: 'Time each rep',                      is_basic: 1, day: 4 },
  { week_number: 7, module_id: 'wall-balls',      sets: '4x35 reps',               notes: 'Minimal breaks, race simulation',    is_basic: 1, day: 5 },

  // ── Week 8: Build recovery — 5 basic + running ──
  { week_number: 8, module_id: 'running',         sets: '6x600m easy-moderate',    notes: '90s recovery',                       is_basic: 1, day: 1 },
  { week_number: 8, module_id: 'strength',        sets: '3x8 goblet squat, 3x8 row', notes: 'Recovery week — moderate loads', is_basic: 1, day: 1 },
  { week_number: 8, module_id: 'rowing',          sets: '3x500m moderate',         notes: 'Technique focus',                    is_basic: 1, day: 3 },
  { week_number: 8, module_id: 'burpee-bj',      sets: '3x20m moderate',          notes: 'Active recovery pace',               is_basic: 1, day: 3 },
  { week_number: 8, module_id: 'farmers-carry',   sets: '3x100m moderate',         notes: 'Light load, form check',             is_basic: 1, day: 4 },
  { week_number: 8, module_id: 'sandbag-lunges',  sets: '2x50m light',             notes: 'Easy pace, mobility focus',          is_basic: 1, day: 5 },

  // ── Week 9: Peak — 6 basic + running ──
  { week_number: 9, module_id: 'running',          sets: '8x1km race pace',         notes: '45s recovery, stay consistent',      is_basic: 1, day: 1 },
  { week_number: 9, module_id: 'strength',         sets: '4x4 squat, 4x4 bench',    notes: 'Maintain strength under fatigue',  is_basic: 1, day: 1 },
  { week_number: 9, module_id: 'skierg',           sets: '3x1000m all-out',         notes: 'Race simulation effort',             is_basic: 1, day: 3 },
  { week_number: 9, module_id: 'sled-push',        sets: '6x50m race weight hard',  notes: 'Min rest between reps',              is_basic: 1, day: 3 },
  { week_number: 9, module_id: 'sled-pull',        sets: '6x50m race weight hard',  notes: 'Min rest between reps',              is_basic: 1, day: 4 },
  { week_number: 9, module_id: 'rowing',           sets: '3x1000m race pace',       notes: 'Full station simulation',            is_basic: 1, day: 4 },
  { week_number: 9, module_id: 'wall-balls',       sets: '3x40 reps race pace',     notes: 'Push through fatigue',               is_basic: 1, day: 5 },

  // ── Week 10: Peak — 6 basic + running ──
  { week_number: 10, module_id: 'running',          sets: '8x1km hard',              notes: '40s recovery, race splits',          is_basic: 1, day: 1 },
  { week_number: 10, module_id: 'strength',         sets: '3x5 deadlift, 3x5 push press', notes: 'Maintain, don\'t peak — save for race', is_basic: 1, day: 1 },
  { week_number: 10, module_id: 'burpee-bj',        sets: '4x20m all-out',           notes: 'Race pace, quick transitions',       is_basic: 1, day: 3 },
  { week_number: 10, module_id: 'farmers-carry',    sets: '4x200m race weight',      notes: 'No stops, race simulation',          is_basic: 1, day: 3 },
  { week_number: 10, module_id: 'sandbag-lunges',   sets: '2x100m race weight',      notes: 'Full distance at race effort',       is_basic: 1, day: 4 },
  { week_number: 10, module_id: 'skierg',           sets: '3x1000m race pace',       notes: 'Back-to-back with running',          is_basic: 1, day: 4 },
  { week_number: 10, module_id: 'sled-push',        sets: '5x50m race weight fast',  notes: 'Time trial each set',                is_basic: 1, day: 5 },

  // ── Week 11: Peak — 6 basic + running ──
  { week_number: 11, module_id: 'running',          sets: '6x1km all-out',           notes: '45s recovery, best effort',          is_basic: 1, day: 1 },
  { week_number: 11, module_id: 'strength',         sets: '3x5 squat, 3x8 lunge',    notes: 'Maintain strength, race prep',     is_basic: 1, day: 1 },
  { week_number: 11, module_id: 'sled-pull',        sets: '5x50m race weight fast',  notes: 'Speed focus',                        is_basic: 1, day: 3 },
  { week_number: 11, module_id: 'rowing',           sets: '3x1000m all-out',         notes: 'Best time effort',                   is_basic: 1, day: 3 },
  { week_number: 11, module_id: 'wall-balls',       sets: '2x50 reps unbroken',      notes: 'Race simulation',                    is_basic: 1, day: 4 },
  { week_number: 11, module_id: 'burpee-bj',        sets: '3x27m (full distance)',   notes: 'Race exact distance',                is_basic: 1, day: 4 },
  { week_number: 11, module_id: 'farmers-carry',    sets: '2x200m race weight',      notes: 'Full distance, no stops',            is_basic: 1, day: 5 },

  // ── Week 12: Taper — 3 basic + running ──
  { week_number: 12, module_id: 'running',          sets: '4x800m moderate',         notes: 'Stay loose, race prep',              is_basic: 1, day: 1 },
  { week_number: 12, module_id: 'strength',         sets: '2x5 squat, 2x5 deadlift', notes: 'Light — just stay activated',      is_basic: 1, day: 1 },
  { week_number: 12, module_id: 'skierg',           sets: '2x500m easy',             notes: 'Movement pattern reminder',          is_basic: 1, day: 3 },
  { week_number: 12, module_id: 'wall-balls',       sets: '2x20 reps easy',          notes: 'Light, form focused',                is_basic: 1, day: 3 },
  { week_number: 12, module_id: 'rowing',           sets: '2x500m easy',             notes: 'Smooth strokes, stay warm',          is_basic: 1, day: 5 },
]

function seedModules(db) {
  const count = queryOne(db, 'SELECT COUNT(*) AS cnt FROM modules')
  if (count && count.cnt > 0) return

  for (const m of SEED_MODULES) {
    db.run(
      'INSERT INTO modules (id, name, category, description, default_duration_min, icon) VALUES (?, ?, ?, ?, ?, ?)',
      [m.id, m.name, m.category, m.description, m.default_duration_min, m.icon]
    )
  }
}

function seedPlan(db) {
  const count = queryOne(db, 'SELECT COUNT(*) AS cnt FROM plan_weeks')
  if (count && count.cnt > 0) return

  for (const w of SEED_PLAN_WEEKS) {
    db.run(
      'INSERT INTO plan_weeks (week_number, phase, focus) VALUES (?, ?, ?)',
      [w.week_number, w.phase, w.focus]
    )
  }

  const wmCount = queryOne(db, 'SELECT COUNT(*) AS cnt FROM week_modules')
  if (wmCount && wmCount.cnt > 0) return

  for (const wm of SEED_WEEK_MODULES) {
    db.run(
      'INSERT INTO week_modules (week_number, module_id, sets, notes, is_basic, day) VALUES (?, ?, ?, ?, ?, ?)',
      [wm.week_number, wm.module_id, wm.sets, wm.notes, wm.is_basic, wm.day ?? null]
    )
  }
}

// ── Exports ──────────────────────────────────────────────────────────────────

module.exports = {
  createDb,
  listModules,
  getModulesByCategory,
  getPlan,
  getWeekDetail,
  getPlanOverview,
  addWeekModule,
  removeWeekModule,
  getWeekModules,
  moveModuleToDay,
  listWorkouts,
  createWorkout,
  deleteWorkout,
  toggleWorkoutComplete,
  getWeekCompletionStats,
  getSetting,
  setSetting,
  getAllSettings,
  seedModules,
  seedPlan,
}
