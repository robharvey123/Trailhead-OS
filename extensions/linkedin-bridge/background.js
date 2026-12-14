// Trailhead LinkedIn bridge: reads Rob's LinkedIn inbox from his own Chrome
// (his session, IP and browser) every few minutes and posts what changed to
// Trailhead OS, which decides what to keep. The OS tells it which chats it
// wants messages for (only chats with a CRM contact in them), and serves the
// LinkedIn query ids, so a LinkedIn change is fixed by a deploy.
//
// Calls per run: /me (once a day), one inbox listing, a few message fetches
// for chats that changed, and a few profile lookups for new people. Never
// sends, reads or marks anything on LinkedIn beyond that.

const VERSION = chrome.runtime.getManifest().version
const LI = 'https://www.linkedin.com'
const GRAPHQL = `${LI}/voyager/api/voyagerMessagingGraphQL/graphql`
const ALARM = 'poll'
const IDLE_EVERY = 4 // when the Mac is idle or locked, only run every Nth alarm
const DEFAULT_CONFIG = {
  queryIds: {
    conversations: 'messengerConversations.0d5e6781bbee71c3e51c8843c6519f48',
    conversationsWithSyncToken: 'messengerConversations.74c17e85611b60b7ba2700481151a316',
    conversationsWithCursor: 'messengerConversations.9501074288a12f3ae9e3c7ea243bccbf',
    messagesByAnchorTimestamp: 'messengerMessages.d8ea76885a52fd5dc5c317078ab7c977',
  },
  pollMinutes: 4,
  resolveHandles: true,
  resetSyncToken: false,
  maxFetchesPerRun: 12,
  fullSyncPages: 3,
  // The OS turns this on and sends the details (see lib/messaging/linkedin/bridge.ts).
  connections: { enabled: false },
}
const X_LI_TRACK = JSON.stringify({
  clientVersion: '1.13.40953',
  mpVersion: '1.13.40953',
  osName: 'web',
  deviceFormFactor: 'DESKTOP',
  mpName: 'voyager-web',
  displayDensity: 2,
  displayWidth: 2880,
  displayHeight: 1800,
})
const MAX_CONV_CACHE = 400
const MAX_HANDLE_LOOKUPS = 5

class LoggedOut extends Error {}

// ---------------------------------------------------------------------------
// Storage
// ---------------------------------------------------------------------------
const get = (keys) => chrome.storage.local.get(keys)
const set = (obj) => chrome.storage.local.set(obj)

async function settings() {
  const s = await get(['baseUrl', 'token'])
  return { baseUrl: (s.baseUrl || 'https://app.trailheadholdings.uk').replace(/\/+$/, ''), token: s.token || '' }
}

async function log(entry) {
  const { history = [] } = await get('history')
  history.unshift({ at: new Date().toISOString(), ...entry })
  await set({ history: history.slice(0, 20), lastRun: { at: new Date().toISOString(), ...entry } })
}

// ---------------------------------------------------------------------------
// LinkedIn: requests go out with the extension as initiator, so a session rule
// makes them look like LinkedIn's own messaging page (Origin and Referer).
// ---------------------------------------------------------------------------
async function installHeaderRules() {
  try {
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [1],
      addRules: [
        {
          id: 1,
          priority: 1,
          action: {
            type: 'modifyHeaders',
            requestHeaders: [
              { header: 'origin', operation: 'set', value: LI },
              { header: 'referer', operation: 'set', value: `${LI}/messaging/` },
            ],
          },
          condition: {
            urlFilter: '||www.linkedin.com/',
            initiatorDomains: [chrome.runtime.id],
            resourceTypes: ['xmlhttprequest'],
          },
        },
      ],
    })
  } catch (err) {
    console.warn('Header rule not installed:', err)
  }
}

async function csrfToken() {
  const li = await chrome.cookies.get({ url: LI, name: 'li_at' })
  const js = await chrome.cookies.get({ url: LI, name: 'JSESSIONID' })
  if (!li || !js) throw new LoggedOut('Not signed in to LinkedIn in Chrome')
  return js.value.replace(/^"|"$/g, '')
}

let pageInstance = null
function liHeaders(csrf, accept) {
  if (!pageInstance) {
    const bytes = crypto.getRandomValues(new Uint8Array(16))
    pageInstance = `urn:li:page:d_flagship3_messaging_conversation_detail;${btoa(String.fromCharCode(...bytes))}`
  }
  return {
    accept,
    'csrf-token': csrf,
    'x-li-lang': 'en_US',
    'x-li-page-instance': pageInstance,
    'x-li-track': X_LI_TRACK,
    'x-restli-protocol-version': '2.0.0',
  }
}

async function liGet(url, csrf, accept = 'application/graphql') {
  const res = await fetch(url, { method: 'GET', credentials: 'include', headers: liHeaders(csrf, accept), redirect: 'manual' })
  if (res.status === 401 || res.type === 'opaqueredirect') throw new LoggedOut('LinkedIn says the session has ended')
  if (!res.ok) {
    const u = new URL(url)
    const query = (u.searchParams.get('queryId') || '').split('.')[0]
    const detail = (await res.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 160)
    const err = new Error(`LinkedIn answered ${res.status} for ${query || u.pathname}${detail ? ` (${detail})` : ''}`)
    err.status = res.status
    throw err
  }
  return res.json()
}

/**
 * Escape a value for LinkedIn's Rest.li variables, like Go's url.QueryEscape.
 * encodeURIComponent leaves ( ) ! * ' raw, and a raw ( or ) inside a chat urn
 * breaks the variables syntax, so LinkedIn answers 400.
 */
const liEscape = (v) => encodeURIComponent(v).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())

const graphql = (queryId, variables) => {
  const vars = `(${Object.entries(variables)
    .filter(([, v]) => v !== '' && v != null)
    .map(([k, v]) => `${k}:${v}`)
    .join(',')})`
  return `${GRAPHQL}?queryId=${queryId}&variables=${vars}`
}

async function me(csrf) {
  const { meCache } = await get('meCache')
  if (meCache && Date.now() - meCache.at < 24 * 3600 * 1000) return meCache.body
  const body = await liGet(`${LI}/voyager/api/me`, csrf, 'application/json')
  await set({ meCache: { at: Date.now(), body } })
  return body
}

function memberIdOfMe(body) {
  const urn = body?.miniProfile?.dashEntityUrn || ''
  const m = /fsd_profile:([^,)\s]+)/.exec(urn)
  return m ? m[1] : (body?.miniProfile?.entityUrn || '').split(':').pop() || null
}

const memberIdOf = (urn) => (/fsd_profile:([^,)\s]+)/.exec(urn || '') || [])[1] || null

/** Vanity names (linkedin.com/in/<name>) for people we have not looked up yet. */
async function resolveHandles(csrf, conversations, enabled, selfId) {
  const { handles = {} } = await get('handles')
  if (!enabled) return handles
  let looked = 0
  for (const c of conversations) {
    for (const p of c.conversationParticipants || []) {
      const id = memberIdOf(p.entityUrn)
      if (!id || id === selfId || id in handles || !p.participantType?.member || looked >= MAX_HANDLE_LOOKUPS) continue
      looked++
      try {
        const body = await liGet(`${LI}/voyager/api/identity/dash/profiles/${liEscape(`urn:li:fsd_profile:${id}`)}`, csrf, 'application/json')
        handles[id] = body?.publicIdentifier || null
      } catch (err) {
        if (err instanceof LoggedOut) throw err
        handles[id] = null
      }
      await sleep(400 + Math.random() * 800)
    }
  }
  await set({ handles })
  return handles
}

async function rememberConversations(conversations) {
  const { convs = {} } = await get('convs')
  for (const c of conversations) {
    if (!c.entityUrn) continue
    convs[c.entityUrn] = {
      entityUrn: c.entityUrn,
      title: c.title || null,
      groupChat: !!c.groupChat,
      categories: c.categories || [],
      conversationParticipants: c.conversationParticipants || [],
      lastActivityAt: c.lastActivityAt || null,
    }
  }
  const entries = Object.values(convs).sort((a, b) => (b.lastActivityAt || 0) - (a.lastActivityAt || 0)).slice(0, MAX_CONV_CACHE)
  await set({ convs: Object.fromEntries(entries.map((c) => [c.entityUrn, c])) })
  return Object.fromEntries(entries.map((c) => [c.entityUrn, c]))
}

// ---------------------------------------------------------------------------
// Trailhead OS
// ---------------------------------------------------------------------------
async function post(payload) {
  const { baseUrl, token } = await settings()
  const res = await fetch(`${baseUrl}/api/webhooks/linkedin`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ version: VERSION, ...payload }),
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) {
    const err = new Error(body.error || `Trailhead OS answered ${res.status}`)
    err.status = res.status
    throw err
  }
  return body
}

// ---------------------------------------------------------------------------
// One run
// ---------------------------------------------------------------------------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let running = false

async function run({ manual = false } = {}) {
  if (running) return
  running = true
  try {
    const { token } = await settings()
    if (!token) {
      await log({ ok: false, error: 'Paste your bridge token from Trailhead OS Settings > Integrations > LinkedIn.' })
      return
    }

    if (!manual) {
      // Quieter when nobody is at the Mac, like a person would be.
      const state = await chrome.idle.queryState(600)
      if (state !== 'active') {
        const { idleSkips = 0 } = await get('idleSkips')
        if (idleSkips + 1 < IDLE_EVERY) {
          await set({ idleSkips: idleSkips + 1 })
          return
        }
      }
      await set({ idleSkips: 0 })
      await sleep(Math.random() * 40000) // jitter
    }

    const csrf = await csrfToken()
    const meBody = await me(csrf)
    const memberId = memberIdOfMe(meBody)
    if (!memberId) throw new Error('Could not read your LinkedIn member id')
    const mailboxUrn = liEscape(`urn:li:fsd_profile:${memberId}`)

    let { config = DEFAULT_CONFIG, syncToken = '' } = await get(['config', 'syncToken'])
    config = { ...DEFAULT_CONFIG, ...config, queryIds: { ...DEFAULT_CONFIG.queryIds, ...(config.queryIds || {}) } }
    if (!(await get('helloAt')).helloAt) {
      const hello = await post({ type: 'hello', me: meBody })
      config = { ...config, ...hello.config, queryIds: { ...config.queryIds, ...(hello.config?.queryIds || {}) } }
      await set({ config, helloAt: Date.now() })
    }

    let full = !syncToken || !!config.resetSyncToken
    let page
    try {
      page = await liGet(
        full
          ? graphql(config.queryIds.conversations, { mailboxUrn })
          : graphql(config.queryIds.conversationsWithSyncToken, { mailboxUrn, syncToken }),
        csrf
      )
    } catch (err) {
      if (err instanceof LoggedOut || full) throw err
      // An expired sync token: list from the top instead.
      full = true
      syncToken = ''
      await sleep(1000 + Math.random() * 1000)
      page = await liGet(graphql(config.queryIds.conversations, { mailboxUrn }), csrf)
    }
    const data = page?.data?.messengerConversationsBySyncToken
    if (!data) throw new Error('LinkedIn inbox listing came back empty (query id may have changed)')
    let conversations = data.elements || []
    const newToken = data.metadata?.newSyncToken || syncToken

    // A full sync also reads a few older pages, so quieter chats with contacts get filed.
    if (full && config.queryIds.conversationsWithCursor) {
      let before = Math.min(...conversations.map((c) => c.lastActivityAt || Date.now()))
      for (let i = 1; i < (config.fullSyncPages || 1) && conversations.length && Number.isFinite(before); i++) {
        await sleep(800 + Math.random() * 1200)
        const older = await liGet(
          graphql(config.queryIds.conversationsWithCursor, {
            mailboxUrn,
            lastUpdatedBefore: String(before),
            count: '20',
            query: '(predicateUnions:List((conversationCategoryPredicate:(category:PRIMARY_INBOX))))',
          }),
          csrf
        ).catch(() => null)
        const els = older?.data?.messengerConversationsByCategoryQuery?.elements || []
        if (!els.length) break
        conversations = conversations.concat(els)
        before = Math.min(...els.map((c) => c.lastActivityAt || before))
      }
    }

    const convs = await rememberConversations(conversations)
    const handles = await resolveHandles(csrf, conversations, config.resolveHandles !== false, memberId)
    const synced = await post({ type: 'sync', me: meBody, conversations, handles, full })
    if (synced.config) {
      config = { ...config, ...synced.config, queryIds: { ...config.queryIds, ...(synced.config.queryIds || {}) } }
    }
    await set({ syncToken: newToken, config })

    let fetched = 0
    let inserted = 0
    let failed = 0
    let lastFailure = null
    for (const f of (synced.fetch || []).slice(0, config.maxFetchesPerRun || 12)) {
      await sleep(600 + Math.random() * 1400)
      let body
      try {
        body = await liGet(
          graphql(config.queryIds.messagesByAnchorTimestamp, {
            deliveredAt: String(Date.now()),
            conversationUrn: liEscape(f.conversationUrn),
            countBefore: String(f.count || 20),
            countAfter: '0',
          }),
          csrf
        )
      } catch (err) {
        // One chat that LinkedIn refuses should not stop the rest.
        if (err instanceof LoggedOut) throw err
        failed++
        lastFailure = err.message || String(err)
        continue
      }
      const elements = body?.data?.messengerMessagesByAnchorTimestamp?.elements || []
      const messages = f.since ? elements.filter((m) => (m.deliveredAt || 0) > f.since) : elements
      const conversation = convs[f.conversationUrn] || { entityUrn: f.conversationUrn }
      const r = await post({ type: 'messages', me: meBody, conversation, messages, handles })
      fetched++
      inserted += r.inserted || 0
    }

    // Your connections list, a few pages a run, so the OS can match contacts to profiles.
    let connections = null
    try {
      connections = await readConnections(csrf, meBody, config)
    } catch (err) {
      if (err instanceof LoggedOut) throw err
      connections = { warning: err.message || String(err) }
    }
    if (connections?.config) config = { ...config, ...connections.config, queryIds: { ...config.queryIds, ...(connections.config.queryIds || {}) } }
    if (connections?.config) await set({ config })

    await reschedule(config.pollMinutes)
    if (failed && !fetched) throw new Error(lastFailure)
    await log({ ok: true, conversations: conversations.length, matched: synced.matched || 0, fetched, inserted, full,
      failed,
      connectionsRead: connections?.read || 0,
      connectionsDone: !!connections?.done,
      ...(failed || connections?.warning ? { warning: [failed ? lastFailure : null, connections?.warning ? `Connections: ${connections.warning}` : null].filter(Boolean).join(' · ') } : {}),
    })
  } catch (err) {
    if (err instanceof LoggedOut) {
      const { reportedLogout } = await get('reportedLogout')
      if (!reportedLogout) {
        await post({ type: 'status', state: 'logged_out' }).catch(() => undefined)
        await set({ reportedLogout: true, meCache: null })
      }
      await log({ ok: false, error: err.message })
      return
    }
    if (err.status === 401 || err.status === 410) await set({ helloAt: null })
    await log({ ok: false, error: err.message || String(err) })
  } finally {
    if ((await get('lastRun')).lastRun?.ok) await set({ reportedLogout: false })
    running = false
  }
}

/**
 * Pages through your connections the way the My Network page does: the whole
 * list once (a few pages per run, with pauses), then just the newest page once
 * a day. Raw pages go to the OS, which reads names and profile links.
 */
async function readConnections(csrf, meBody, config) {
  const c = config.connections || {}
  if (!c.enabled || !c.path || !c.decorationId) return null
  const now = Date.now()
  let { connStart = 0, connDoneAt = 0, connCheckedAt = 0 } = await get(['connStart', 'connDoneAt', 'connCheckedAt'])
  if (c.restart) {
    connStart = 0
    connDoneAt = 0
  }
  const refresh = !!connDoneAt
  if (refresh && now - connCheckedAt < (c.refreshHours || 24) * 3600_000) return null

  const size = c.pageSize || 40
  const pages = refresh ? 1 : c.pagesPerRun || 4
  let read = 0
  let done = false
  let reply = null
  for (let i = 0; i < pages && !done; i++) {
    await sleep(1500 + Math.random() * 2500)
    const start = refresh ? 0 : connStart
    const url = `${LI}${c.path}?decorationId=${c.decorationId}&count=${size}&q=search&sortType=RECENTLY_ADDED&start=${start}`
    const page = await liGet(url, csrf, 'application/vnd.linkedin.normalized+json+2.1')
    const n = (page?.data?.['*elements'] || page?.elements || page?.data?.elements || []).length
    done = n < size
    read += n
    reply = await post({ type: 'connections', me: meBody, page, start, done: !refresh && done, refresh })
    if (n > 0 && reply?.saved === 0) throw new Error('the OS could not read names from LinkedIn\'s connections page')
    if (!refresh) connStart = done ? 0 : connStart + size
    if (refresh) done = true
  }
  await set({
    connStart,
    connCheckedAt: now,
    connDoneAt: refresh ? connDoneAt : done ? now : connDoneAt,
  })
  return { read, done: refresh || done, config: reply?.config || null }
}

async function reschedule(minutes) {
  const period = Math.max(2, Number(minutes) || DEFAULT_CONFIG.pollMinutes)
  const alarm = await chrome.alarms.get(ALARM)
  if (!alarm || alarm.periodInMinutes !== period) await chrome.alarms.create(ALARM, { delayInMinutes: period, periodInMinutes: period })
}

// ---------------------------------------------------------------------------
// Wiring
// ---------------------------------------------------------------------------
chrome.runtime.onInstalled.addListener(async () => {
  await installHeaderRules()
  await reschedule(DEFAULT_CONFIG.pollMinutes)
  const { token } = await settings()
  if (!token) chrome.runtime.openOptionsPage()
})

chrome.runtime.onStartup.addListener(async () => {
  await installHeaderRules()
  await reschedule(DEFAULT_CONFIG.pollMinutes)
})

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== ALARM) return
  await installHeaderRules()
  await run()
})

chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage())

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg?.type === 'run-now') {
    installHeaderRules()
      .then(() => set({ helloAt: null }))
      .then(() => run({ manual: true }))
      .then(() => get('lastRun'))
      .then((r) => reply(r.lastRun))
    return true
  }
  if (msg?.type === 'reset') {
    set({ syncToken: '', helloAt: null, meCache: null, reportedLogout: false, connStart: 0, connDoneAt: 0, connCheckedAt: 0 }).then(() => reply({ ok: true }))
    return true
  }
  return false
})
