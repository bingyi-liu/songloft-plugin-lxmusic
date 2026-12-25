import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'

function loadPlugin() {
  const ctx = {
    console, Buffer, URL, URLSearchParams, TextEncoder, TextDecoder,
    fetch: async () => { throw new Error('unexpected fetch') },
    setTimeout, clearTimeout, setInterval, clearInterval,
    Promise, JSON, Math, Date, Map, Set, RegExp, Error, Uint8Array,
    songloft: {
      log: { info() {}, warn() {}, error() {} },
      storage: { get: async () => null, set: async () => {} },
      comm: { call: async () => ({}) },
      lyrics: { registerProvider() {}, unregisterProvider() {} },
      jsenv: { list: async () => [], create: async () => {}, destroy: async () => {} },
      plugin: { getHostUrl: async () => '', getToken: async () => '' },
      onPush: () => () => {},
    },
  }
  ctx.globalThis = ctx
  ctx.window = ctx
  ctx.global = ctx
  vm.createContext(ctx)
  vm.runInContext(fs.readFileSync(new URL('../main.js', import.meta.url), 'utf8'), ctx)
  return ctx
}

test('weekly and monthly schedules compute the right next run time', () => {
  const ctx = loadPlugin()
  // 2026-12-24 is a Thursday.
  const base = new Date(2026, 11, 24, 17, 0, 0).getTime()
  const next = (spec) => new Date(ctx.computeNextRunAt(spec, base))

  // Thursday later today vs. next week after the time already passed.
  assert.equal(next({ mode: 'weekly', weekday: 4, time: '18:00' }).getDate(), 24)
  assert.equal(next({ mode: 'weekly', weekday: 4, time: '16:00' }).getDate(), 31)
  assert.equal(next({ mode: 'weekly', weekday: 1, time: '03:00' }).getDate(), 28)
  assert.equal(next({ mode: 'weekly', weekday: 7, time: '03:00' }).getDay(), 0)

  // Monthly on the 1st: December's slot already passed, so January 1 next year.
  const jan = next({ mode: 'monthly', dayOfMonth: 1, time: '03:00' })
  assert.equal(jan.getFullYear(), 2027)
  assert.equal(jan.getMonth(), 0)
  assert.equal(jan.getDate(), 1)

  // Day 31 clamps to the last day of shorter months.
  const febBase = new Date(2026, 0, 31, 4, 0, 0).getTime()
  const feb = new Date(ctx.computeNextRunAt({ mode: 'monthly', dayOfMonth: 31, time: '03:00' }, febBase))
  assert.equal(feb.getMonth(), 1)
  assert.equal(feb.getDate(), 28)
})

test('source ranking prefers high success rate and low latency, demotes failures below untested sources', () => {
  const ctx = loadPlugin()
  const fast = { id: 'fast', score: 65, order: 3, health: { success: 4, fail: 0, history: [{ ok: 1, ms: 400 }, { ok: 1, ms: 600 }, { ok: 1, ms: 500 }] } }
  const slow = { id: 'slow', score: 65, order: 1, health: { success: 4, fail: 0, history: [{ ok: 1, ms: 2800 }, { ok: 1, ms: 3200 }, { ok: 1, ms: 3000 }] } }
  const failing = { id: 'failing', score: 65, order: 0, health: { success: 1, fail: 1, history: [{ ok: 0, ms: 5000 }, { ok: 1, ms: 1500 }] } }
  const unseen = { id: 'unseen', score: 65, order: 2 }
  const sorted = [slow, failing, unseen, fast].sort((a, b) => ctx.lxCompareSourcesForPlatform(a, b, 'tx')).map(s => s.id)
  assert.deepEqual(sorted, ['fast', 'slow', 'unseen', 'failing'])
})
