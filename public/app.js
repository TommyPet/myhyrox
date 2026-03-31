// Active navigation highlighting
document.addEventListener('DOMContentLoaded', () => {
  const path = window.location.pathname.replace(/\/$/, '') || '/'
  const pageMap = { '/': 'dashboard', '/index.html': 'dashboard', '/plan.html': 'plan', '/week.html': 'week', '/settings.html': 'settings' }
  const current = pageMap[path] || 'dashboard'
  document.querySelectorAll('[data-page]').forEach(el => {
    if (el.dataset.page === current) el.classList.add('active')
  })
})

// API helpers (same as marathon)
const api = {
  async get(path) {
    const res = await fetch(path)
    if (!res.ok) throw new Error(`GET ${path} failed: ${res.status}`)
    return res.json()
  },
  async post(path, body) {
    const res = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    if (!res.ok) { const err = await res.json().catch(() => ({ error: res.statusText })); throw new Error(err.error || res.statusText) }
    return res.json()
  },
  async put(path, body) {
    const res = await fetch(path, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    if (!res.ok) { const err = await res.json().catch(() => ({ error: res.statusText })); throw new Error(err.error || res.statusText) }
    return res.json()
  },
  async delete(path) {
    const res = await fetch(path, { method: 'DELETE' })
    if (!res.ok) throw new Error(`DELETE ${path} failed: ${res.status}`)
    return res.status === 204 ? null : res.json()
  },
}

function formatDate(dateStr) {
  if (!dateStr) return '—'
  return new Date(dateStr + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
}

function formatDuration(min) {
  if (!min) return '—'
  const h = Math.floor(min / 60)
  const m = Math.round(min % 60)
  return h > 0 ? `${h}h ${m}m` : `${m}m`
}

function phaseBadge(phase) {
  const map = { base: 'phase-base', build: 'phase-build', peak: 'phase-peak', taper: 'phase-taper' }
  return `<span class="phase-badge ${map[phase] || ''}">${phase}</span>`
}

function categoryBadge(category) {
  return `<span class="type-badge ${category === 'basic' ? 'cat-basic' : 'cat-extra'}">${category}</span>`
}

function completionBar(completed, total) {
  const pct = total > 0 ? Math.round((completed / total) * 100) : 0
  return `<div class="completion-bar"><div class="completion-fill" style="width:${pct}%"></div></div>`
}
