import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  createFeedController,
  createSessionStore,
  createTeamPull,
  createTeamStore,
  diffLiveRosterFields,
  indexRoster,
  partForRoster,
  seenKeyOf,
} from '../src/client/team-core/index.js'
import { sectionFoldWrites } from '../src/client/team-actions.js'
import { readRescuedForChat } from '../src/client/question-draft.js'
import { legacyKeys, STORAGE } from '../src/client/storage.js'

function makeStorage(initial = {}) {
  const map = new Map(Object.entries(initial))
  return {
    map,
    getItem: k => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)) },
    removeItem: k => { map.delete(k) },
  }
}

test('team-core roster helpers resolve multi-part bots, rooms, and seenKey consistently', () => {
  const indexed = indexRoster({
    revision: 2,
    bots: [{ id: 'bot-a', sessionId: 'bot-a-p2', parts: ['bot-a', 'bot-a-p2'] }],
    rooms: [{ id: 'room-1', sessionId: 'room-1-p2', ownParts: ['room-1', 'room-1-p2'] }],
    agents: [{ id: 'agent-1', sessions: ['cs-1'] }],
  })
  assert.equal(partForRoster(indexed, 'bot-a'), 'bot-a-p2')
  assert.equal(partForRoster(indexed, 'bot-a-p2'), 'bot-a-p2')
  assert.equal(partForRoster(indexed, 'room-1'), 'room-1-p2')
  assert.equal(partForRoster(indexed, 'room-1-p2'), 'room-1-p2')
  assert.equal(partForRoster(indexed, 'unknown'), 'unknown')
  // Group room segments resolve to the stable room id for visit tracking.
  assert.equal(seenKeyOf(indexed, 'bot-a-p2'), 'bot-a')
  assert.equal(seenKeyOf(indexed, 'room-1-p2'), 'room-1')
})

test('team-core pull serializes out-of-order replies, short-circuits unchanged liveKey, and notifies removed chats', async () => {
  const storage = makeStorage()
  const store = createTeamStore({ storage })
  const removedLog = []
  const hydratedLog = []
  const foldWrites = sectionFoldWrites()

  const p1 = Promise.withResolvers()
  const p2 = Promise.withResolvers()
  let callCount = 0
  const call = async (endpoint) => {
    if (endpoint !== 'state') return {}
    callCount += 1
    if (callCount === 1) return p1.promise
    if (callCount === 2) return p2.promise
    if (callCount === 3) {
      return { revision: 2, unchanged: true, liveKey: 'lk-2', connectors: [{ id: 'c1' }] }
    }
    return {
      revision: 3,
      modelsKey: 'm1',
      liveKey: 'lk-3',
      bots: [{ id: 'bot-a', sessionId: 'bot-a', parts: ['bot-a'] }],
      rooms: [],
      agents: [],
      sections: [],
      prefs: { theme: 'ember' },
    }
  }
  const { pull } = createTeamPull({
    call,
    store,
    foldWrites,
    storage,
    onChatsRemoved: gone => removedLog.push(gone),
    onHydrated: indexed => hydratedLog.push(indexed.revision),
  })

  const first = pull()
  const second = pull()
  p2.resolve({
    revision: 2,
    modelsKey: 'm1',
    liveKey: 'lk-2',
    bots: [
      { id: 'bot-a', sessionId: 'bot-a', parts: ['bot-a'] },
      { id: 'bot-b', sessionId: 'bot-b', parts: ['bot-b'] },
    ],
    rooms: [],
    agents: [],
    sections: [],
    connectors: [{ id: 'c1' }],
    prefs: { theme: 'deepseek' },
  })
  assert.equal(await second, true)
  p1.resolve({ revision: 1, modelsKey: 'm1', liveKey: 'lk-1', bots: [], rooms: [] })
  assert.equal(await first, false)
  assert.equal(store.roster.getSnapshot().revision, 2)

  // Same liveKey + unchanged revision returns false without touching roster.
  const beforeSnap = store.roster.getSnapshot()
  assert.equal(await pull(), false)
  assert.equal(store.roster.getSnapshot(), beforeSnap)

  // Revision 3 removes bot-b and persists prefs.
  assert.equal(await pull(), true)
  assert.deepEqual(removedLog, [['bot-b']])
  assert.deepEqual(hydratedLog, [2, 3])
  assert.equal(JSON.parse(storage.getItem('ds-bot:prefs')).theme, 'ember')

  // diffLiveRosterFields detects boolean, nullable, and JSON live fields including speech & memoryReviews.
  const diff = diffLiveRosterFields(
    { readOnly: 'locked', speech: true, memoryReviews: { 'bot-a': { status: 'pending' } } },
    { readOnly: null, speech: false, memoryReviews: {} },
  )
  assert.deepEqual(diff, {
    readOnly: 'locked',
    speech: true,
    memoryReviews: { 'bot-a': { status: 'pending' } },
  })
})

test('team-core session store and feed controller deduplicate replays and manage reconnect state', async () => {
  const storage = makeStorage()
  const store = createTeamStore({ storage })
  store.roster.set(indexRoster({
    revision: 1,
    bots: [
      { id: 'b1', sessionId: 'b1', parts: ['b1'] },
      { id: 'b2', sessionId: 'b2', parts: ['b2'] },
    ],
    rooms: [{ id: 'r1', sessionId: 'r1', ownParts: ['r1'] }],
  }))
  const liveEvents = []
  const sessionStore = createSessionStore({
    store,
    onNoteLive: (sid, kind, val) => liveEvents.push([sid, kind, val]),
  })
  let feedCb = null
  let readCalls = 0
  const feed = createFeedController({
    store,
    sessionStore,
    openFeed: (cb) => { feedCb = cb; return () => {} },
    read: () => { readCalls += 1 },
    onNoteLive: (sid, kind, val) => liveEvents.push([sid, kind, val]),
    reconnectNoticeMs: 20,
  })
  const stop = feed.start()
  try {
    sessionStore.show('b1')
    feedCb('hello', { revision: 1, resumed: true })
    assert.equal(readCalls, 0)
    feedCb('hello', { revision: 1, resumed: false })
    assert.equal(readCalls, 1)

    // Background reply counts once even if replayed on resumed reconnect.
    feedCb('message', { sessionId: 'b2', item: { kind: 'bot', text: 'hi', seq: 10, block: 0, turn: 0, time: 100 } })
    feedCb('message', { sessionId: 'b2', item: { kind: 'bot', text: 'hi', seq: 10, block: 0, turn: 0, time: 100 } })
    assert.equal(sessionStore.sessions.getSnapshot().byId.b2?.replyCount, 1)
    assert.equal(sessionStore.closingReply('b2', 0), 'hi')

    // Stream emits noteLive only on start/end transitions.
    feedCb('stream', { sessionId: 'b1', text: 'a' })
    feedCb('stream', { sessionId: 'b1', text: 'b' })
    feedCb('stream', { sessionId: 'b1', phase: 'end' })
    assert.deepEqual(liveEvents, [['b1', 'reply', { text: true }], ['b1', 'reply', null]])

    // Disconnect notice appears after reconnectNoticeMs and clears on hello.
    feedCb('lost', {})
    assert.equal(sessionStore.connection.getSnapshot().status, 'connected')
    await new Promise(resolve => setTimeout(resolve, 35))
    assert.equal(sessionStore.connection.getSnapshot().status, 'reconnecting')
    feedCb('hello', { revision: 1, resumed: true })
    assert.equal(sessionStore.connection.getSnapshot().status, 'connected')
  } finally {
    stop()
  }
})

test('team-core pull preserves question drafts for rescue when session recovery replaces a surviving Bot part', async () => {
  const storage = makeStorage()
  const store = createTeamStore({ storage })
  const removedLog = []
  store.roster.subscribe(() => {
    store.questionDrafts.reconcileRoster(store.roster.getSnapshot())
  })
  let step = 0
  const { pull } = createTeamPull({
    call: async () => {
      step += 1
      if (step === 1) {
        return {
          revision: 1,
          modelsKey: 'm1',
          liveKey: 'lk-1',
          bots: [{
            id: 'bot-a',
            sessionId: 'bot-a-p2',
            parts: ['bot-a', 'bot-a-p2'],
          }],
          questions: { 'bot-a-p2': { id: 'q1', question: 'Confirm?' } },
          rooms: [],
          agents: [],
        }
      }
      if (step === 2) {
        // Session recovery drops missing part bot-a-p2 and creates bot-a-p3 on surviving bot-a.
        return {
          revision: 2,
          modelsKey: 'm1',
          liveKey: 'lk-2',
          bots: [{
            id: 'bot-a',
            sessionId: 'bot-a-p3',
            parts: ['bot-a', 'bot-a-p3'],
          }],
          questions: {},
          rooms: [],
          agents: [],
        }
      }
      // Deleting bot-a removes both its stable id and its remaining parts.
      return {
        revision: 3,
        modelsKey: 'm1',
        liveKey: 'lk-3',
        bots: [],
        questions: {},
        rooms: [],
        agents: [],
      }
    },
    store,
    storage,
    onChatsRemoved: (gone) => {
      removedLog.push(gone)
      store.questionDrafts.pruneChats(gone)
    },
  })

  await pull()
  store.questionDrafts.noteDraft({
    kind: 'ask_user',
    id: 'q1',
    sessionId: 'bot-a-p2',
    chatId: 'bot-a',
    text: 'my unsent custom answer',
  })

  await pull()
  assert.deepEqual(removedLog, [])
  assert.equal(readRescuedForChat(store.questionDrafts.rescued.getSnapshot(), 'bot-a', 'bot-a-p3'), 'my unsent custom answer')

  await pull()
  assert.deepEqual(removedLog.length, 1)
  assert.equal(removedLog[0].includes('bot-a'), true)
  assert.equal(removedLog[0].includes('bot-a-p3'), true)
})

test('team-core pull does not drop live roster fields on overlapping pulls while avatar hydration is pending', async () => {
  const storage = makeStorage()
  const store = createTeamStore({ storage })
  const slowHydrate = Promise.withResolvers()
  let hydrateCount = 0
  const avatarRefs = {
    hydrate: async (state) => {
      hydrateCount += 1
      if (hydrateCount === 1) return { state, incomplete: true }
      if (hydrateCount === 2) {
        await slowHydrate.promise
        return { state, incomplete: false }
      }
      return { state, incomplete: false }
    },
    clear: () => {},
  }
  let callNum = 0
  const { pull } = createTeamPull({
    call: async () => {
      callNum += 1
      if (callNum === 1) {
        return {
          revision: 1,
          modelsKey: 'm1',
          liveKey: 'lk-1',
          readOnly: null,
          inbox: null,
          bots: [{ id: 'bot-a', sessionId: 'bot-a', parts: ['bot-a'] }],
          rooms: [],
          agents: [],
        }
      }
      return {
        revision: 1,
        modelsKey: 'm1',
        liveKey: 'lk-2',
        readOnly: 'locked',
        inbox: { unread: 2 },
        bots: [{ id: 'bot-a', sessionId: 'bot-a', parts: ['bot-a'] }],
        rooms: [],
        agents: [],
      }
    },
    store,
    storage,
    avatarRefs,
  })

  // Initial pull leaves avatarIncomplete = true at revision 1, liveKey lk-1.
  await pull()
  assert.equal(store.roster.getSnapshot().readOnly, null)

  // Pull #1 receives liveKey lk-2 and stalls inside avatarRefs.hydrate().
  const p1 = pull()
  await new Promise(resolve => setImmediate(resolve))
  // Pull #2 starts concurrently, hydrates immediately with sameState && !avatarsChanged.
  const p2 = pull()
  await p2
  slowHydrate.resolve()
  await p1

  // Live roster fields MUST be applied (never skipped due to premature liveKey advance).
  assert.equal(store.roster.getSnapshot().readOnly, 'locked')
  assert.deepEqual(store.roster.getSnapshot().inbox, { unread: 2 })
})

test('team-core store uses injected storage for migration, sharedMap writes, storage sync events, and pagehide visits', () => {
  const legacyUnreadKey = legacyKeys(STORAGE.unread)[0]
  const storage = makeStorage({
    [legacyUnreadKey]: JSON.stringify({ 'bot-legacy': true }),
  })
  const store = createTeamStore({ storage })
  store.roster.set(indexRoster({
    revision: 1,
    bots: [{ id: 'bot-a', sessionId: 'bot-a-p2', parts: ['bot-a', 'bot-a-p2'] }],
    rooms: [],
  }))

  // Legacy key migrated inside injected storage and read into ui.unread.
  assert.equal(store.ui.getSnapshot().unread['bot-legacy'], true)
  assert.equal(storage.getItem(legacyUnreadKey), null)

  // Writes go to injected storage.
  store.writeUnread('bot-a', true)
  assert.equal(JSON.parse(storage.getItem('ds-bot:unread'))['bot-a'], true)
  store.toggleReaction('msg-1', 0, '👍')
  assert.deepEqual(JSON.parse(storage.getItem('ds-bot:reactions'))['msg-1']['0'], ['👍'])

  // attachWindowListeners syncs unread, reactions, seen, rescuedDrafts and records visits on pagehide.
  const listeners = new Map()
  const fakeWin = {
    addEventListener: (type, fn) => { listeners.set(type, fn) },
    removeEventListener: (type, fn) => { if (listeners.get(type) === fn) listeners.delete(type) },
  }
  const detach = store.attachWindowListeners(fakeWin)
  try {
    store.beginVisit('bot-a-p2')
    listeners.get('pagehide')()
    const seenAfterHide = JSON.parse(storage.getItem('ds-bot:seen'))
    assert.equal(typeof seenAfterHide['bot-a'], 'number')

    // Simulate another window updating unread, reactions, seen, and rescuedDrafts.
    storage.setItem('ds-bot:unread', JSON.stringify({ 'bot-other': true }))
    listeners.get('storage')({ key: 'ds-bot:unread', storageArea: storage })
    assert.deepEqual(store.ui.getSnapshot().unread, { 'bot-other': true })

    storage.setItem('ds-bot:reactions', JSON.stringify({ 'msg-2': { 0: ['🔥'] } }))
    listeners.get('storage')({ key: 'ds-bot:reactions', storageArea: storage })
    assert.deepEqual(store.ui.getSnapshot().reactions, { 'msg-2': { 0: ['🔥'] } })

    const futureSeen = Date.now() + 60_000
    storage.setItem('ds-bot:seen', JSON.stringify({ 'bot-a': futureSeen }))
    listeners.get('storage')({ key: 'ds-bot:seen', storageArea: storage })
    store.beginVisit('bot-a-p2')
    assert.equal(store.ui.getSnapshot().visits['bot-a-p2']?.seen, futureSeen)

    storage.setItem('ds-bot:rescued-drafts', JSON.stringify({ 'bot-a': 'rescued from tab 2' }))
    listeners.get('storage')({ key: 'ds-bot:rescued-drafts', storageArea: storage })
    assert.equal(readRescuedForChat(store.questionDrafts.rescued.getSnapshot(), 'bot-a', 'bot-a-p2'), 'rescued from tab 2')
  } finally {
    detach()
  }
  assert.equal(listeners.size, 0)
})

test('team-core feed controller start/stop is idempotent across duplicate starts and respects chatCovered by default', async () => {
  const storage = makeStorage()
  const store = createTeamStore({ storage })
  store.roster.set(indexRoster({
    revision: 1,
    bots: [{ id: 'b1', sessionId: 'b1', parts: ['b1'] }],
    rooms: [],
  }))
  const sessionStore = createSessionStore({ store })
  const openCalls = []
  const closedCalls = []
  const feed = createFeedController({
    store,
    sessionStore,
    openFeed: (cb) => {
      const idx = openCalls.length
      openCalls.push(cb)
      return () => { closedCalls.push(idx) }
    },
    reconnectNoticeMs: 25,
  })

  const stop1 = feed.start()
  // Arm lostTimer on run #1, then immediately start run #2 without calling stop1().
  openCalls[0]('lost', {})
  const stop2 = feed.start()
  try {
    // Run #1's feed must have been closed when run #2 started.
    assert.deepEqual(closedCalls, [0])
    // Calling stale stop1() must NOT stop run #2.
    stop1()
    assert.deepEqual(closedCalls, [0])

    // Waiting past run #1's lostTimer must NOT flip run #2 to reconnecting.
    await new Promise(resolve => setTimeout(resolve, 40))
    assert.equal(sessionStore.connection.getSnapshot().status, 'connected')

    // Default isCovered treats ui.chatCovered === true as covered so active replies stay unread.
    sessionStore.show('b1')
    store.ui.set(s => ({ ...s, chatCovered: true }))
    openCalls[1]('message', { sessionId: 'b1', item: { kind: 'bot', text: 'covered reply', seq: 1, turn: 0, time: 100 } })
    assert.equal(sessionStore.status.getSnapshot().get('b1')?.completionUnread, true)
  } finally {
    stop2()
  }
  assert.deepEqual(closedCalls, [0, 1])
})
