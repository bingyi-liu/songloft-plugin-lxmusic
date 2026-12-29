'use strict';
/* 落雪音源（融合版）—— 自定义源运行时 / 平台发现适配 / 取链与自动换源 / 码率设置 */

// ============ 通用小工具 ============
function lxParseBody(req) {
  if (!req || !req.body) return {}
  if (typeof req.body === 'object' && !(req.body instanceof Uint8Array)) return req.body
  try {
    var text = typeof req.body === 'string' ? req.body : String.fromCharCode.apply(null, Array.from(req.body))
    return JSON.parse(text)
  } catch (e) { return {} }
}
function lxEnvelope(data) { return { code: 0, msg: '', data: data } }
function lxErrEnv(msg) { return { code: 500, msg: String(msg || 'error'), data: null } }
function lxStr(v) { return typeof v === 'string' ? v : (typeof v === 'number' ? String(v) : '') }
function lxNum(v) { var n = Number(v); return Number.isFinite(n) ? n : 0 }
function lxClock(seconds) {
  var s = Math.max(0, Math.round(lxNum(seconds)))
  var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60
  return (h > 0 ? String(h).padStart(2, '0') + ':' : '') + String(m).padStart(2, '0') + ':' + String(sec).padStart(2, '0')
}
function lxTimeout(promise, ms, label) {
  var timer
  return Promise.race([
    promise,
    new Promise(function (_, reject) {
      timer = setTimeout(function () { reject(new Error((label || '操作') + '超时')) }, ms)
    })
  ]).finally(function () { if (timer) clearTimeout(timer) })
}
function lxNormalizeTitle(s) { return String(s || '').toLowerCase().replace(/[\s"'.,，。&、()（）~\-<>|/\\\[\]!！?？:：]+/g, '') }
function lxNormalizeName(s) { return String(s || '').toLowerCase().replace(/[^0-9a-z\u4e00-\u9fa5]+/g, '') }

// ============ 内置日志与设置 ============
var lxLogs = []
var LX_STORAGE_SOURCES = 'lx_sources_v2'
var LX_STORAGE_SETTINGS = 'lx_settings_v1'
var lxState = { loaded: false, sources: [], settings: null, saveTimer: null }
var LX_QUALITIES = ['128k', '320k', 'flac', 'flac24bit']

function lxAddLog(msg) {
  lxLogs.push({ message: String(msg), time: Date.now() })
  if (lxLogs.length > 300) lxLogs.splice(0, lxLogs.length - 300)
  try { songloft.log.info('[lxmusic] ' + msg) } catch (e) { }
}
function lxDefaultSettings() {
  return { playQuality: '320k', downloadQuality: '320k', autoSwitch: true, switchTimeoutSec: 6 }
}
function lxNormalizeSettings(input) {
  var base = lxDefaultSettings()
  if (input && typeof input === 'object') {
    if (LX_QUALITIES.indexOf(input.playQuality) >= 0) base.playQuality = input.playQuality
    if (LX_QUALITIES.indexOf(input.downloadQuality) >= 0) base.downloadQuality = input.downloadQuality
    if (typeof input.autoSwitch === 'boolean') base.autoSwitch = input.autoSwitch
    var sec = Math.round(Number(input.switchTimeoutSec))
    if (Number.isFinite(sec) && sec > 0) base.switchTimeoutSec = Math.max(1, Math.min(30, sec))
  }
  return base
}
function lxSwitchTimeoutMs(settings) {
  var sec = Math.round(Number(settings && settings.switchTimeoutSec))
  if (!Number.isFinite(sec) || sec <= 0) sec = 6
  return Math.max(1, Math.min(30, sec)) * 1000
}

function lxNormalizeScriptContent(code) {
  // 旧插件把脚本存成 JSON 字符串（带字面 \n 转义），迁移导入后 content
  // 是双层编码的文本，直接执行是语法错误、永远不会 inited。还原一层。
  var text = String(code || '')
  var trimmed = text.trim()
  if (trimmed.charAt(0) === '"' && trimmed.indexOf('\\n') >= 0) {
    try {
      var parsed = JSON.parse(trimmed)
      if (typeof parsed === 'string' && parsed.length > 50) return parsed
    } catch (e) { }
  }
  return text
}
function lxLoadState() {
  return songloft.storage.get(LX_STORAGE_SOURCES).then(function (raw) {
    try {
      var arr = raw ? JSON.parse(raw) : []
      lxState.sources = Array.isArray(arr) ? arr : []
      var fixed = false
      lxState.sources.forEach(function (src) {
        var normalized = lxNormalizeScriptContent(src && src.content)
        if (normalized !== (src && src.content)) { src.content = normalized; fixed = true }
      })
      if (fixed) lxSaveSourcesSoon()
    } catch (e) { lxState.sources = [] }
    return songloft.storage.get(LX_STORAGE_SETTINGS)
  }).then(function (raw) {
    try { lxState.settings = lxNormalizeSettings(raw ? JSON.parse(raw) : null) } catch (e) { lxState.settings = lxDefaultSettings() }
    lxState.loaded = true
  })
}
function lxReady() {
  if (!lxState.loaded) {
    lxState._promise = lxState._promise || lxLoadState()
    return lxState._promise
  }
  return Promise.resolve()
}
function lxSaveSourcesSoon() {
  if (lxState.saveTimer) clearTimeout(lxState.saveTimer)
  lxState.saveTimer = setTimeout(function () {
    lxState.saveTimer = null
    songloft.storage.set(LX_STORAGE_SOURCES, JSON.stringify(lxState.sources)).catch(function () { })
  }, 400)
}
function lxSaveSourcesNow() {
  if (lxState.saveTimer) { clearTimeout(lxState.saveTimer); lxState.saveTimer = null }
  return songloft.storage.set(LX_STORAGE_SOURCES, JSON.stringify(lxState.sources))
}
function lxSaveSettings() {
  return songloft.storage.set(LX_STORAGE_SETTINGS, JSON.stringify(lxState.settings))
}

// ============ 自定义源元信息 / 管理 ============
function lxExtractMeta(code) {
  var meta = { name: '', description: '', version: '', author: '', homepage: '' }
  var block = String(code || '').match(/\/\*[!*][\s\S]*?\*\//)
  if (!block) return meta
  var pairs = { name: /@name\s+(.+)/, version: /@version\s+(.+)/, description: /@description\s+(.+)/, author: /@author\s+(.+)/, homepage: /@homepage\s+(.+)/ }
  for (var k in pairs) {
    var m = block[0].match(pairs[k])
    if (m && m[1]) meta[k] = m[1].trim()
  }
  return meta
}
function lxFilenameFromUrl(url, id) {
  var name = ''
  try {
    var u = new URL(url)
    name = (u.pathname || '').split('/').pop() || ''
    try { name = decodeURIComponent(name) } catch (e) { }
  } catch (e) { }
  if (!name) name = 'source-' + id
  if (!/\.js$/i.test(name)) name += '.js'
  return name.replace(/[\\/:*?"<>|]/g, '_')
}
function lxPublicSource(s) {
  return {
    id: s.id,
    name: s.name || s.filename,
    filename: s.filename,
    version: s.version || '',
    description: s.description || '',
    author: s.author || '',
    homepage: s.homepage || '',
    url: s.url || '',
    enabled: s.enabled !== false,
    order: s.order || 0,
    score: s.score || 0,
    platforms: s.platforms || {},
    declared: s.declared || {},
    qualitys: s.declaredQualitys || {},
    health: s.health || { success: 0, fail: 0 },
    importedAt: s.importedAt || 0
  }
}
function lxFindSource(id) {
  for (var i = 0; i < lxState.sources.length; i++) if (String(lxState.sources[i].id) === String(id)) return lxState.sources[i]
  return null
}
function lxDeclaredDescription(info) {
  var sources = (info && info.sources) || {}
  var declared = {}, qualitys = {}
  for (var p in sources) {
    var item = sources[p] || {}
    if (item.type && item.type !== 'music') continue
    declared[p] = true
    qualitys[p] = Array.isArray(item.qualitys) ? item.qualitys.slice() : []
  }
  return { declared: declared, qualitys: qualitys }
}
function lxLocalApi(method, path, body) {
  return lxReady().then(function () {
    var m = String(method || 'GET').toUpperCase()
    if (m === 'GET' && path === '/api/sources') {
      var list = lxState.sources.slice().sort(function (a, b) { return (b.score || 0) - (a.score || 0) })
      return { status: 200, ok: true, data: lxEnvelope(list.map(lxPublicSource)) }
    }
    if (m === 'GET' && path === '/api/logs') {
      return { status: 200, ok: true, data: lxEnvelope(lxLogs.slice()) }
    }
    if (m === 'POST' && path === '/api/sources/import-url') {
      return lxImportSourceFromUrl(body && body.url, body && body.meta).then(function (rec) {
        return { status: 200, ok: true, data: lxEnvelope(lxPublicSource(rec)) }
      }).catch(function (e) {
        var msg = String(e && e.message || e)
        return { status: 400, ok: false, data: { code: 400, msg: msg, data: null, error: msg }, text: msg }
      })
    }
    if (m === 'POST' && path === '/api/hunter/lx-sources/update') {
      var upd = body && typeof body === 'object' ? body : {}
      var rec = lxFindSource(upd.id)
      if (!rec) return { status: 404, ok: false, data: { code: 404, msg: 'source not found', error: 'source not found' }, text: 'source not found' }
      if (typeof upd.name === 'string' && upd.name.trim()) rec.name = upd.name.trim()
      if (typeof upd.enabled === 'boolean') rec.enabled = upd.enabled
      return lxSaveSourcesNow().then(function () {
        lxAddLog('音源修改: id=' + rec.id + ', name=' + (rec.name || rec.filename))
        return { status: 200, ok: true, data: lxEnvelope(lxPublicSource(rec)), text: '' }
      })
    }
    if (m === 'POST' && path === '/api/hunter/lx-sources/clear') {
      var cleared = lxState.sources.length
      lxState.sources = []
      return lxSaveSourcesNow().then(function () {
        lxAddLog('清空系统音源: ' + cleared + ' 个')
        return { status: 200, ok: true, data: lxEnvelope({ removed: cleared }), text: '' }
      })
    }
    if (m === 'DELETE' && path.indexOf('/api/sources') === 0) {
      var id = ''
      var mq = String(path).match(/[?&]id=([^&]+)/)
      if (mq) { try { id = decodeURIComponent(mq[1]) } catch (e) { id = mq[1] } }
      var idx = -1
      for (var i = 0; i < lxState.sources.length; i++) if (String(lxState.sources[i].id) === String(id)) { idx = i; break }
      if (idx < 0) return { status: 404, ok: false, data: { code: 404, msg: 'source not found', error: 'source not found' } }
      var removed = lxState.sources.splice(idx, 1)[0]
      return lxSaveSourcesNow().then(function () {
        lxAddLog('音源删除: id=' + removed.id + ', name=' + (removed.name || removed.filename))
        return { status: 200, ok: true, data: lxEnvelope({ id: removed.id }), text: '' }
      })
    }
    return { status: 404, ok: false, data: { code: 404, msg: 'unknown local api' } }
  })
}
globalThis.__lxLocalApi = lxLocalApi

function lxImportSourceFromUrl(url, meta) {
  url = String(url || '').trim()
  if (!url) return Promise.reject(new Error('缺少音源地址'))
  return Promise.resolve().then(function () {
    if (typeof fetchText === 'function') return fetchText(url, 15000)
    return fetch(url, { headers: { 'User-Agent': UA } }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status)
      return r.text()
    })
  }).then(function (code) {
    code = lxNormalizeScriptContent(String(code || ''))
    if (!code.trim()) throw new Error('音源脚本为空')
    var extracted = lxExtractMeta(code)
    var filename = lxFilenameFromUrl(url, 'src')
    var contentHash = ''
    try { contentHash = typeof sha256Str === 'function' ? sha256Str(code) : '' } catch (e) { }
    var id = 'src_' + (contentHash ? contentHash.slice(0, 12) : String(Date.now()) + '_' + Math.floor(Math.random() * 1000))
    // 探测脚本初始化信息（不发起取链请求，只读取 lx.send(inited)）
    return lxProbeSourceScript({ id: id, content: code }).then(function (probe) {
      return { extracted: extracted, filename: filename, contentHash: contentHash, content: code, id: id, probe: probe }
    }, function () {
      return { extracted: extracted, filename: filename, contentHash: contentHash, content: code, id: id, probe: { declared: {}, qualitys: {} } }
    })
  }).then(function (r) {
    var m = (meta && typeof meta === 'object') ? meta : {}
    var name = String(m.scriptName || r.extracted.name || r.filename).trim()
    var record = lxFindSource(r.id)
    if (!record) {
      record = { id: r.id, order: lxState.sources.length, importedAt: Date.now(), enabled: true, health: { success: 0, fail: 0 } }
      lxState.sources.push(record)
    }
    record.name = name
    record.filename = r.filename
    record.url = String(url)
    record.content = r.content || ''
    // 上面 lxProbeSourceScript 没保留 content，这里从调用重取会太绕：改为把 content 传入记录
    record.version = String(m.version || r.extracted.version || '')
    record.description = r.extracted.description || ''
    record.author = r.extracted.author || ''
    record.homepage = r.extracted.homepage || ''
    record.contentHash = String(m.contentHash || r.contentHash || '')
    record.lastModified = lxNum(m.lastModified)
    record.declared = r.probe.declared || {}
    record.declaredQualitys = r.probe.qualitys || {}
    record.platforms = m.platforms && typeof m.platforms === 'object' ? m.platforms : {}
    var metaScore = m.score && typeof m.score === 'object' ? lxNum(m.score.score) : lxNum(m.score)
    if (!metaScore) {
      var usable = 0
      for (var p in record.platforms) if (record.platforms[p] && record.platforms[p].status === 'usable') usable++
      metaScore = Math.min(100, usable * 20)
    }
    record.score = metaScore
    record.enabled = record.enabled !== false
    return lxSaveSourcesNow().then(function () {
      lxAddLog('音源导入成功: id=' + record.id + ', name=' + record.name + ', filename=' + record.filename)
      return record
    })
  })
}

// ============ LX 自定义源沙箱执行 ============
var lxEnvSeq = 0
function lxEnvName(id) {
  var safe = String(id || 'x').replace(/[^0-9a-zA-Z_-]/g, '_').slice(0, 32)
  return 'lxs_' + safe + '_' + (++lxEnvSeq)
}
function lxEventsFind(events, name, id) {
  if (!Array.isArray(events)) return null
  for (var i = 0; i < events.length; i++) {
    var ev = events[i]
    if (!ev || ev.name !== name) continue
    if (id) {
      var d
      try { d = typeof ev.data === 'string' ? JSON.parse(ev.data) : ev.data } catch (e) { continue }
      if (!d || d.id !== id) continue
      return { event: ev, data: d }
    }
    return { event: ev, data: ev.data }
  }
  return null
}
function lxScriptInfoCode(source) {
  var meta = lxExtractMeta(source.content || '')
  var info = {
    name: meta.name || source.name || '',
    description: meta.description || '',
    version: meta.version || '',
    author: meta.author || '',
    homepage: meta.homepage || '',
    rawScript: source.content || ''
  }
  return 'globalThis.lx.currentScriptInfo = ' + JSON.stringify(info) + ';'
}
function lxDestroyEnv(envName) {
  try { return songloft.jsenv.destroy(envName).catch(function () { }) } catch (e) { return Promise.resolve() }
}
// 复用已初始化的音源沙箱：每次取链都重建沙箱并重跑整段脚本会额外消耗
// 150-300ms（脚本 ~76KB 的初始化与注入）。保留最近使用的沙箱并复用，
// 失败/超时/脚本内容变化时销毁重建；5 分钟无使用也会回收。
var lxEnvCache = {}
var LX_ENV_REUSE_TTL = 5 * 60 * 1000
function lxEnvCacheGet(source) {
  var id = String(source && source.id || '')
  if (!id) return null
  var entry = lxEnvCache[id]
  if (!entry) return null
  if (entry.content !== (source.content || '') || Date.now() - entry.lastUsed > LX_ENV_REUSE_TTL) {
    delete lxEnvCache[id]
    lxDestroyEnv(entry.envName)
    return null
  }
  return entry
}
function lxEnvCachePut(source, env) {
  var id = String(source && source.id || '')
  if (!id) return
  lxEnvCache[id] = { envName: env.envName, info: env.info, content: source.content || '', lastUsed: Date.now() }
}
function lxDropCachedEnv(source) {
  var id = String(source && source.id || '')
  var entry = id ? lxEnvCache[id] : null
  if (!entry) return Promise.resolve()
  delete lxEnvCache[id]
  return lxDestroyEnv(entry.envName)
}
async function lxAcquireSourceEnv(source, timeoutMs) {
  var cached = lxEnvCacheGet(source)
  if (cached) {
    cached.lastUsed = Date.now()
    return { envName: cached.envName, info: cached.info, reused: true }
  }
  var env = await lxOpenSourceEnv(source, timeoutMs)
  lxEnvCachePut(source, env)
  return { envName: env.envName, info: env.info, reused: false }
}
/** 创建沙箱并执行脚本初始化，返回 { envName, info? } */
function lxOpenSourceEnv(source, timeoutMs) {
  var envName = lxEnvName(source.id)
  var initTimeout = Math.max(300, Math.min(15000, lxNum(timeoutMs) || 15000))
  return songloft.jsenv.create(envName, BOOTSTRAP).then(function () {
    return songloft.jsenv.execute(envName, lxScriptInfoCode(source), 5000)
  }).then(function (r) {
    if (r && r.error) throw new Error(String(r.error))
    return songloft.jsenv.executeWait(envName, source.content || '', initTimeout, ['inited'])
  }).then(function (r) {
    if (r && r.error) throw new Error(String(r.error))
    var inited = lxEventsFind(r.events, 'inited')
    if (!inited) throw new Error('脚本未调用 lx.send(inited)')
    var payload = null
    try { payload = typeof inited.event.data === 'string' ? JSON.parse(inited.event.data) : inited.event.data } catch (e) { }
    return { envName: envName, info: payload }
  }).catch(function (e) {
    return lxDestroyEnv(envName).then(function () { throw e })
  })
}
function lxProbeSourceScript(source) {
  return lxOpenSourceEnv(source).then(function (env) {
    return lxDestroyEnv(env.envName).then(function () { return lxDeclaredDescription(env.info) })
  })
}
/** 在沙箱中执行一次 request 动作（musicUrl/lyric/pic） */
async function lxDispatchSourceAction(source, payload, timeoutMs) {
  var limit = Math.max(300, Math.min(28000, lxNum(timeoutMs) || 12000))
  var startedAt = Date.now()
  var env = await lxAcquireSourceEnv(source, limit)
  var ok = false
  try {
    var remaining = limit - (Date.now() - startedAt)
    if (remaining <= 100) throw new Error('音源脚本无响应')
    var reqId = 'lxr_' + Date.now() + '_' + Math.floor(Math.random() * 100000)
    var code = 'lx._dispatch(' + JSON.stringify(reqId) + ', "request", ' + JSON.stringify(payload) + ');'
    var r = await songloft.jsenv.executeWait(env.envName, code, remaining, ['dispatchResult', 'dispatchError'])
    if (r && r.error) throw new Error(String(r.error))
    var okEv = lxEventsFind(r.events, 'dispatchResult', reqId)
    if (okEv) { ok = true; return okEv.data.result }
    var errEv = lxEventsFind(r.events, 'dispatchError', reqId)
    if (errEv) throw new Error(String(errEv.data.error || '脚本执行失败'))
    throw new Error('音源脚本无响应')
  } finally {
    if (ok) {
      var cached = lxEnvCache[String(source && source.id || '')]
      if (cached && cached.envName === env.envName) cached.lastUsed = Date.now()
    } else {
      await lxDropCachedEnv(source)
      await lxDestroyEnv(env.envName)
    }
  }
}

// ============ 平台元数据适配（SDK + 网易自定义适配） ============
function lxSdkPlatforms() {
  try { return (globalThis.__lxSdk && globalThis.__lxSdk.platforms) || __lxSdk.platforms || {} } catch (e) { return {} }
}
var LX_PLATFORMS = ['tx', 'wy', 'kg', 'kw', 'mg']
function lxPlatformName(name) {
  var p = String(name || '').toLowerCase()
  if (p === 'qq' || p === 'tencent') return 'tx'
  if (p === 'netease' || p === '163') return 'wy'
  if (p === 'kugou') return 'kg'
  if (p === 'kuwo') return 'kw'
  if (p === 'migu') return 'mg'
  return p
}

// ---- 网易云公开接口适配（旧 eapi 已不可用） ----
async function lxWyFetchJson(url) {
  var r = await fetch(url, { headers: { 'User-Agent': UA, 'Referer': 'https://music.163.com/' } })
  var text = await r.text()
  if (!r.ok) throw new Error('网易云 HTTP ' + r.status)
  try { return JSON.parse(text) } catch (e) { throw new Error('网易云响应解析失败') }
}
function lxWyTypes(privilege) {
  var types = [], _types = {}
  var maxbr = privilege && privilege.maxbr ? Number(privilege.maxbr) : 128000
  var add = function (type) { types.push({ type: type }); _types[type] = {} }
  if (maxbr >= 999000) add('flac')
  if (maxbr >= 320000) add('320k')
  add('128k')
  return { types: types, _types: _types }
}
function lxWySong(s) {
  s = s || {}
  var ar = s.ar || s.artists || []
  var al = s.al || s.album || {}
  var durMs = lxNum(s.dt || s.duration)
  var dur = durMs > 10000 ? Math.round(durMs / 1000) : Math.round(durMs)
  var cover = lxStr(al.picUrl || s.picUrl || s.cover_url)
  var q = lxWyTypes(s.privilege)
  return {
    source: 'wy',
    songmid: String(s.id || s.songmid || ''),
    id: String(s.id || s.songmid || ''),
    name: String(s.name || ''),
    singer: ar.map(function (a) { return lxStr(a && a.name) }).filter(Boolean).join('、'),
    albumName: String(al.name || ''),
    albumId: String(al.id || ''),
    interval: lxClock(dur),
    duration: dur,
    img: cover,
    cover_url: cover,
    types: q.types,
    _types: q._types,
    typeUrl: {},
    lrc: null,
    otherSource: null,
    raw: s
  }
}
function lxWySongFromTrack(s) {
  s = s || {}
  var ar = s.ar || s.artists || []
  var al = s.al || s.album || {}
  var durMs = lxNum(s.dt || s.duration)
  var dur = durMs > 10000 ? Math.round(durMs / 1000) : Math.round(durMs)
  var cover = lxStr(al.picUrl || s.cover_url || s.picUrl)
  var q = lxWyTypes(s.privilege)
  return {
    source: 'wy', songmid: String(s.id), id: String(s.id), name: String(s.name || ''),
    singer: ar.map(function (a) { return lxStr(a && a.name) }).filter(Boolean).join('、'),
    albumName: String(al.name || ''), albumId: String(al.id || ''), interval: lxClock(dur), duration: dur,
    img: cover, cover_url: cover, types: q.types, _types: q._types, typeUrl: {}, lrc: null, otherSource: null, raw: s
  }
}
var lxWyBoards = [
  { id: 'wy__3778678', name: '热歌榜', bangid: '3778678' },
  { id: 'wy__3779629', name: '新歌榜', bangid: '3779629' },
  { id: 'wy__19723756', name: '飙升榜', bangid: '19723756' },
  { id: 'wy__2884035', name: '原创榜', bangid: '2884035' },
  { id: 'wy__1978921795', name: '电音榜', bangid: '1978921795' },
  { id: 'wy__71384707', name: '古典榜', bangid: '71384707' },
  { id: 'wy__745956260', name: '韩语榜', bangid: '745956260' }
]
var lxWyAdapter = {
  musicSearch: {
    async search(keyword, page, limit) {
      page = page || 1; limit = limit || 30
      var offset = limit * (page - 1)
      var url = 'https://music.163.com/api/search/get/web?csrf_token=&s=' + encodeURIComponent(keyword) + '&type=1&offset=' + offset + '&total=true&limit=' + limit
      var j = await lxWyFetchJson(url)
      var songs = (j.result && j.result.songs) || []
      return { list: songs.map(lxWySong), total: lxNum(j.result && j.result.songCount) || songs.length, limit: limit, page: page, source: 'wy' }
    }
  },
  hotSearch: {
    async getList() {
      var j = await lxWyFetchJson('https://music.163.com/api/search/chart/detail?id=HOT_SEARCH_SONG%23%40%23')
      var items = (j.data && j.data.itemList) || []
      return { source: 'wy', list: items.map(function (i) { return lxStr(i && (i.searchWord || i.word)) }).filter(Boolean) }
    }
  },
  leaderboard: {
    async getBoards() { return { source: 'wy', list: lxWyBoards.concat() } },
    async getList(bangid, page) {
      page = page || 1
      var id = String(bangid || '').replace(/^wy__/, '')
      var j = await lxWyFetchJson('https://music.163.com/api/v6/playlist/detail?id=' + encodeURIComponent(id))
      var pl = j.playlist || {}
      var ids = (pl.trackIds || []).slice(0, 100).map(function (t) { return t.id })
      var tracks = []
      if (ids.length) {
        var dj = await lxWyFetchJson('https://music.163.com/api/song/detail?ids=' + encodeURIComponent(JSON.stringify(ids)))
        tracks = (dj.songs || []).map(lxWySongFromTrack)
      }
      return { list: tracks, total: (pl.trackIds || []).length, limit: 100, page: page, source: 'wy' }
    }
  },
  songList: {
    sortList: [{ name: '最热', tid: 'hot', id: 'hot' }],
    async getTags() {
      var cat = await lxWyFetchJson('https://music.163.com/api/playlist/catalogue')
      var hot = await lxWyFetchJson('https://music.163.com/api/playlist/hottags')
      var groups = []
      var sub = (cat.sub || []).map(function (s) { return { id: s.name, name: s.name, source: 'wy' } })
      if (sub.length) groups.push({ name: '曲风', list: sub })
      var hotTags = ((hot.tags || []).map(function (t) {
        var pt = t && t.playlistTag
        return pt ? { id: pt.name, name: pt.name, source: 'wy' } : null
      })).filter(Boolean)
      return { source: 'wy', tags: groups, hotTag: hotTags }
    },
    async getList(sortId, tagId, page) {
      page = page || 1
      var limit = 30
      var url = 'https://music.163.com/api/playlist/list?cat=' + encodeURIComponent(tagId || '全部') +
        '&order=' + encodeURIComponent(sortId || 'hot') + '&limit=' + limit + '&offset=' + limit * (page - 1) + '&total=true'
      var j = await lxWyFetchJson(url)
      var list = (j.playlists || []).map(function (p) {
        return {
          id: String(p.id), name: p.name, img: p.coverImgUrl || '', author: (p.creator && p.creator.nickname) || '',
          play_count: p.playCount, total: p.trackCount, source: 'wy', desc: p.description || ''
        }
      })
      return { list: list, total: lxNum(j.total) || list.length, page: page, limit: limit, source: 'wy' }
    },
    async getListDetail(id, page) {
      page = page || 1
      id = String(id || '').replace(/^wy__/, '')
      var j = await lxWyFetchJson('https://music.163.com/api/v6/playlist/detail?id=' + encodeURIComponent(id))
      var pl = j.playlist || {}
      var ids = (pl.trackIds || []).slice(0, 100).map(function (t) { return t.id })
      var tracks = []
      if (ids.length) {
        var dj = await lxWyFetchJson('https://music.163.com/api/song/detail?ids=' + encodeURIComponent(JSON.stringify(ids)))
        tracks = (dj.songs || []).map(lxWySongFromTrack)
      }
      return {
        list: tracks, page: page, limit: 100, total: (pl.trackIds || []).length, source: 'wy',
        info: {
          name: pl.name || '', img: pl.coverImgUrl || '', author: (pl.creator && pl.creator.nickname) || '',
          play_count: pl.playCount || 0, desc: pl.description || '', total: pl.trackCount || tracks.length
        }
      }
    },
    async search(text, page, limit) {
      page = page || 1; limit = limit || 20
      var url = 'https://music.163.com/api/cloudsearch/pc?s=' + encodeURIComponent(text) + '&type=1000&limit=' + limit + '&offset=' + limit * (page - 1)
      var j = await lxWyFetchJson(url)
      var lists = (j.result && j.result.playlists) || []
      var list = lists.map(function (p) {
        return {
          id: String(p.id), name: p.name, img: p.coverImgUrl || '', author: (p.creator && p.creator.nickname) || '',
          play_count: p.playCount, total: p.trackCount, source: 'wy', desc: p.description || ''
        }
      })
      return { list: list, total: lxNum(j.result && j.result.playlistCount) || list.length, page: page, limit: limit, source: 'wy' }
    }
  }
}

function lxPlatform(platform) {
  platform = lxPlatformName(platform)
  if (platform === 'wy') return lxWyAdapter
  var sdk = lxSdkPlatforms()
  return sdk[platform] || null
}
function lxCoverFromAlbumId(platform, item) {
  if (!item) return ''
  var albumId = lxStr(item.albumId || item.album_id || (item.album && item.album.mid))
  if (platform === 'tx' && albumId && albumId !== '空') {
    return 'https://y.gtimg.cn/music/photo_new/T002R500x500M000' + albumId + '.jpg'
  }
  return ''
}
async function lxEnrichCovers(platform, list, budgetMs) {
  var p = lxPlatform(platform)
  var pending = (list || []).filter(function (it) { return it && !lxStr(it.img) })
  var enrichOne = async function (it) {
    var constructed = lxCoverFromAlbumId(platform, it)
    if (constructed) { it.img = constructed; return }
    try {
      var pic = ''
      if (platform === 'kw' && it.songmid) {
        var kr = await lxTimeout(fetch('https://artistpicserver.kuwo.cn/pic.web?corp=kuwo&type=rid_pic&pictype=500&size=500&rid=' + encodeURIComponent(it.songmid)), 3500, 'kw 封面')
        pic = (await kr.text()).trim()
      } else if (platform === 'wy' && it.songmid) {
        var wj = await lxTimeout(lxWyFetchJson('https://music.163.com/api/song/detail?ids=' + encodeURIComponent(JSON.stringify([Number(it.songmid) || it.songmid]))), 3500, 'wy 封面')
        pic = lxStr(wj && wj.songs && wj.songs[0] && wj.songs[0].al && wj.songs[0].al.picUrl)
      } else if (p && typeof p.getPic === 'function') {
        pic = await lxTimeout(p.getPic(it), 3500, platform + ' 封面')
      }
      if (typeof pic === 'string' && /^https?:\/\//i.test(pic)) it.img = pic
    } catch (e) { }
    if (!it.img && platform !== 'tx') {
      // 本平台拿不到封面时，用 QQ 搜索同名同歌手专辑图兜底刮削
      try {
        var q = lxStr(it.name || it.title) + ' ' + lxStr(it.singer || it.artist)
        var txr = await lxTimeout(lxPlatform('tx').musicSearch.search(q.trim(), 1, 5), 3500, 'tx 封面兜底')
        var hit = ((txr && txr.list) || []).filter(function (x) { return x.img })[0]
        if (hit) it.img = hit.img
      } catch (e) { }
    }
  }
  // 分批并发补全（每批 8 首）；带 budgetMs 时超预算即停（大歌单详情先返回，
  // 其余封面由前端分批调 /api/covers 渐进补齐），无预算时全量补（搜索/导入）
  var deadline = budgetMs ? Date.now() + budgetMs : 0
  for (var bi = 0; bi < pending.length; bi += 8) {
    if (deadline && Date.now() >= deadline) break
    await Promise.all(pending.slice(bi, bi + 8).map(enrichOne))
  }
  return list
}
async function lxPlatformSearch(platform, keyword, page, limit, timeoutMs) {
  var p = lxPlatform(platform)
  if (!p || !p.musicSearch || !keyword) return { list: [], total: 0, limit: limit || 30, page: page || 1, source: platform }
  var searchTimeout = Math.max(300, Math.min(9000, lxNum(timeoutMs) || 9000))
  var r = await lxTimeout(p.musicSearch.search(keyword, page || 1, limit || 30), searchTimeout, platform + ' 搜索')
  if (!r) return { list: [], total: 0, limit: limit || 30, page: page || 1, source: platform }
  var list = Array.isArray(r.list) ? r.list : []
  for (var i = 0; i < list.length; i++) if (!list[i].source) list[i].source = platform
  await lxEnrichCovers(platform, list)
  return {
    list: list,
    total: lxNum(r.total) || list.length,
    limit: lxNum(r.limit) || (limit || 30),
    page: lxNum(r.page) || (page || 1),
    source: platform
  }
}
async function lxPlatformHot(platform) {
  var p = lxPlatform(platform)
  if (!p || !p.hotSearch || !p.hotSearch.getList) throw new Error('该平台暂不支持热搜')
  var r = await lxTimeout(p.hotSearch.getList(), 8000, platform + ' 热搜')
  return r || { source: platform, list: [] }
}
async function lxPlatformBoards(platform) {
  var p = lxPlatform(platform)
  if (!p || !p.leaderboard || !p.leaderboard.getBoards) throw new Error('该平台暂不支持榜单')
  var r = await lxTimeout(p.leaderboard.getBoards(), 8000, platform + ' 榜单')
  var list = Array.isArray(r) ? r : (r && Array.isArray(r.list) ? r.list : [])
  for (var i = 0; i < list.length; i++) {
    if (!list[i].source) list[i].source = platform
    if (!list[i].id) list[i].id = list[i].bangid || (platform + '__' + i)
  }
  return { source: platform, list: list }
}
async function lxPlatformBoardSongs(platform, boardId, page) {
  var p = lxPlatform(platform)
  if (!p || !p.leaderboard || !p.leaderboard.getList) throw new Error('该平台暂不支持榜单')
  var boards = (await lxPlatformBoards(platform)).list
  var board = null
  for (var i = 0; i < boards.length; i++) {
    var b = boards[i]
    if (String(b.id) === String(boardId) || String(b.bangid) === String(boardId) || String(b.name) === String(boardId)) { board = b; break }
  }
  var bangid = board ? (board.bangid || board.id) : String(boardId || '').replace(platform + '__', '')
  var r = await lxTimeout(p.leaderboard.getList(bangid, page || 1), 10000, platform + ' 榜单歌曲')
  var list = Array.isArray(r) ? r : (r && Array.isArray(r.list) ? r.list : [])
  for (var j = 0; j < list.length; j++) if (!list[j].source) list[j].source = platform
  return { list: list, total: lxNum(r && r.total) || list.length, limit: lxNum(r && r.limit) || list.length, page: lxNum(r && r.page) || (page || 1), source: platform }
}
async function lxPlatformSonglistTags(platform) {
  var p = lxPlatform(platform)
  if (!p || !p.songList || !p.songList.getTags) throw new Error('该平台暂不支持歌单标签')
  var r = await lxTimeout(p.songList.getTags(), 9000, platform + ' 歌单标签')
  var rawTags = Array.isArray(r) ? r : (r && (Array.isArray(r.tags) ? r.tags : (Array.isArray(r.list) ? r.list : [])))
  var tags = []
  for (var i = 0; i < rawTags.length; i++) {
    var g = rawTags[i]
    if (!g) continue
    if (Array.isArray(g.list)) {
      for (var j = 0; j < g.list.length; j++) {
        var t = g.list[j]
        if (t && t.id != null && t.name) tags.push({ id: String(t.id), name: String(t.name), parent: g.name || '' })
      }
    } else if (g.id != null && g.name) {
      tags.push({ id: String(g.id), name: String(g.name) })
    }
  }
  var hotRaw = (r && (r.hotTag || r.hot)) || []
  var hot = []
  if (Array.isArray(hotRaw)) for (var k = 0; k < hotRaw.length; k++) {
    var h = hotRaw[k]
    if (h && h.name) hot.push({ id: String(h.id != null ? h.id : h.name), name: String(h.name) })
  }
  return { hot: hot, tags: tags }
}
function lxPlatformSonglistSorts(platform) {
  var p = lxPlatform(platform)
  var list = (p && p.songList && Array.isArray(p.songList.sortList)) ? p.songList.sortList : []
  return list.map(function (s, i) {
    return { id: String(s.id != null ? s.id : (s.tid != null ? s.tid : i)), name: String(s.name || s.tid || s.id || ''), tid: String(s.tid || s.id || '') }
  }).filter(function (s) { return s.id && s.name })
}
async function lxPlatformSonglistList(platform, sortId, tagId, page) {
  var p = lxPlatform(platform)
  if (!p || !p.songList || !p.songList.getList) throw new Error('该平台暂不支持歌单列表')
  var sorts = lxPlatformSonglistSorts(platform)
  var sort = null
  for (var i = 0; i < sorts.length; i++) if (sorts[i].id === String(sortId) || sorts[i].tid === String(sortId)) { sort = sorts[i]; break }
  if (!sort) sort = sorts[0] || { tid: '', id: '' }
  var candidates = [sort.tid, sort.id].filter(function (v, idx, arr) { return v && arr.indexOf(v) === idx })
  if (!candidates.length) candidates = ['']
  var lastErr = null
  var lastResult = null
  for (var c = 0; c < candidates.length; c++) {
    try {
      var r = await lxTimeout(p.songList.getList(candidates[c], tagId || '', page || 1), 10000, platform + ' 歌单列表')
      var list = Array.isArray(r) ? r : (r && Array.isArray(r.list) ? r.list : [])
      for (var j = 0; j < list.length; j++) if (!list[j].source) list[j].source = platform
      lastResult = { list: list, total: lxNum(r && r.total) || list.length, limit: lxNum(r && r.limit) || list.length, page: lxNum(r && r.page) || (page || 1), source: platform }
      if (list.length > 0) return lastResult
    } catch (e) { lastErr = e }
  }
  if (lastResult) return lastResult
  throw lastErr || new Error('歌单列表加载失败')
}
async function lxTxPlaylistSearch(keyword, page, limit) {
  page = page || 1
  limit = limit || 20
  var url = 'https://c.y.qq.com/soso/fcgi-bin/client_music_search_songlist?page_no=' + (page - 1) + '&num_per_page=' + limit +
    '&format=json&query=' + encodeURIComponent(keyword) +
    '&remoteplace=txt.yqq.playlist&inCharset=utf8&outCharset=utf-8'
  var res = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (compatible; MSIE 9.0; Windows NT 6.1; WOW64; Trident/5.0)',
      'Referer': 'https://y.qq.com/portal/search.html',
      'Accept': 'application/json',
    },
  })
  var text = await res.text()
  if (!text && typeof res.arrayBuffer === 'function') {
    try {
      var ab = await res.arrayBuffer()
      text = new TextDecoder('utf-8').decode(new Uint8Array(ab))
    } catch (e) { }
  }
  var body = null
  try { body = JSON.parse(text) } catch (e) { }
  if (!res.ok || !body || body.code !== 0 || !body.data || !Array.isArray(body.data.list)) {
    var msg = body && body.message ? body.message : ('HTTP ' + res.status + ' / code ' + (body && body.code))
    lxAddLog('tx 歌单搜索失败: ' + msg + ' len=' + String(text).length + ' body=' + String(text).slice(0, 120))
    throw new Error(msg || 'tx 歌单搜索失败')
  }
  var list = body.data.list.map(function (item) {
    return {
      play_count: item.listennum,
      id: String(item.dissid),
      author: item.creator && item.creator.name ? item.creator.name : '',
      name: item.dissname || '',
      time: item.createtime || '',
      img: item.imgurl || '',
      total: item.song_count || 0,
      desc: String(item.introduction || '').replace(/<br>/g, '\n'),
      source: 'tx',
    }
  })
  return { list: list, total: lxNum(body.data.sum) || list.length, limit: limit, page: page, source: 'tx' }
}

async function lxPlatformSonglistSearch(platform, keyword, page) {
  var p = lxPlatform(platform)
  if (platform === 'tx') return lxTxPlaylistSearch(keyword, page, 20)
  if (!p || !p.songList || typeof p.songList.search !== 'function') return { list: [], total: 0, limit: 20, page: page || 1, source: platform }
  var r = await lxTimeout(p.songList.search(keyword, page || 1, 20), 10000, platform + ' 歌单搜索')
  var list = Array.isArray(r) ? r : (r && Array.isArray(r.list) ? r.list : [])
  for (var j = 0; j < list.length; j++) if (!list[j].source) list[j].source = platform
  return { list: list, total: lxNum(r && r.total) || list.length, limit: lxNum(r && r.limit) || 20, page: lxNum(r && r.page) || (page || 1), source: platform }
}
async function lxPlatformSonglistDetail(platform, id, page) {
  var p = lxPlatform(platform)
  if (!p || !p.songList || !p.songList.getListDetail) throw new Error('该平台暂不支持歌单详情')
  var r = await lxTimeout(p.songList.getListDetail(id, page || 1), 12000, platform + ' 歌单详情')
  var list = Array.isArray(r) ? r : (r && Array.isArray(r.list) ? r.list : [])
  for (var j = 0; j < list.length; j++) if (!list[j].source) list[j].source = platform
  await lxEnrichCovers(platform, list.slice(0, 24), 6000)
  var info = (r && r.info) || {}
  return { info: info, list: list, total: lxNum(r && r.total) || list.length, limit: lxNum(r && r.limit) || list.length, page: lxNum(r && r.page) || (page || 1), source: platform }
}

// ============ 歌曲时长 / 取链解析 ============
function lxParseClock(text) {
  var parts = String(text || '').split(':').map(Number)
  if (!parts.length || parts.some(function (n) { return !Number.isFinite(n) })) return 0
  if (parts.length === 2) return parts[0] * 60 + parts[1]
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2]
  return 0
}
function lxSongDuration(item) {
  if (!item) return 0
  if (typeof item.duration === 'number' && item.duration > 0) return item.duration > 10000 ? Math.round(item.duration / 1000) : Math.round(item.duration)
  if (typeof item._interval === 'number' && item._interval > 0) return Math.round(item._interval)
  if (typeof item.interval === 'string') return Math.round(lxParseClock(item.interval))
  return 0
}
function lxSongCover(item) {
  if (!item) return ''
  return lxStr(item.img || item.cover_url || item.pic || item.cover || item.albumPic || (item.al && item.al.picUrl) || (item.album && item.album.picUrl))
}
function lxSongKey(item) {
  if (!item) return ''
  return lxStr(item.songmid || item.hash || item.musicId || item.copyrightId || item.id) ||
    (lxStr(item.source) + ':' + lxStr(item.name || item.title) + ':' + lxStr(item.singer || item.artist))
}
function lxSourceDataFor(platform, quality, songInfo) {
  return { platform: lxPlatformName(platform), quality: quality, songInfo: songInfo }
}
function lxQualityFallbacks(quality) {
  var idx = LX_QUALITIES.indexOf(quality)
  if (idx < 0) idx = LX_QUALITIES.indexOf('320k')
  return LX_QUALITIES.slice(0, idx + 1).reverse()
}
function lxSourceSupports(source, platform) {
  if (!source || source.enabled === false) return false
  var declared = source.declared || {}
  var keys = Object.keys(declared)
  if (keys.length > 0 && !declared[platform]) return false
  var meta = source.platforms || {}
  if (meta && meta[platform] && meta[platform].status === 'failed') return false
  return true
}
var LX_HEALTH_HISTORY_MAX = 8
function lxHealthRecord(entry, ok, error, latencyMs) {
  if (!entry || typeof entry !== 'object') return
  if (ok) {
    entry.success = lxNum(entry.success) + 1
    entry.lastSuccess = Date.now()
    entry.lastError = ''
  } else {
    entry.fail = lxNum(entry.fail) + 1
    entry.lastError = String(error || '').slice(0, 200)
  }
  var ms = Math.max(0, Math.round(lxNum(latencyMs)))
  if (ms > 0) {
    entry.totalMs = lxNum(entry.totalMs) + ms
    var n = lxNum(entry.success) + lxNum(entry.fail)
    entry.avgMs = n > 0 ? Math.round(entry.totalMs / n) : ms
  }
  var hist = Array.isArray(entry.history) ? entry.history : []
  hist.push({ ok: ok ? 1 : 0, ms: ms })
  if (hist.length > LX_HEALTH_HISTORY_MAX) hist.splice(0, hist.length - LX_HEALTH_HISTORY_MAX)
  entry.history = hist
}
function lxUpdateHealth(source, platform, ok, error, latencyMs) {
  if (!source.health || typeof source.health !== 'object') source.health = { success: 0, fail: 0 }
  lxHealthRecord(source.health, ok, error, latencyMs)
  if (platform) {
    if (!source.health.platforms || typeof source.health.platforms !== 'object') source.health.platforms = {}
    var pe = source.health.platforms[platform]
    if (!pe || typeof pe !== 'object') pe = source.health.platforms[platform] = { success: 0, fail: 0 }
    lxHealthRecord(pe, ok, error, latencyMs)
  }
  lxSaveSourcesSoon()
}
function lxStatFromHealthEntry(entry) {
  if (!entry || typeof entry !== 'object') return { rate: 0.5, avgMs: 0, samples: 0 }
  var hist = Array.isArray(entry.history) ? entry.history : null
  if (hist && hist.length > 0) {
    var okCount = 0, msSum = 0, msCount = 0
    for (var i = 0; i < hist.length; i++) {
      var h = hist[i] || {}
      if (h.ok) okCount++
      var ms = lxNum(h.ms)
      if (ms > 0) { msSum += ms; msCount++ }
    }
    return {
      // Laplace smoothing: an unseen source is 0.5, one success 0.75, one failure 0.25;
      // the rolling window lets a recovered source climb back instead of being stuck forever.
      rate: (okCount + 0.5) / (hist.length + 1),
      avgMs: msCount > 0 ? msSum / msCount : 0,
      samples: hist.length
    }
  }
  var succ = lxNum(entry.success), fail = lxNum(entry.fail)
  if (succ + fail > 0) {
    return {
      rate: (succ + 0.5) / (succ + fail + 1),
      avgMs: lxNum(entry.avgMs),
      samples: succ + fail
    }
  }
  return { rate: 0.5, avgMs: 0, samples: 0 }
}
function lxSourceHealthStat(source, platform) {
  var health = source && source.health && typeof source.health === 'object' ? source.health : null
  if (!health) return { rate: 0.5, avgMs: 0, samples: 0 }
  if (platform && health.platforms && health.platforms[platform]) {
    var pe = health.platforms[platform]
    if (lxNum(pe.success) + lxNum(pe.fail) > 0) return lxStatFromHealthEntry(pe)
  }
  if (lxNum(health.success) + lxNum(health.fail) > 0) return lxStatFromHealthEntry(health)
  return { rate: 0.5, avgMs: 0, samples: 0 }
}
function lxSourcePriority(source, platform) {
  var stat = lxSourceHealthStat(source, platform)
  // Neutral expected latency for unseen/fresh sources; successful fast sources rise above it,
  // recent failures fall below it.
  var avgMs = stat.avgMs > 0 ? stat.avgMs : 2000
  var speed = Math.max(0, 1 - Math.min(avgMs, 5000) / 5000)
  return stat.rate * 700 + speed * 200 + lxNum(source && source.score)
}
function lxCompareSourcesForPlatform(a, b, platform) {
  var pa = lxSourcePriority(a, platform)
  var pb = lxSourcePriority(b, platform)
  if (Math.abs(pb - pa) > 0.001) return pb - pa
  var oa = lxNum(a && a.order), ob = lxNum(b && b.order)
  if (oa !== ob) return oa - ob
  return lxNum(b && b.score) - lxNum(a && a.score)
}
async function lxResolveWithSources(platform, songInfo, requestedQuality, timeoutMs) {
  platform = lxPlatformName(platform)
  var sources = lxState.sources.filter(function (s) { return lxSourceSupports(s, platform) })
  sources.sort(function (a, b) { return lxCompareSourcesForPlatform(a, b, platform) })
  if (!sources.length) throw new Error('没有可用音源（' + platform + '）')
  var fallbackQualities = lxQualityFallbacks(requestedQuality)
  var budget = Math.max(500, lxNum(timeoutMs) || 20000)
  var deadline = Date.now() + budget
  // 音源脚本冷启动初始化常需数秒（联网取 key 等），串行试源会把预算耗在
  // 第一个源上；改为前 N 个源并行竞速，先成功者胜，质量在源内降级重试。
  var racers = sources.slice(0, 5)
  var attempt = async function (source) {
    var sourceStartedAt = Date.now()
    var declaredQ = (source.declaredQualitys && source.declaredQualitys[platform]) || []
    var qualities = declaredQ.length ? fallbackQualities.filter(function (q) { return declaredQ.indexOf(q) >= 0 }) : fallbackQualities
    if (!qualities.length) qualities = fallbackQualities
    var lastError = null
    for (var q = 0; q < qualities.length; q++) {
      var remaining = deadline - Date.now()
      if (remaining <= 300) break
      var quality = qualities[q]
      try {
        var musicInfo = Object.assign({}, songInfo)
        if (!musicInfo.source) musicInfo.source = platform
        var result = await lxDispatchSourceAction(source, {
          source: platform, action: 'musicUrl', info: { type: quality, musicInfo: musicInfo }
        }, Math.min(remaining, 20000))
        var url = ''
        if (typeof result === 'string') url = result.trim()
        else if (result && typeof result === 'object' && typeof result.url === 'string') url = result.url.trim()
        if (!/^https?:\/\//i.test(url)) throw new Error('返回链接无效')
        // 探活：有些源返回的链上游已死（宿主拉取超时 502），先验再接受
        try {
          var probe = await lxTimeout(fetch(url, { headers: { Range: 'bytes=0-1023', 'User-Agent': UA } }), 5000, '链接探活')
          var ctype = ''
          try { ctype = String(probe.headers && probe.headers.get ? probe.headers.get('content-type') || '' : '') } catch (e2) { }
          if (!probe.ok && probe.status !== 206) throw new Error('链接探活 HTTP ' + probe.status)
          if (ctype && !/audio|octet-stream|mpeg|mp4|flac/i.test(ctype)) throw new Error('链接探活类型异常 ' + ctype)
        } catch (e) {
          if (/探活/.test(String(e && e.message || e))) throw e
          throw new Error('链接探活失败: ' + String(e && e.message || e))
        }
        lxUpdateHealth(source, platform, true, '', Date.now() - sourceStartedAt)
        lxAddLog('取链成功 source=' + source.name + ' platform=' + platform + ' quality=' + quality)
        return { url: url, quality: quality, source: source }
      } catch (e) {
        lastError = e
        lxAddLog('取链失败 source=' + source.name + ' platform=' + platform + ' quality=' + quality + ': ' + String(e && e.message || e))
        if (/未调用 lx\.send\(inited\)|无响应/.test(String(e && e.message || e))) break
      }
    }
    lxUpdateHealth(source, platform, false, lastError && lastError.message, Date.now() - sourceStartedAt)
    throw lastError || new Error('取链失败')
  }
  return await new Promise(function (resolve, reject) {
    var pending = racers.length, lastError = null, done = false
    var timer = setTimeout(function () {
      if (!done) { done = true; reject(new Error('当前平台取链超时')) }
    }, budget)
    racers.forEach(function (source) {
      attempt(source).then(function (r) {
        if (done) return
        done = true; clearTimeout(timer); resolve(r)
      }).catch(function (e) {
        lastError = e
        if (--pending <= 0 && !done) { done = true; clearTimeout(timer); reject(lastError || new Error('所有音源均取链失败')) }
      })
    })
  })
}
function lxPickBestSong(items, title, singer, duration) {
  var wantTitle = lxNormalizeTitle(title)
  var wantSinger = lxNormalizeName(singer)
  var best = null, bestScore = -1
  for (var i = 0; i < items.length; i++) {
    var item = items[i]
    if (!item) continue
    var nt = lxNormalizeTitle(item.name || item.title)
    var ns = lxNormalizeName(item.singer || item.artist)
    var score = 0
    if (nt && wantTitle) {
      if (nt === wantTitle) score += 70
      else if (nt.indexOf(wantTitle) >= 0 || wantTitle.indexOf(nt) >= 0) score += 45
      else continue
    }
    if (ns && wantSinger) {
      // 歌手一致优先；跨平台没有原唱版权（如周杰伦部分歌曲只在 QQ 有）时，
      // 允许同名翻唱/现场版兜底但降权，避免直接「没有可用音源」失败。
      if (ns === wantSinger || ns.indexOf(wantSinger) >= 0 || wantSinger.indexOf(ns) >= 0) score += 25
      else score -= 20
    }
    var dur = lxSongDuration(item)
    if (duration && dur && Math.abs(dur - duration) <= 8) score += 20
    if (score > bestScore) { bestScore = score; best = item }
  }
  return bestScore > 0 ? best : null
}
async function lxCrossPlatformFallback(platform, songInfo, requestedQuality, timeoutMs) {
  var budget = Math.max(500, lxNum(timeoutMs) || 6000)
  var deadline = Date.now() + budget
  var title = lxStr(songInfo.name || songInfo.title)
  var singer = lxStr(songInfo.singer || songInfo.artist)
  var duration = lxSongDuration(songInfo)
  if (!title) return null
  var keyword = (title + ' ' + singer).trim()
  // 只搜索当前有可用自定义源的平台；QQ/酷我解析更快更稳，网易放最后兜底。
  var fallbackOrder = ['tx', 'kw', 'kg', 'mg', 'wy']
  var targets = fallbackOrder.filter(function (p) {
    if (p === platform) return false
    for (var si = 0; si < lxState.sources.length; si++) {
      if (lxSourceSupports(lxState.sources[si], p)) return true
    }
    return false
  })
  var results = await Promise.all(targets.map(function (p) {
    var left = deadline - Date.now()
    if (left <= 300) return Promise.resolve({ platform: p, list: [] })
    return lxPlatformSearch(p, keyword, 1, 6, Math.min(6000, left)).then(function (r) { return { platform: p, list: r.list || [] } }).catch(function () { return { platform: p, list: [] } })
  }))
  var candidates = []
  for (var i = 0; i < results.length; i++) {
    var item = lxPickBestSong(results[i].list, title, singer, duration)
    if (item) candidates.push({ platform: results[i].platform, item: item })
  }
  for (var c = 0; c < candidates.length; c++) {
    var leftBudget = deadline - Date.now()
    if (leftBudget <= 300) break
    try {
      var resolved = await lxResolveWithSources(candidates[c].platform, candidates[c].item, requestedQuality, leftBudget)
      return {
        url: resolved.url,
        quality: resolved.quality,
        source: resolved.source,
        source_data: lxSourceDataFor(candidates[c].platform, resolved.quality, candidates[c].item),
        used_fallback: true
      }
    } catch (e) { }
  }
  return null
}
function lxExtractSourceInput(body) {
  var sd = body && body.source_data
  if (typeof sd === 'string') {
    try { sd = JSON.parse(sd) } catch (e) { sd = null }
  }
  if (!sd || typeof sd !== 'object') throw new Error('缺少 source_data')
  var platform = lxPlatformName(sd.platform || sd.source || (sd.songInfo && (sd.songInfo.source || sd.songInfo.platform)) || '')
  if (LX_PLATFORMS.indexOf(platform) < 0) {
    if (sd.songInfo && sd.songInfo.source) platform = lxPlatformName(sd.songInfo.source)
  }
  if (LX_PLATFORMS.indexOf(platform) < 0) throw new Error('不支持的平台: ' + (platform || '未知'))
  var songInfo = sd.songInfo || sd.song_info || sd.musicInfo
  if (!songInfo || typeof songInfo !== 'object') {
    if (sd.songmid || sd.hash || sd.musicId || sd.name || sd.title) songInfo = Object.assign({}, sd)
    else songInfo = {}
  } else {
    songInfo = Object.assign({}, songInfo)
  }
  if (!songInfo.source) songInfo.source = platform
  if (platform === 'tx' && sd.songInfo && sd.songInfo.raw && typeof sd.songInfo.raw === 'object') {
    songInfo = Object.assign({}, sd.songInfo.raw, songInfo)
  }
  if (platform === 'wy' && sd.raw && typeof sd.raw === 'object' && !sd.raw.baseInfo) {
    // 网易云原始字段兼容
  }
  return { platform: platform, songInfo: songInfo, raw: sd }
}
async function lxHandleMusicURL(body) {
  await lxReady()
  var input = lxExtractSourceInput(body)
  var settings = lxState.settings || lxDefaultSettings()
  var purpose = String(body.purpose || body.intent || 'play')
  var quality = LX_QUALITIES.indexOf(String(body.quality || '')) >= 0
    ? String(body.quality)
    : (purpose === 'download' ? settings.downloadQuality : settings.playQuality)
  quality = LX_QUALITIES.indexOf(quality) >= 0 ? quality : '320k'
  var switchTimeoutMs = Math.max(lxSwitchTimeoutMs(settings), 20000)
  try {
    var r = await lxResolveWithSources(input.platform, input.songInfo, quality, switchTimeoutMs)
    return { url: r.url, quality: r.quality }
  } catch (e) {
    lxAddLog('当前平台取链超时/失败（' + Math.round(switchTimeoutMs / 1000) + 's），尝试跨平台换源: ' + String(e && e.message || e))
    if (settings.autoSwitch) {
      var fb = await lxCrossPlatformFallback(input.platform, input.songInfo, quality, switchTimeoutMs)
      if (fb) return fb
    }
    throw e
  }
}

// ============ 平台元数据接口 ============
function lxWrapAsync(handler) {
  return function (req) {
    return Promise.resolve().then(function () { return handler(req) }).catch(function (e) {
      var msg = e && e.message ? e.message : String(e)
      return jsonResp(lxErrEnv(msg))
    })
  }
}
function lxQueryParams(req) { return parseQuery(req && req.query) }

router.get('/api/hotsearch', lxWrapAsync(async function (req) {
  var q = lxQueryParams(req)
  var platform = lxPlatformName(q.source || q.source_id || 'tx')
  var data = await lxPlatformHot(platform)
  return jsonResp(lxEnvelope(data))
}))
router.post('/api/search', lxWrapAsync(async function (req) {
  var body = lxParseBody(req)
  // 宿主 SourceResolver 跨插件搜索（无 source_id/type）
  if (body.source_id === undefined && body.type === undefined && body.page_size !== undefined) {
    var keyword = String(body.keyword || '').trim()
    var limit = Math.max(1, Math.min(100, lxNum(body.page_size) || 10))
    if (!keyword) return jsonResp({ results: [] })
    var platforms = LX_PLATFORMS.concat()
    var groups = await Promise.all(platforms.map(function (p) {
      return lxPlatformSearch(p, keyword, 1, Math.max(6, Math.ceil(limit / platforms.length) + 2)).then(function (r) { return r.list || [] }).catch(function () { return [] })
    }))
    var results = []
    for (var i = 0; i < groups.length; i++) {
      var items = groups[i]
      for (var j = 0; j < items.length && results.length < limit; j++) {
        var item = items[j]
        if (!item) continue
        var platform = item.source || platforms[i]
        results.push({
          title: lxStr(item.name || item.title),
          artist: lxStr(item.singer || item.artist),
          album: lxStr(item.albumName || item.album),
          duration: lxSongDuration(item),
          cover_url: lxSongCover(item),
          source_data: lxSourceDataFor(platform, '320k', item)
        })
      }
    }
    return jsonResp({ results: results })
  }
  // 发现搜索
  var platform2 = lxPlatformName(body.source_id || 'tx')
  var kw = String(body.keyword || '').trim()
  if (!kw) return jsonResp(lxEnvelope({ list: [], total: 0, page: 1, limit: 20, source: platform2 }))
  var data = await lxPlatformSearch(platform2, kw, lxNum(body.page) || 1, 20)
  return jsonResp(lxEnvelope(data))
}))
router.post('/api/search/topone', lxWrapAsync(async function (req) {
  var body = lxParseBody(req)
  var keyword = String(body.keyword || '').trim()
  var hint = body.hint && typeof body.hint === 'object' ? body.hint : null
  var title = hint && hint.title ? String(hint.title) : keyword
  var singer = hint && hint.artist ? String(hint.artist) : ''
  var duration = hint && hint.duration ? lxNum(hint.duration) : 0
  if (!keyword) return jsonResp({ code: 404, msg: 'not found', data: null })
  var searchKw = hint && hint.title ? String(hint.title) : keyword
  var results = await Promise.all(LX_PLATFORMS.map(function (p) {
    return lxPlatformSearch(p, searchKw, 1, 8).then(function (r) { return { platform: p, list: r.list || [] } }).catch(function () { return { platform: p, list: [] } })
  }))
  var best = null, bestPlatform = '', bestScore = -1
  for (var i = 0; i < results.length; i++) {
    var list = results[i].list
    for (var j = 0; j < list.length; j++) {
      var item = list[j]
      var nt = lxNormalizeTitle(item.name || item.title)
      var want = lxNormalizeTitle(title)
      var ns = lxNormalizeName(item.singer || item.artist)
      var ws = lxNormalizeName(singer)
      var score = 0
      if (nt && want) {
        if (nt === want) score += 70
        else if (nt.indexOf(want) >= 0 || want.indexOf(nt) >= 0) score += 45
        else continue
      }
      if (ws) {
        if (ns === ws || ns.indexOf(ws) >= 0 || ws.indexOf(ns) >= 0) score += 25
        else continue
      }
      var d = lxSongDuration(item)
      if (duration && d && Math.abs(d - duration) <= 8) score += 5
      if (score > bestScore) { bestScore = score; best = item; bestPlatform = results[i].platform }
    }
  }
  if (!best) return jsonResp({ code: 404, msg: 'not found', data: null })
  var cover = lxSongCover(best)
  var dur = lxSongDuration(best)
  return jsonResp({
    code: 0, msg: '',
    data: {
      title: lxStr(best.name || best.title),
      artist: lxStr(best.singer || best.artist),
      album: lxStr(best.albumName || best.album),
      duration: dur,
      cover_url: cover,
      plugin_entry_path: 'lxmusic',
      source_data: lxSourceDataFor(bestPlatform, '320k', best),
      dedup_key: 'lxmusic:' + lxSongKey(best)
    }
  })
}))
router.get('/api/songlist/tags', lxWrapAsync(async function (req) {
  var q = lxQueryParams(req)
  var platform = lxPlatformName(q.source_id || 'tx')
  return jsonResp(lxEnvelope(await lxPlatformSonglistTags(platform)))
}))
router.get('/api/songlist/sorts', lxWrapAsync(async function (req) {
  var q = lxQueryParams(req)
  var platform = lxPlatformName(q.source_id || 'tx')
  return jsonResp(lxEnvelope(lxPlatformSonglistSorts(platform)))
}))
router.get('/api/songlist/list', lxWrapAsync(async function (req) {
  var q = lxQueryParams(req)
  var platform = lxPlatformName(q.source_id || 'tx')
  return jsonResp(lxEnvelope(await lxPlatformSonglistList(platform, q.sort_id || '', q.tag_id || '', lxNum(q.page) || 1)))
}))
router.get('/api/songlist/search', lxWrapAsync(async function (req) {
  var q = lxQueryParams(req)
  var page = lxNum(q.page) || 1
  if (q.source_id === 'all') {
    var groups = await Promise.all(LX_PLATFORMS.map(function (p) {
      return lxPlatformSonglistSearch(p, q.keyword || '', page)
        .then(function (r) { return (r.list || []).map(function (it) { it.source = it.source || p; return it }) })
        .catch(function () { return [] })
    }))
    var merged = []
    groups.forEach(function (g) { merged = merged.concat(g) })
    var pc = function (v) {
      var n = parseFloat(String(v || '').replace(/[^0-9.]/g, '')) || 0
      if (/亿/.test(v)) return n * 1e8
      if (/万/.test(v)) return n * 1e4
      return n
    }
    merged.sort(function (x, y) { return pc(y.play_count) - pc(x.play_count) })
    return jsonResp(lxEnvelope({ list: merged.slice(0, 20), total: merged.length, page: page, limit: 20, source: 'all' }))
  }
  var platform = lxPlatformName(q.source_id || 'tx')
  return jsonResp(lxEnvelope(await lxPlatformSonglistSearch(platform, q.keyword || '', page)))
}))
router.get('/api/songlist/detail', lxWrapAsync(async function (req) {
  var q = lxQueryParams(req)
  var platform = lxPlatformName(q.source_id || 'tx')
  var detail = await lxPlatformSonglistDetail(platform, q.id || '', lxNum(q.page) || 1)
  detail.info = Object.assign({ id: String(q.id || ''), name: '歌单', source: platform }, detail.info || {})
  return jsonResp(lxEnvelope(detail))
}))
router.post('/api/covers', lxWrapAsync(async function (req) {
  var body = lxParseBody(req)
  var platform = lxPlatformName(body.platform || body.source_id || '')
  var items = (Array.isArray(body.items) ? body.items : []).slice(0, 48).map(function (it) {
    return { name: lxStr(it && (it.name || it.title)), singer: lxStr(it && (it.singer || it.artist)), songmid: lxStr(it && it.songmid), albumId: lxStr(it && (it.albumId || it.album_id)), hash: lxStr(it && it.hash), img: '' }
  })
  await lxEnrichCovers(platform, items)
  return jsonResp(lxEnvelope({ imgs: items.map(function (it) { return it.img || '' }) }))
}))
router.get('/api/leaderboard/boards', lxWrapAsync(async function (req) {
  var q = lxQueryParams(req)
  var platform = lxPlatformName(q.source_id || 'tx')
  return jsonResp(lxEnvelope(await lxPlatformBoards(platform)))
}))
router.get('/api/leaderboard/list', lxWrapAsync(async function (req) {
  var q = lxQueryParams(req)
  var platform = lxPlatformName(q.source_id || 'tx')
  return jsonResp(lxEnvelope(await lxPlatformBoardSongs(platform, q.board_id || '', lxNum(q.page) || 1)))
}))
router.post('/api/music/url', lxWrapAsync(async function (req) {
  var body = lxParseBody(req)
  try {
    var result = await lxHandleMusicURL(body)
    return jsonResp(result)
  } catch (e) {
    return jsonResp({ error: String(e && e.message || e) }, 502)
  }
}))

// ============ 导入歌曲 / 歌单列表（发现页与旧契约兼容） ============
// 宿主 SDK：songloft.songs.create(inputs, {probeMetadata}) 批量建 remote 歌
// （自动关联本插件、按 plugin_entry_path+dedup_key 去重 upsert，需 songs.write）；
// songloft.playlists.list/create/addSongs（需 playlists.read/write），
// addSongs 返回 {added, skipped}，已在歌单内的计入 skipped。
function lxImportInput(item, body) {
  if (!item || typeof item !== 'object') return null
  var platform = lxPlatformName(item.source || item.platform || item.source_id || (body && body.source_id) || '')
  if (LX_PLATFORMS.indexOf(platform) < 0) return null
  var title = lxStr(item.name || item.title).trim()
  if (!title) return null
  var settings = lxState.settings || lxDefaultSettings()
  var quality = LX_QUALITIES.indexOf(String(item.quality || '')) >= 0 ? String(item.quality) : settings.playQuality
  var songInfo = Object.assign({}, item)
  delete songInfo.quality
  if (!songInfo.source) songInfo.source = platform
  return {
    title: title,
    artist: lxStr(item.singer || item.artist),
    album: lxStr(item.albumName || item.album),
    coverUrl: lxSongCover(item) || lxCoverFromAlbumId(platform, item),
    duration: lxSongDuration(item),
    sourceData: JSON.stringify(lxSourceDataFor(platform, quality, songInfo)),
    // 与旧洛雪插件存量歌一致的去重键格式（平台:歌曲ID），避免重复建歌
    dedupKey: lxStr(item.dedup_key) || (platform + ':' + lxSongKey(item))
  }
}
async function lxHandleSongsImport(body) {
  await lxReady()
  var songs = body && Array.isArray(body.songs) ? body.songs : []
  if (!songs.length) throw new Error('缺少 songs')
  if (songs.length > 500) throw new Error('单次导入上限 500 首，请分批导入')
  if (!songloft.songs || typeof songloft.songs.create !== 'function' ||
      !songloft.playlists || typeof songloft.playlists.addSongs !== 'function') {
    throw new Error('宿主不支持歌曲导入（需 songs.write / playlists.write 权限与较新宿主版本）')
  }
  var inputs = [], seen = {}, skipped = 0, failed = 0
  for (var i = 0; i < songs.length; i++) {
    var input = lxImportInput(songs[i], body)
    if (!input) { failed++; continue }
    if (seen[input.dedupKey]) { skipped++; continue }
    seen[input.dedupKey] = true
    inputs.push(input)
  }
  // 导入前补刮削封面（搜索结果可能无 img，按平台分组并行补）
  var byPlatform = {}
  inputs.forEach(function (inp, idx) {
    if (inp.coverUrl) return
    var sd = {}
    try { sd = JSON.parse(inp.sourceData) } catch (e) { }
    var plat = sd.platform || ''
    if (!byPlatform[plat]) byPlatform[plat] = []
    byPlatform[plat].push({ inp: inp, item: sd.songInfo || {}, idx: idx })
  })
  await Promise.all(Object.keys(byPlatform).map(async function (plat) {
    var group = byPlatform[plat]
    await lxEnrichCovers(plat, group.map(function (g) { return g.item }))
    group.forEach(function (g) { if (g.item.img) g.inp.coverUrl = g.item.img })
  }))
  var created = inputs.length ? await songloft.songs.create(inputs, { probeMetadata: false }) : []
  var songIds = (Array.isArray(created) ? created : []).map(function (s) { return lxNum(s && s.id) }).filter(function (id) { return id > 0 })
  failed += Math.max(0, inputs.length - songIds.length)
  var playlistId = lxNum(body.playlist_id || body.playlistId)
  var newName = lxStr(body.new_playlist_name || body.newPlaylistName).trim()
  if (!playlistId && newName) {
    try {
      var pl = await songloft.playlists.create({ name: newName, type: 'normal' })
      playlistId = lxNum(pl && pl.id)
    } catch (e) {
      // 同名歌单已存在时复用它，而不是让整批导入失败
      var existing = await songloft.playlists.list()
      var hit = (Array.isArray(existing) ? existing : []).filter(function (p) { return p && lxStr(p.name) === newName })[0]
      playlistId = lxNum(hit && hit.id)
      if (!playlistId) throw e
    }
    if (!playlistId) throw new Error('新建歌单失败')
  }
  var success = songIds.length
  if (playlistId && songIds.length) {
    var r = await songloft.playlists.addSongs(playlistId, songIds)
    success = lxNum(r && r.added)
    skipped += lxNum(r && r.skipped)
  }
  lxAddLog('导入歌曲: total=' + songs.length + ' success=' + success + ' skipped=' + skipped + ' failed=' + failed + ' playlist_id=' + (playlistId || '-'))
  return {
    success: success,
    total: songs.length,
    skipped: skipped,
    failed: failed,
    playlist_id: playlistId || null,
    song_ids: songIds
  }
}
router.post('/api/songs/import', lxWrapAsync(async function (req) {
  var body = lxParseBody(req)
  try {
    var result = await lxHandleSongsImport(body)
    return jsonResp(lxEnvelope(result))
  } catch (e) {
    var msg = String(e && e.message || e)
    return jsonResp({ code: 400, msg: msg, data: null, error: msg }, 400)
  }
}))
router.get('/api/playlists', lxWrapAsync(async function () {
  if (!songloft.playlists || typeof songloft.playlists.list !== 'function') {
    return jsonResp({ code: 400, msg: '宿主不支持歌单列表（需 playlists.read 权限）', data: null }, 400)
  }
  var list = await songloft.playlists.list()
  var out = (Array.isArray(list) ? list : [])
    .filter(function (p) { return p && (!p.type || p.type === 'normal') })
    .map(function (p) { return { id: lxNum(p.id), name: lxStr(p.name), song_count: lxNum(p.song_count) } })
  return jsonResp(lxEnvelope(out))
}))

// ============ 源管理 / 日志 API（供音源猎手与 UI 内部调用） ============
router.get('/api/sources', lxWrapAsync(async function () {
  await lxReady()
  return jsonResp(lxEnvelope(lxState.sources.map(lxPublicSource)))
}))
router.post('/api/sources/import-url', async function (req) {
  try {
    await lxReady()
    var body = lxParseBody(req)
    var rec = await lxImportSourceFromUrl(body.url, body.meta)
    return jsonResp(lxEnvelope(lxPublicSource(rec)))
  } catch (e) {
    var msg = String(e && e.message || e)
    return jsonResp({ error: msg, code: 400, msg: msg, data: null }, 400)
  }
})
router.delete('/api/sources', lxWrapAsync(async function (req) {
  await lxReady()
  var q = lxQueryParams(req)
  var id = q.id || ''
  var idx = -1
  for (var i = 0; i < lxState.sources.length; i++) if (String(lxState.sources[i].id) === String(id)) { idx = i; break }
  if (idx < 0) return jsonResp({ error: 'source not found' }, 404)
  var removed = lxState.sources.splice(idx, 1)[0]
  await lxSaveSourcesNow()
  lxAddLog('音源删除: id=' + removed.id + ', name=' + (removed.name || removed.filename))
  return jsonResp(lxEnvelope({ id: removed.id }))
}))
router.get('/api/logs', lxWrapAsync(async function () {
  await lxReady()
  return jsonResp(lxEnvelope(lxLogs.slice()))
}))
router.get('/api/hunter/lx-settings', lxWrapAsync(async function () {
  await lxReady()
  return jsonResp(lxState.settings || lxDefaultSettings())
}))
router.post('/api/hunter/lx-settings', lxWrapAsync(async function (req) {
  await lxReady()
  var body = lxParseBody(req)
  lxState.settings = lxNormalizeSettings(Object.assign({}, lxState.settings || lxDefaultSettings(), body))
  await lxSaveSettings()
  return jsonResp(lxState.settings)
}))
router.get('/api/hunter/lx-sources', lxWrapAsync(async function () {
  await lxReady()
  return jsonResp({ sources: lxState.sources.map(lxPublicSource) })
}))
router.post('/api/hunter/lx-sources/toggle', lxWrapAsync(async function (req) {
  await lxReady()
  var body = lxParseBody(req)
  var rec = lxFindSource(body.id)
  if (!rec) return jsonResp({ error: 'source not found' }, 404)
  rec.enabled = body.enabled !== false
  await lxSaveSourcesNow()
  return jsonResp(lxPublicSource(rec))
}))
router.post('/api/hunter/lx-sources/update', lxWrapAsync(async function (req) {
  await lxReady()
  var body = lxParseBody(req)
  var rec = lxFindSource(body.id)
  if (!rec) return jsonResp({ error: 'source not found' }, 404)
  if (typeof body.name === 'string' && body.name.trim()) rec.name = body.name.trim()
  if (typeof body.enabled === 'boolean') rec.enabled = body.enabled
  await lxSaveSourcesNow()
  lxAddLog('音源修改: id=' + rec.id + ', name=' + (rec.name || rec.filename))
  return jsonResp(lxPublicSource(rec))
}))
router.post('/api/hunter/lx-sources/clear', lxWrapAsync(async function () {
  await lxReady()
  var cleared = lxState.sources.length
  lxState.sources = []
  await lxSaveSourcesNow()
  lxAddLog('清空系统音源: ' + cleared + ' 个')
  return jsonResp({ ok: true, removed: cleared })
}))
router.post('/api/hunter/lx-sources/delete', lxWrapAsync(async function (req) {
  await lxReady()
  var body = lxParseBody(req)
  var idx = -1
  for (var i = 0; i < lxState.sources.length; i++) if (String(lxState.sources[i].id) === String(body.id)) { idx = i; break }
  if (idx < 0) return jsonResp({ error: 'source not found' }, 404)
  var removed = lxState.sources.splice(idx, 1)[0]
  await lxSaveSourcesNow()
  lxAddLog('音源删除: id=' + removed.id)
  return jsonResp({ ok: true, id: removed.id })
}))

// ============ 歌词搜索（宿主歌词提供者） ============
function lxSdkLyrics() {
  try { return (globalThis.__lxSdk && globalThis.__lxSdk.lyrics) || __lxSdk.lyrics || {} } catch (e) { return {} }
}
function lxLyricPayload(raw) {
  if (!raw || typeof raw !== 'object') return null
  var out = {
    lyric: lxStr(raw.lyric),
    tlyric: lxStr(raw.tlyric),
    rlyric: lxStr(raw.rlyric),
    lxlyric: lxStr(raw.lxlyric),
  }
  out.lyric = out.lyric.trim()
  out.tlyric = out.tlyric.trim()
  out.rlyric = out.rlyric.trim()
  out.lxlyric = out.lxlyric.trim()
  if (!out.lyric && out.lxlyric) {
    out.lyric = out.lxlyric.replace(/<[^>]+>/g, '').trim()
  }
  if (!out.lyric) return null
  return out
}
async function lxWyGetLyric(id) {
  id = lxStr(id).trim()
  if (!id) throw new Error('缺少网易云歌曲 ID')
  var url = 'https://music.163.com/api/song/lyric?id=' + encodeURIComponent(id) + '&lv=-1&kv=-1&tv=-1&rv=-1'
  var r = await lxTimeout(fetch(url, {
    headers: { 'User-Agent': UA, 'Referer': 'https://music.163.com/' },
  }).then(function (resp) {
    if (!resp.ok) throw new Error('网易云歌词 HTTP ' + resp.status)
    return resp.text()
  }), 4500, 'wy 歌词')
  var body = null
  try { body = JSON.parse(r) } catch (e) { throw new Error('网易云歌词响应解析失败') }
  var payload = lxLyricPayload({
    lyric: body && body.lrc && body.lrc.lyric,
    tlyric: body && body.tlyric && body.tlyric.lyric,
    rlyric: body && body.romalrc && body.romalrc.lyric,
  })
  if (!payload) throw new Error('网易云无歌词')
  return payload
}
async function lxPlatformLyric(platform, item, timeoutMs) {
  platform = lxPlatformName(platform)
  if (platform === 'wy') return lxWyGetLyric(item && (item.songmid || item.id))
  var mod = lxSdkLyrics()[platform]
  if (!mod || typeof mod.getLyric !== 'function') throw new Error('平台不支持歌词: ' + platform)
  var budget = Math.max(800, Math.min(6000, lxNum(timeoutMs) || 4200))
  var work = Promise.resolve().then(function () {
    var req = mod.getLyric(Object.assign({}, item))
    return req && typeof req.promise !== 'undefined' ? req.promise : req
  })
  var raw = await lxTimeout(work, budget, platform + ' 歌词')
  var payload = lxLyricPayload(raw)
  if (!payload) throw new Error('无歌词: ' + platform)
  return payload
}
function lxLyricCandidateScore(item, title, artist, album, duration) {
  if (!item) return -1
  var wantTitle = lxNormalizeTitle(title)
  var nt = lxNormalizeTitle(item.name || item.title)
  if (!wantTitle || !nt) return -1
  var score = 0
  if (nt === wantTitle) score += 80
  else if (nt.indexOf(wantTitle) >= 0 || wantTitle.indexOf(nt) >= 0) score += 50
  else return -1
  var wantArtist = lxNormalizeName(artist)
  var ns = lxNormalizeName(item.singer || item.artist)
  if (wantArtist && ns) {
    if (ns === wantArtist) score += 30
    else if (ns.indexOf(wantArtist) >= 0 || wantArtist.indexOf(ns) >= 0) score += 22
    else return -1
  }
  var wantAlbum = lxNormalizeName(album)
  var na = lxNormalizeName(item.albumName || item.album)
  if (wantAlbum && na && (na === wantAlbum || na.indexOf(wantAlbum) >= 0 || wantAlbum.indexOf(na) >= 0)) score += 6
  var wantDur = lxNum(duration)
  var dur = lxSongDuration(item)
  if (wantDur > 0 && dur > 0) {
    var diff = Math.abs(wantDur - dur)
    if (diff <= 5) score += 18
    else if (diff <= 12) score += 8
    else if (diff > 60) score -= 12
  }
  return score
}
async function lxFindLyrics(title, artist, album, duration) {
  var keyword = (title + (artist ? ' ' + artist : '')).trim()
  if (!keyword) return null
  var SEARCH_TMO = 3000
  var LYRIC_TMO = 3200
  // 各平台「搜索 → 选最佳候选 → 取歌词」独立流水线并行，谁先成功就立即返回，
  // 不再等最慢平台或最高分候选，避免长时间占用插件 worker 拖慢取链。
  return new Promise(function (resolve) {
    var pending = LX_PLATFORMS.length
    var settled = false
    function finish(payload) {
      if (settled) return
      settled = true
      resolve(payload)
    }
    LX_PLATFORMS.forEach(function (platform) {
      var stageDone = false
      function claim() {
        if (settled || stageDone) return false
        stageDone = true
        return true
      }
      function fail() {
        if (claim()) {
          pending--
          if (pending <= 0) finish(null)
        }
      }
      lxPlatformSearch(platform, keyword, 1, 6, SEARCH_TMO).then(function (r) {
        var list = (r && r.list) || []
        var best = null
        var bestScore = -1
        for (var j = 0; j < list.length; j++) {
          var sc = lxLyricCandidateScore(list[j], title, artist, album, duration)
          if (sc > bestScore) { bestScore = sc; best = list[j] }
        }
        if (!best || bestScore <= 0) throw new Error('无匹配候选')
        return lxPlatformLyric(platform, best, LYRIC_TMO)
      }).then(function (payload) {
        if (!payload) throw new Error('无歌词')
        if (!claim()) return
        try { lxAddLog('歌词命中: ' + title + (artist ? ' - ' + artist : '') + ' (' + platform + ')') } catch (e) { }
        finish(payload)
      }).catch(fail)
    })
  })
}
var lxLyricMemo = {}
var lxLyricMemoKeys = []
var lxLyricInflight = {}
function lxLyricMemoSet(key, payload) {
  lxLyricMemo[key] = { payload: payload, expires: Date.now() + (payload ? 30 * 60 * 1000 : 60 * 1000) }
  var idx = lxLyricMemoKeys.indexOf(key)
  if (idx >= 0) lxLyricMemoKeys.splice(idx, 1)
  lxLyricMemoKeys.push(key)
  while (lxLyricMemoKeys.length > 80) {
    var old = lxLyricMemoKeys.shift()
    delete lxLyricMemo[old]
  }
}
function lxSearchLyricsCached(key, title, artist, album, duration) {
  var hit = lxLyricMemo[key]
  if (hit && hit.expires > Date.now()) return Promise.resolve(hit.payload ? Object.assign({}, hit.payload) : null)
  if (lxLyricInflight[key]) return lxLyricInflight[key]
  var p = lxFindLyrics(title, artist, album, duration).then(function (payload) {
    lxLyricMemoSet(key, payload)
    return payload
  }).catch(function () {
    lxLyricMemoSet(key, null)
    return null
  }).finally(function () {
    delete lxLyricInflight[key]
  })
  lxLyricInflight[key] = p
  return p
}
router.get('/lyric-search', function (req) {
  var q = lxQueryParams(req)
  var title = lxStr(q.title).trim()
  var artist = lxStr(q.artist).trim()
  var album = lxStr(q.album).trim()
  var duration = lxNum(q.duration)
  if (!title) return jsonResp({ error: 'missing title' }, 400)
  var key = [lxNormalizeTitle(title), lxNormalizeName(artist), lxNormalizeName(album), Math.round(duration || 0)].join('|')
  return lxSearchLyricsCached(key, title, artist, album, duration).then(function (payload) {
    if (!payload) return jsonResp({ error: 'no lyrics' }, 404)
    return jsonResp(payload)
  }).catch(function (e) {
    return jsonResp({ error: String(e && e.message || e) }, 404)
  })
})

// 旧洛雪插件存量歌的 lyric_remote_url 兼容路由：
// /api/direct/lyric?source=kw&musicId= / tx&songmid= / wy&musicId= / kg&hash=
router.get('/api/direct/lyric', function (req) {
  var q = lxQueryParams(req)
  var platform = lxPlatformName(q.source || q.source_id || '')
  var item = {
    source: platform,
    songmid: lxStr(q.songmid || q.musicId || q.id || q.hash),
    musicId: lxStr(q.musicId || q.id),
    hash: lxStr(q.hash),
    albumId: lxStr(q.albumId || q.album_id),
    name: lxStr(q.name || q.title),
    singer: lxStr(q.singer || q.artist)
  }
  if (LX_PLATFORMS.indexOf(platform) < 0 || !item.songmid) {
    return jsonResp({ error: 'missing source or song id' }, 400)
  }
  return lxPlatformLyric(platform, item, 6000).then(function (payload) {
    return jsonResp(payload)
  }).catch(function (e) {
    return jsonResp({ error: String(e && e.message || e) }, 404)
  })
})

// ============ 初始化钩子包装 ============
var lxPrevOnInit = globalThis.onInit
var lxPrevOnDeinit = globalThis.onDeinit
globalThis.onInit = function () {
  lxReady().catch(function (e) { try { songloft.log.warn('[lxmusic] init failed: ' + String(e)) } catch (_) { } })
  // 向宿主注册歌词提供者（/lyric-search）
  try {
    if (songloft.lyrics && typeof songloft.lyrics.registerProvider === 'function') {
      songloft.lyrics.registerProvider()
    }
  } catch (e) { }
  // 向 miot 注册语音搜索源（失败不影响启动）
  try {
    if (songloft.comm && typeof songloft.comm.call === 'function') {
      songloft.comm.call('miot', 'register-search-provider', { name: '落雪音源', searchPath: '/api/search/topone' }, 2500).catch(function () { })
    }
  } catch (e) { }
  if (typeof lxPrevOnInit === 'function') return lxPrevOnInit.apply(this, arguments)
}
globalThis.onDeinit = function () {
  if (lxState.saveTimer) { clearTimeout(lxState.saveTimer); lxState.saveTimer = null }
  try {
    for (var envKey in lxEnvCache) {
      if (lxEnvCache[envKey] && lxEnvCache[envKey].envName) lxDestroyEnv(lxEnvCache[envKey].envName)
    }
  } catch (e) { }
  lxEnvCache = {}
  try { lxSaveSourcesNow().catch(function () { }) } catch (e) { }
  if (typeof lxPrevOnDeinit === 'function') return lxPrevOnDeinit.apply(this, arguments)
}
