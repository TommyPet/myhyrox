const { describe, it, before } = require('node:test')
const assert = require('node:assert/strict')
const {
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
} = require('../db')

let db

before(async () => {
  const result = await createDb(':memory:')
  db = result.db
  seedModules(db)
  seedPlan(db)
})

describe('Schema', () => {
  it('creates all 5 tables', () => {
    const tables = []
    const stmt = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
    while (stmt.step()) tables.push(stmt.getAsObject().name)
    stmt.free()

    assert.ok(tables.includes('modules'), 'modules table exists')
    assert.ok(tables.includes('plan_weeks'), 'plan_weeks table exists')
    assert.ok(tables.includes('week_modules'), 'week_modules table exists')
    assert.ok(tables.includes('workouts'), 'workouts table exists')
    assert.ok(tables.includes('settings'), 'settings table exists')
  })
})

describe('seedModules', () => {
  it('creates 15 modules (10 basic + 5 extra)', () => {
    const all = listModules(db)
    assert.equal(all.length, 15)

    const basic = getModulesByCategory(db, 'basic')
    assert.equal(basic.length, 10)

    const extra = getModulesByCategory(db, 'extra')
    assert.equal(extra.length, 5)
  })

  it('does not duplicate when called again', () => {
    seedModules(db)
    assert.equal(listModules(db).length, 15)
  })
})

describe('seedPlan', () => {
  it('creates 12 weeks with module assignments', () => {
    const weeks = getPlan(db)
    assert.equal(weeks.length, 12)

    // Every week should have at least one module assigned
    for (const w of weeks) {
      const mods = getWeekModules(db, w.week_number)
      assert.ok(mods.length > 0, `Week ${w.week_number} has modules`)
    }
  })

  it('does not duplicate when called again', () => {
    seedPlan(db)
    assert.equal(getPlan(db).length, 12)
  })
})

describe('Workouts', () => {
  it('createWorkout + listWorkouts round-trip', () => {
    const w = createWorkout(db, {
      date: '2026-03-01',
      module_id: 'running',
      duration_min: 45,
      notes: 'Felt good',
      completed: true,
    })
    assert.ok(w.id)
    assert.equal(w.date, '2026-03-01')
    assert.equal(w.module_id, 'running')
    assert.equal(w.duration_min, 45)
    assert.equal(w.completed, 1)

    const all = listWorkouts(db)
    assert.ok(all.length >= 1)
    assert.ok(all.some(x => x.id === w.id))
  })

  it('deleteWorkout removes a workout', () => {
    const w = createWorkout(db, {
      date: '2026-03-02',
      module_id: 'skierg',
      duration_min: 20,
    })
    assert.equal(deleteWorkout(db, w.id), true)
    assert.equal(deleteWorkout(db, w.id), false) // already gone
  })
})

describe('toggleWorkoutComplete', () => {
  it('toggles the completed flag', () => {
    const w = createWorkout(db, {
      date: '2026-03-03',
      module_id: 'rowing',
      duration_min: 20,
      completed: false,
    })
    assert.equal(w.completed, 0)

    const toggled = toggleWorkoutComplete(db, w.id)
    assert.equal(toggled.completed, 1)

    const toggledBack = toggleWorkoutComplete(db, w.id)
    assert.equal(toggledBack.completed, 0)
  })

  it('returns null for nonexistent workout', () => {
    assert.equal(toggleWorkoutComplete(db, 99999), null)
  })
})

describe('getWeekModules', () => {
  it('returns modules for a week with joined info', () => {
    const mods = getWeekModules(db, 1)
    assert.ok(mods.length >= 3)

    const first = mods[0]
    assert.ok(first.name, 'has joined name')
    assert.ok(first.icon, 'has joined icon')
    assert.ok(first.category, 'has joined category')
    assert.ok(first.module_id, 'has module_id')
    assert.ok(first.week_number, 'has week_number')
  })

  it('returns day field for each module', () => {
    const mods = getWeekModules(db, 1)
    const running = mods.find(m => m.module_id === 'running')
    assert.equal(running.day, 1, 'running is on Monday')

    const skierg = mods.find(m => m.module_id === 'skierg')
    assert.equal(skierg.day, 3, 'skierg is on Wednesday')
  })
})

describe('moveModuleToDay', () => {
  it('changes the day of a module', () => {
    const result = moveModuleToDay(db, 1, 'running', 6)
    assert.ok(result)
    assert.equal(result.day, 6)
    assert.equal(result.module_id, 'running')

    // Verify via getWeekModules
    const mods = getWeekModules(db, 1)
    const running = mods.find(m => m.module_id === 'running')
    assert.equal(running.day, 6)

    // Restore original day
    moveModuleToDay(db, 1, 'running', 1)
  })

  it('sets day to null (unscheduled)', () => {
    const result = moveModuleToDay(db, 1, 'running', null)
    assert.ok(result)
    assert.equal(result.day, null)

    // Restore original day
    moveModuleToDay(db, 1, 'running', 1)
  })

  it('returns null for nonexistent module', () => {
    const result = moveModuleToDay(db, 1, 'nonexistent', 3)
    assert.equal(result, null)
  })
})

describe('addWeekModule / removeWeekModule', () => {
  it('adds an extra module to a week', () => {
    const before_count = getWeekModules(db, 1).length
    const added = addWeekModule(db, 1, 'hiit', '3x10min', 'Extra conditioning', false)
    assert.ok(added.id)
    assert.equal(added.is_basic, 0)

    const after = getWeekModules(db, 1)
    assert.equal(after.length, before_count + 1)
  })

  it('removes an extra module from a week', () => {
    const before_count = getWeekModules(db, 1).length
    const removed = removeWeekModule(db, 1, 'hiit')
    assert.equal(removed, true)
    assert.equal(getWeekModules(db, 1).length, before_count - 1)
  })

  it('refuses to remove a basic module', () => {
    const removed = removeWeekModule(db, 1, 'running')
    assert.equal(removed, false)
  })

  it('returns false for nonexistent module', () => {
    const removed = removeWeekModule(db, 1, 'nonexistent')
    assert.equal(removed, false)
  })
})

describe('Settings', () => {
  it('get/set round-trip', () => {
    assert.equal(getSetting(db, 'theme'), null)
    setSetting(db, 'theme', 'dark')
    assert.equal(getSetting(db, 'theme'), 'dark')
  })

  it('setSetting overwrites existing', () => {
    setSetting(db, 'theme', 'light')
    assert.equal(getSetting(db, 'theme'), 'light')
  })

  it('getAllSettings returns all', () => {
    setSetting(db, 'plan_start_date', '2026-01-05')
    const all = getAllSettings(db)
    assert.equal(all.theme, 'light')
    assert.equal(all.plan_start_date, '2026-01-05')
  })
})
