import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'

test('discover backend: songs/import dedup, playlists list, direct lyric (kuwo new endpoint)', async () => {
  const store = new Map()
  const created = []
  const membership = new Map()
  let nextSongId = 100
  let nextPlaylistId = 50
  const playlists = [{ id: 20, type: 'normal', name: '网络搜索播放', song_count: 0 }]
  const originalFetch = globalThis.fetch
  const fetched = []
  globalThis.fetch = async (url) => {
    fetched.push(String(url))
    if (String(url).includes('kuwo.cn/openapi/v1/www/lyric/getlyric')) {
      return new Response(JSON.stringify({
        code: 200,
        data: { lrclist: [{ time: '1.00', lineLyric: '第一句' }, { time: '5.50', lineLyric: '第二句' }] },
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    return new Response('{}', { status: 500 })
  }
  const previousSongloft = globalThis.songloft
  globalThis.songloft = {
    log: { info() {}, warn() {}, error() {} },
    storage: { get: async k => store.get(k) ?? null, set: async (k, v) => { store.set(k, v) }, delete: async k => { store.delete(k) } },
    plugin: { getHostUrl: async () => 'http://localhost', getToken: async () => 'tok' },
    comm: { call: async () => ({}) },
    lyrics: { registerProvider() {} },
    jsenv: {
      async create() {}, async execute() { return {} },
      async executeWait() { return { events: [] } }, async destroy() {}, async list() { return [] },
    },
    songs: {
      async create(inputs) {
        return inputs.map(input => {
          const existing = created.find(s => s.dedup_key === input.dedupKey)
          if (existing) return existing
          const song = { id: nextSongId++, type: 'remote', title: input.title, dedup_key: input.dedupKey, source_data: input.sourceData }
          created.push(song)
          return song
        })
      },
    },
    playlists: {
      async list() { return playlists },
      async create(input) {
        const pl = { id: nextPlaylistId++, type: 'normal', name: input.name, song_count: 0 }
        playlists.push(pl)
        return pl
      },
      async addSongs(playlistId, songIds) {
        const set = membership.get(playlistId) || new Set()
        let added = 0, skipped = 0
        for (const id of songIds) {
          if (set.has(id)) skipped++
          else { set.add(id); added++ }
        }
        membership.set(playlistId, set)
        return { added, skipped }
      },
    },
    onPush: () => () => {},
  }
  try {
    const code = fs.readFileSync(new URL('../main.js', import.meta.url), 'utf8')
    new Function(code)()
    const call = async (method, path, query, body) => {
      const resp = await globalThis.onHTTPRequest({
        method, path, query: query || '',
        body: body === undefined ? undefined : JSON.stringify(body),
        headers: {},
      })
      return { status: resp.statusCode, data: JSON.parse(resp.body) }
    }

    const kwSong = { source: 'kw', songmid: '320364', name: '亲爱的小孩', singer: '苏芮', albumName: '亲爱的小孩', interval: '04:23', quality: '320k' }
    const txSong = { source: 'tx', songmid: 'abc123', name: '征服', singer: '那英', quality: '320k' }
    const r1 = await call('POST', '/api/songs/import', '', { songs: [kwSong, kwSong, txSong], playlist_id: 20 })
    assert.equal(r1.status, 200)
    assert.equal(r1.data.data.success, 2)
    assert.equal(r1.data.data.total, 3)
    assert.equal(r1.data.data.skipped, 1)
    assert.equal(r1.data.data.failed, 0)
    assert.equal(created.length, 2)
    assert.equal(created[0].dedup_key, 'kw:320364')
    const sd = JSON.parse(created[0].source_data)
    assert.equal(sd.platform, 'kw')
    assert.equal(sd.songInfo.songmid, '320364')

    // 再次导入同一批：歌单内已存在，全部计入 skipped
    const r2 = await call('POST', '/api/songs/import', '', { songs: [kwSong, txSong], playlist_id: 20 })
    assert.equal(r2.data.data.success, 0)
    assert.equal(r2.data.data.skipped, 2)

    // 新建歌单导入
    const r3 = await call('POST', '/api/songs/import', '', {
      songs: [{ source: 'wy', songmid: '999', name: '可惜不是你', singer: '梁静茹' }],
      new_playlist_name: '老歌精选',
    })
    assert.equal(r3.data.data.success, 1)
    assert.ok(r3.data.data.playlist_id >= 50)

    const over = await call('POST', '/api/songs/import', '', { songs: Array.from({length:501},(_,i)=>({source:'kw',songmid:String(i),name:'x'})), playlist_id: 20 })
    assert.equal(over.status, 400)
    assert.match(over.data.msg, /500/)

    const r4 = await call('GET', '/api/playlists', '')
    assert.equal(r4.data.data.length, 2)
    assert.equal(r4.data.data[1].name, '老歌精选')

    const r5 = await call('GET', '/api/direct/lyric', 'source=kw&musicId=320364')
    assert.equal(r5.status, 200)
    assert.match(r5.data.lyric, /第一句/)
    assert.ok(fetched.some(u => u.includes('kuwo.cn/openapi/v1/www/lyric/getlyric?musicId=320364')))
  } finally {
    globalThis.fetch = originalFetch
    globalThis.songloft = previousSongloft
  }
})
