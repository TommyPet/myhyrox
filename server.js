const express = require('express')
const path = require('path')
const {
  createDb,
  listModules,
  getPlanOverview,
  getWeekDetail,
  addWeekModule,
  removeWeekModule,
  moveModuleToDay,
  listWorkouts,
  createWorkout,
  deleteWorkout,
  toggleWorkoutComplete,
  getAllSettings,
  getSetting,
  setSetting,
  seedModules,
  seedPlan,
} = require('./db')

const DEFAULT_SYSTEM_PROMPT =
  "You are a Hyrox race coach. Analyze the athlete's training completion and suggest adjustments. She's preparing for Hyrox Japan in 3 months, in good shape. Be concise and practical."

function createApp(db, save = () => {}) {
  const app = express()

  app.use(express.json())
  app.use(express.static(path.join(__dirname, 'public')))

  // ── Modules ─────────────────────────────────────────────────────────────────

  app.get('/api/modules', (_req, res) => {
    res.json(listModules(db))
  })

  // ── Plan ────────────────────────────────────────────────────────────────────

  app.get('/api/plan', (_req, res) => {
    res.json(getPlanOverview(db))
  })

  app.get('/api/plan/:week', (req, res) => {
    const weekNumber = Number(req.params.week)
    const detail = getWeekDetail(db, weekNumber)
    if (!detail) return res.status(404).json({ error: 'Week not found' })
    res.json(detail)
  })

  app.put('/api/plan/:week/modules', (req, res) => {
    const weekNumber = Number(req.params.week)
    const { module_id, action } = req.body

    if (!module_id || !action) {
      return res.status(400).json({ error: 'Missing module_id or action' })
    }

    if (action === 'add') {
      const result = addWeekModule(db, weekNumber, module_id, req.body.sets, req.body.notes, 0)
      save()
      return res.status(201).json(result)
    }

    if (action === 'remove') {
      const removed = removeWeekModule(db, weekNumber, module_id)
      if (!removed) return res.status(400).json({ error: 'Cannot remove basic module or module not found' })
      save()
      return res.status(200).json({ ok: true })
    }

    res.status(400).json({ error: 'action must be add or remove' })
  })

  app.put('/api/plan/:week/modules/:moduleId/day', (req, res) => {
    const weekNumber = Number(req.params.week)
    const moduleId = req.params.moduleId
    const { day } = req.body

    if (day !== null && day !== undefined && (day < 1 || day > 7 || !Number.isInteger(day))) {
      return res.status(400).json({ error: 'day must be 1-7 or null' })
    }

    const result = moveModuleToDay(db, weekNumber, moduleId, day ?? null)
    if (!result) return res.status(404).json({ error: 'Module not found in week' })
    save()
    res.json(result)
  })

  // ── Workouts ────────────────────────────────────────────────────────────────

  app.get('/api/workouts', (_req, res) => {
    res.json(listWorkouts(db))
  })

  app.post('/api/workouts', (req, res) => {
    const workout = createWorkout(db, req.body)
    save()
    res.status(201).json(workout)
  })

  app.delete('/api/workouts/:id', (req, res) => {
    const deleted = deleteWorkout(db, Number(req.params.id))
    if (!deleted) return res.status(404).json({ error: 'Workout not found' })
    save()
    res.status(204).end()
  })

  app.post('/api/workouts/:id/complete', (req, res) => {
    const result = toggleWorkoutComplete(db, Number(req.params.id))
    if (!result) return res.status(404).json({ error: 'Workout not found' })
    save()
    res.json(result)
  })

  // ── Settings ────────────────────────────────────────────────────────────────

  const ALLOWED_SETTINGS = [
    'race_date',
    'race_name',
    'claude_api_key',
    'claude_system_prompt',
    'claude_model',
    'plan_start_date',
  ]

  app.get('/api/settings', (_req, res) => {
    res.json(getAllSettings(db))
  })

  app.put('/api/settings', (req, res) => {
    const body = req.body
    for (const [key, value] of Object.entries(body)) {
      if (ALLOWED_SETTINGS.includes(key)) {
        setSetting(db, key, value)
      }
    }
    save()
    res.json(getAllSettings(db))
  })

  // ── Claude Proxy ────────────────────────────────────────────────────────────

  app.post('/api/claude', async (req, res) => {
    const { message } = req.body
    if (!message) {
      return res.status(400).json({ error: 'Missing required field: message' })
    }

    const apiKey = getSetting(db, 'claude_api_key')
    if (!apiKey) {
      return res.status(400).json({ error: 'Claude API key not configured. Set it in Settings.' })
    }

    const model = getSetting(db, 'claude_model') || 'claude-sonnet-4-20250514'
    const systemPrompt = getSetting(db, 'claude_system_prompt') || DEFAULT_SYSTEM_PROMPT

    try {
      const response = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model,
          max_tokens: 1024,
          system: systemPrompt,
          messages: [{ role: 'user', content: message }],
        }),
      })

      if (!response.ok) {
        const err = await response.text()
        return res.status(502).json({ error: `Anthropic API error: ${err}` })
      }

      const data = await response.json()
      const text = data.content && data.content[0] && data.content[0].text
      res.json({ text: text || '' })
    } catch (err) {
      res.status(502).json({ error: `Failed to reach Anthropic API: ${err.message}` })
    }
  })

  return app
}

// ── Entry Point ───────────────────────────────────────────────────────────────

if (require.main === module) {
  (async () => {
    const { db, save } = await createDb('hyrox.db')
    seedModules(db); seedPlan(db); save()
    const app = createApp(db, save)
    app.listen(process.env.PORT || 3001, () => console.log('Hyrox Trainer → http://localhost:3001'))
  })()
}

module.exports = { createApp }
