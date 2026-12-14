const $ = (id) => document.getElementById(id)
const DEFAULT_BASE = 'https://app.trailheadholdings.uk'

function describe(r) {
  if (!r) return '<small>Not run yet.</small>'
  const when = new Date(r.at).toLocaleString()
  if (!r.ok) return `<span class="bad">Problem</span> · ${when}<br><small>${escapeHtml(r.error || 'Unknown error')}</small>`
  return `<span class="ok">Working</span> · ${when}<br><small>${r.conversations} chats checked${r.full ? ' (full sync)' : ''}, ${r.matched} with contacts, ${r.inserted} new messages filed.${r.connectionsRead ? ` ${r.connectionsRead} connections read${r.connectionsDone ? ' (list complete)' : ', more next check'}.` : ''}${r.warning ? ` ${escapeHtml(r.warning)}` : ''}</small>`
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
}

async function render() {
  const { token = '', baseUrl = '', lastRun, history = [] } = await chrome.storage.local.get(['token', 'baseUrl', 'lastRun', 'history'])
  $('token').value = token
  $('baseUrl').value = baseUrl || DEFAULT_BASE
  $('last').innerHTML = describe(lastRun)
  $('history').innerHTML = history
    .slice(1, 8)
    .map((h) => `<li>${new Date(h.at).toLocaleTimeString()} · ${h.ok ? `${h.inserted} filed` : escapeHtml(h.error || 'error')}</li>`)
    .join('')
}

$('save').addEventListener('click', async () => {
  const token = $('token').value.trim()
  const baseUrl = ($('baseUrl').value.trim() || DEFAULT_BASE).replace(/\/+$/, '')
  $('save').disabled = true
  $('note').textContent = 'Checking…'
  try {
    if (baseUrl !== DEFAULT_BASE) {
      const granted = await chrome.permissions.request({ origins: [`${new URL(baseUrl).origin}/*`] })
      if (!granted) throw new Error('Chrome needs permission to reach that address.')
    }
    await chrome.storage.local.set({ token, baseUrl })
    const r = await chrome.runtime.sendMessage({ type: 'run-now' })
    $('note').textContent = r?.ok ? 'Connected. It now runs by itself every few minutes.' : ''
  } catch (err) {
    $('note').textContent = err.message || String(err)
  } finally {
    $('save').disabled = false
    render()
  }
})

$('reset').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'reset' })
  $('note').textContent = 'Cleared. The next check lists your inbox from the top.'
  render()
})

chrome.storage.onChanged.addListener(render)
render()
