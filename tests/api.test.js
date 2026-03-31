const { describe, it, before } = require('node:test')
const assert = require('node:assert/strict')
const request = require('supertest')
const { createDb, seedModules, seedPlan } = require('../db')
const { createApp } = require('../server')

let app

before(async () => {
  const { db, save } = await createDb(':memory:')
  seedModules(db)
  seedPlan(db)
  save()
  app = createApp(db, save)
})

describe('GET /api/modules', () => {
  it('returns 15 modules', async () => {
    const res = await request(app).get('/api/modules')
    assert.equal(res.status, 200)
    assert.equal(res.body.length, 15)
  })
})

describe('GET /api/plan', () => {
  it('returns 12 weeks', async () => {
    const res = await request(app).get('/api/plan')
    assert.equal(res.status, 200)
    assert.equal(res.body.length, 12)
  })
})

describe('GET /api/plan/:week', () => {
  it('returns week detail with modules', async () => {
    const res = await request(app).get('/api/plan/1')
    assert.equal(res.status, 200)
    assert.ok(res.body.week)
    assert.equal(res.body.week.week_number, 1)
    assert.ok(Array.isArray(res.body.modules))
    assert.ok(res.body.modules.length > 0)
  })
})

describe('POST /api/workouts', () => {
  it('creates a workout', async () => {
    const res = await request(app)
      .post('/api/workouts')
      .send({ date: '2026-03-30', module_id: 'running', duration_min: 45, notes: 'test' })
    assert.equal(res.status, 201)
    assert.equal(res.body.module_id, 'running')
    assert.equal(res.body.completed, 0)
  })
})

describe('POST /api/workouts/:id/complete', () => {
  it('toggles workout completion', async () => {
    // Create a workout first
    const create = await request(app)
      .post('/api/workouts')
      .send({ date: '2026-03-30', module_id: 'skierg', duration_min: 20 })
    const id = create.body.id

    // Toggle to completed
    const res1 = await request(app).post(`/api/workouts/${id}/complete`)
    assert.equal(res1.status, 200)
    assert.equal(res1.body.completed, 1)

    // Toggle back to incomplete
    const res2 = await request(app).post(`/api/workouts/${id}/complete`)
    assert.equal(res2.status, 200)
    assert.equal(res2.body.completed, 0)
  })
})

describe('DELETE /api/workouts/:id', () => {
  it('returns 204', async () => {
    const create = await request(app)
      .post('/api/workouts')
      .send({ date: '2026-03-30', module_id: 'rowing', duration_min: 20 })
    const id = create.body.id

    const res = await request(app).delete(`/api/workouts/${id}`)
    assert.equal(res.status, 204)
  })
})

describe('GET/PUT /api/settings', () => {
  it('round-trips settings', async () => {
    const putRes = await request(app)
      .put('/api/settings')
      .send({ race_date: '2026-07-01', race_name: 'Hyrox Japan' })
    assert.equal(putRes.status, 200)
    assert.equal(putRes.body.race_date, '2026-07-01')
    assert.equal(putRes.body.race_name, 'Hyrox Japan')

    const getRes = await request(app).get('/api/settings')
    assert.equal(getRes.status, 200)
    assert.equal(getRes.body.race_date, '2026-07-01')
    assert.equal(getRes.body.race_name, 'Hyrox Japan')
  })
})

describe('PUT /api/plan/:week/modules/:moduleId/day', () => {
  it('moves a module to a specific day', async () => {
    const res = await request(app)
      .put('/api/plan/1/modules/running/day')
      .send({ day: 6 })
    assert.equal(res.status, 200)
    assert.equal(res.body.day, 6)
    assert.equal(res.body.module_id, 'running')

    // Restore
    await request(app).put('/api/plan/1/modules/running/day').send({ day: 1 })
  })

  it('sets day to null (unscheduled)', async () => {
    const res = await request(app)
      .put('/api/plan/1/modules/running/day')
      .send({ day: null })
    assert.equal(res.status, 200)
    assert.equal(res.body.day, null)

    // Restore
    await request(app).put('/api/plan/1/modules/running/day').send({ day: 1 })
  })

  it('returns 400 for invalid day', async () => {
    const res = await request(app)
      .put('/api/plan/1/modules/running/day')
      .send({ day: 9 })
    assert.equal(res.status, 400)
  })

  it('returns 404 for nonexistent module', async () => {
    const res = await request(app)
      .put('/api/plan/1/modules/nonexistent/day')
      .send({ day: 3 })
    assert.equal(res.status, 404)
  })
})

describe('PUT /api/plan/:week/modules', () => {
  it('adds an extra module then removes it', async () => {
    // Add extra module
    const addRes = await request(app)
      .put('/api/plan/1/modules')
      .send({ module_id: 'hiit', action: 'add', sets: '3x10min', notes: 'extra' })
    assert.equal(addRes.status, 201)
    assert.equal(addRes.body.module_id, 'hiit')

    // Verify it appears in week detail
    const detail = await request(app).get('/api/plan/1')
    const hiitModule = detail.body.modules.find(m => m.module_id === 'hiit')
    assert.ok(hiitModule)

    // Remove it
    const removeRes = await request(app)
      .put('/api/plan/1/modules')
      .send({ module_id: 'hiit', action: 'remove' })
    assert.equal(removeRes.status, 200)

    // Verify it is gone
    const detail2 = await request(app).get('/api/plan/1')
    const hiitModule2 = detail2.body.modules.find(m => m.module_id === 'hiit')
    assert.equal(hiitModule2, undefined)
  })
})
