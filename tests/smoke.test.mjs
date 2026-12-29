import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'

function createJsenv() {
  const envs = new Map()
  return {
    async create(name, initCode) {
      const events = []
      const ctx = {
        console, Buffer, URL, URLSearchParams, TextEncoder, TextDecoder,
        fetch: globalThis.fetch,
        setTimeout, clearTimeout, setInterval, clearInterval,
        __go_send(event, data) { events.push({ name: event, data }) },
      }
      ctx.globalThis = ctx
      ctx.window = ctx
      ctx.global = ctx
      vm.createContext(ctx)
      if (initCode) vm.runInContext(initCode, ctx)
      envs.set(name, { ctx, events })
    },
    async execute(name, code) {
      const env = envs.get(name)
      if (!env) return { error: 'env not found' }
      try { vm.runInContext(code, env.ctx); return {} } catch (e) { return { error: String(e && e.message || e) } }
    },
    async executeWait(name, code, timeoutMs, waitEvents) {
      const env = envs.get(name)
      if (!env) return { error: 'env not found', events: [] }
      const start = env.events.length
      try { vm.runInContext(code, env.ctx) } catch (e) { return { error: String(e && e.message || e), events: env.events.slice(start) } }
      const deadline = Date.now() + Math.min(timeoutMs || 5000, 3000)
      while (Date.now() < deadline) {
        const events = env.events.slice(start)
        if (events.some(ev => waitEvents.includes(ev.name))) return { events }
        await new Promise(resolve => setTimeout(resolve, 5))
      }
      return { events: env.events.slice(start), error: 'timeout' }
    },
    async destroy(name) { envs.delete(name) },
    async list() { return Array.from(envs.keys()) },
  }
}

const sources = new Map([
  ['https://mock.local/tx.js', `/**\n * @name TX测试源\n * @version 2.1.0\n * @author test\n */\nlx.on(lx.EVENT_NAMES.request, async function(req) {\n  if (req.action === 'musicUrl') return 'https://audio.test/' + req.source + '/' + req.info.type + '/' + req.info.musicInfo.songmid + '.mp3'\n  throw new Error('unsupported')\n})\nlx.send(lx.EVENT_NAMES.inited, { sources: { tx: { type: 'music', actions: ['musicUrl'], qualitys: ['128k', '320k'] } } })\n`],
  ['https://mock.local/fake.js', `/** @name 坏源 @version 1.0.0 */\nlx.on(lx.EVENT_NAMES.request, async function() { throw new Error('bad source') })\nlx.send(lx.EVENT_NAMES.inited, { sources: { wx: { type: 'music', actions: ['musicUrl'], qualitys: ['128k', '320k'] } } })\n`],
])

test('fused plugin: import custom source, resolve URL with quality/purpose, list/delete', async () => {
  const store = new Map()
  const requests = []
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (url, opts) => {
    const u = String(url)
    if (sources.has(u)) return new Response(sources.get(u), { status: 200, headers: { 'content-length': String(sources.get(u).length) } })
    if (u.startsWith('https://audio.test/')) return new Response(new Uint8Array([0xff, 0xfb]), { status: 206, headers: { 'content-type': 'audio/mpeg' } })
    requests.push(u)
    return new Response('{}', { status: 500 })
  }
  const previous = {
    songloft: globalThis.songloft,
    fetch: originalFetch,
  }
  globalThis.songloft = {
    log: { info() { }, warn() { }, error() { } },
    storage: { get: async k => store.get(k) ?? null, set: async (k, v) => { store.set(k, v) }, delete: async k => { store.delete(k) } },
    plugin: { getHostUrl: async () => 'http://localhost', getToken: async () => 'tok' },
    comm: { call: async () => ({}) },
    jsenv: createJsenv(),
    onPush: () => () => { },
  }
  try {
    const code = fs.readFileSync(new URL('../main.js', import.meta.url), 'utf8')
    new Function(code)()
    const call = async (method, path, query, body) => {
      const resp = await globalThis.onHTTPRequest({
        method, path, query: query || '',
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      let parsed = null
      try { parsed = JSON.parse(resp.body) } catch { }
      return { status: resp.statusCode, body: parsed }
    }
    await new Promise(r => setTimeout(r, 50))

    const imported = await call('POST', '/api/sources/import-url', '', { url: 'https://mock.local/tx.js', meta: { scriptName: 'TX测试源', platforms: { tx: { status: 'usable' } }, score: { score: 92 } } })
    assert.equal(imported.status, 200)
    assert.equal(imported.body.code, 0)
    assert.ok(imported.body.data.id)

    const listed = await call('GET', '/api/sources', '')
    assert.equal(listed.body.data.length, 1)
    assert.equal(listed.body.data[0].name, 'TX测试源')
    assert.equal(listed.body.data[0].version, '2.1.0')
    assert.equal(listed.body.data[0].score, 92)
    assert.equal(listed.body.data[0].declared.tx, true)

    const settings = await call('GET', '/api/hunter/lx-settings', '')
    assert.equal(settings.body.playQuality, '320k')
    await call('POST', '/api/hunter/lx-settings', '', { playQuality: '320k', downloadQuality: '128k', autoSwitch: true })

    const sourceData = { platform: 'tx', quality: '320k', songInfo: { songmid: 'abc123', name: '晴天', singer: '周杰伦', source: 'tx' } }
    const play = await call('POST', '/api/music/url', '', { source_data: sourceData, purpose: 'play' })
    assert.equal(play.status, 200)
    assert.equal(play.body.url, 'https://audio.test/tx/320k/abc123.mp3')
    assert.equal(play.body.quality, '320k')

    const download = await call('POST', '/api/music/url', '', { source_data: sourceData, purpose: 'download' })
    assert.equal(download.status, 200)
    assert.equal(download.body.url, 'https://audio.test/tx/128k/abc123.mp3')
    assert.equal(download.body.quality, '128k')

    // string source_data is also accepted
    const fromString = await call('POST', '/api/music/url', '', { source_data: JSON.stringify(sourceData), purpose: 'play' })
    assert.equal(fromString.status, 200)
    assert.ok(fromString.body.url.includes('/tx/320k/abc123.mp3'))

    const del = await call('DELETE', '/api/sources', 'id=' + encodeURIComponent(imported.body.data.id))
    assert.equal(del.status, 200)
    assert.equal((await call('GET', '/api/sources', '')).body.data.length, 0)
  } finally {
    globalThis.fetch = originalFetch
    if (previous.songloft === undefined) delete globalThis.songloft
    else globalThis.songloft = previous.songloft
  }
})
