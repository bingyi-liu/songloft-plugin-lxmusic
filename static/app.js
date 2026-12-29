'use strict'
/* 落雪音源（融合版）前端 — 音源管理 / 定时任务 / 设置
   顶部三个菜单按钮由宿主注入主题令牌驱动，不再使用左侧汉堡菜单。 */
var BASE = '/api/v1/jsplugin/lxmusic/api/hunter'

/* ---------- 鉴权与请求 ---------- */
function resolveToken() {
  try {
    var t = window.SongloftPlugin && window.SongloftPlugin.getAuthToken && window.SongloftPlugin.getAuthToken()
    if (t) return String(t)
  } catch (e) {}
  var m = location.search.match(/[?&]access_token=([^&]+)/)
  if (m) return decodeURIComponent(m[1])
  try {
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i) || ''
      if (!/token/i.test(k)) continue
      var v = localStorage.getItem(k) || ''
      if (v.indexOf('eyJ') === 0) return v
      try { var o = JSON.parse(v); if (o && (o.access_token || o.accessToken)) return o.access_token || o.accessToken } catch (e) {}
    }
  } catch (e) {}
  return ''
}
var TOKEN = resolveToken()
function withAuth(path, opts) {
  if (!TOKEN) TOKEN = resolveToken()
  opts = opts || {}
  if (TOKEN) {
    var h = opts.headers || {}
    h['Authorization'] = 'Bearer ' + TOKEN
    opts.headers = h
    path += (path.indexOf('?') >= 0 ? '&' : '?') + 'access_token=' + encodeURIComponent(TOKEN)
  }
  return { path: path, opts: opts }
}
function $(id) { return document.getElementById(id) }
function $val(id, dft) { var el = $(id); return el ? el.value : dft }
function $chk(id) { var el = $(id); return !!(el && el.checked) }
function api(path, opts) {
  var w = withAuth(path, opts)
  return fetch(BASE + w.path, w.opts).then(function (r) {
    return r.text().then(function (t) {
      var d = {}
      try { d = JSON.parse(t) } catch (e) { d = { error: t } }
      if (!r.ok) throw new Error(d.error || ('HTTP ' + r.status))
      return d
    })
  })
}

/* ---------- 工具 ---------- */
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]
  })
}
function fmtSize(n) {
  if (!n) return '—'
  if (n < 1024) return n + 'B'
  if (n < 1048576) return (n / 1024).toFixed(1) + 'K'
  return (n / 1048576).toFixed(1) + 'M'
}
function fmtTime(ts) {
  if (!ts) return '—'
  var t = new Date(ts)
  return t.getFullYear() + '-' + ('0' + (t.getMonth() + 1)).slice(-2) + '-' + ('0' + t.getDate()).slice(-2) +
    ' ' + ('0' + t.getHours()).slice(-2) + ':' + ('0' + t.getMinutes()).slice(-2)
}
function fmtShort(ts) {
  if (!ts) return '—'
  var t = new Date(ts)
  var now = new Date()
  var sameYear = t.getFullYear() === now.getFullYear()
  return (sameYear ? '' : (t.getFullYear() + '-')) + ('0' + (t.getMonth() + 1)).slice(-2) + '-' + ('0' + t.getDate()).slice(-2) +
    ' ' + ('0' + t.getHours()).slice(-2) + ':' + ('0' + t.getMinutes()).slice(-2)
}
function fmtNext(ts) {
  if (!ts) return '—'
  var t = new Date(ts)
  var now = new Date()
  var d0 = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  var d1 = new Date(t.getFullYear(), t.getMonth(), t.getDate()).getTime()
  var day = Math.round((d1 - d0) / 86400000)
  var hm = ('0' + t.getHours()).slice(-2) + ':' + ('0' + t.getMinutes()).slice(-2)
  if (day === 0) return '今天 ' + hm
  if (day === 1) return '明天 ' + hm
  return fmtShort(ts)
}
function debounce(fn, ms) {
  var t
  return function () { clearTimeout(t); t = setTimeout(fn, ms) }
}
var toastTimer = null
function toast(msg) {
  var el = $('toast')
  if (!el) return
  el.textContent = msg
  el.hidden = false
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(function () { el.hidden = true }, 2600)
}
function guard(fn) {
  return function () {
    try {
      var r = fn.apply(this, arguments)
      if (r && typeof r.catch === 'function') r.catch(function (e) { alert(e.message || String(e)) })
    } catch (e) { alert(e.message || String(e)) }
  }
}
function onClick(id, fn) { var el = $(id); if (el) el.onclick = guard(fn) }
function bindEl(id, ev, fn) { var el = $(id); if (el) el[ev] = fn }

/* ---------- 常量与状态 ---------- */
var PLATS = ['wy', 'tx', 'kw', 'kg', 'mg']
var PLAT_NAME = { wy: '网易', tx: 'QQ', kw: '酷我', kg: '酷狗', mg: '咪咕' }
var state = {
  view: 'discover',
  sub: 'sources',
  sources: [],
  sourceTotal: 0,
  sourceOffset: 0,
  sourceLimit: 60,
  sourceLoading: false,
  imported: [],
  importedMap: {},
  stats: {},
  selected: {},
  visibleIds: [],
  jobRunning: false,
  importRunning: false,
  sched: null,
  scheduleDirty: false,
  cfg: null,
  editEntryId: ''
}
var lastLogSeq = 0
var lastLiveRefresh = 0
var importTimer = null
var importPollFails = 0
var IMPORT_POLL_MAX_FAIL = 5
var importHideTimer = null

/* ---------- 顶部导航 / 子页签 ---------- */
function showView(view) {
  state.view = view
  var navBtns = document.querySelectorAll('.lx-nav-btn')
  for (var i = 0; i < navBtns.length; i++) {
    var active = navBtns[i].getAttribute('data-view') === view
    navBtns[i].classList.toggle('active', active)
    navBtns[i].setAttribute('aria-selected', active ? 'true' : 'false')
  }
  var views = document.querySelectorAll('.lx-view')
  for (var j = 0; j < views.length; j++) views[j].classList.toggle('active', views[j].id === 'pane-' + view)
  if (view === 'schedule') refreshSchedule(false)
  if (view === 'settings') { refreshSettings(); prefetchExportCfg() }
  if (view === 'library') { if (!state.sources.length) refreshSources(); }
  try { window.scrollTo(0, 0) } catch (e) {}
}
function bindNav() {
  var navBtns = document.querySelectorAll('.lx-nav-btn')
  for (var i = 0; i < navBtns.length; i++) {
    navBtns[i].onclick = function () { showView(this.getAttribute('data-view')) }
  }
  var subBtns = document.querySelectorAll('.lx-subnav-btn')
  for (var j = 0; j < subBtns.length; j++) {
    subBtns[j].onclick = function () { showSub(this.getAttribute('data-sub')) }
  }
}
function showSub(sub) {
  state.sub = sub
  var subBtns = document.querySelectorAll('.lx-subnav-btn')
  for (var i = 0; i < subBtns.length; i++) {
    var active = subBtns[i].getAttribute('data-sub') === sub
    subBtns[i].classList.toggle('active', active)
    subBtns[i].setAttribute('aria-selected', active ? 'true' : 'false')
  }
  $('subSources').hidden = sub !== 'sources'
  $('subImported').hidden = sub !== 'imported'
  if (sub === 'imported') refreshImported()
}

/* ---------- 统计 / 音源库 ---------- */
function refreshStats() {
  return api('/stats').then(function (s) {
    state.stats = s || {}
    $('stTotal').textContent = s.total != null ? s.total : '—'
    $('stOk').textContent = s.ok != null ? s.ok : '—'
    $('stUsable').textContent = s.usable != null ? s.usable : '—'
    $('stSus').textContent = s.suspected != null ? s.suspected : '—'
    $('stImported').textContent = s.importedCount != null ? s.importedCount : '—'
    $('stLastCrawl').textContent = s.lastCrawl ? fmtShort(s.lastCrawl) : '尚未爬取'
    return s
  }).catch(function () { return null })
}
function platformChips(platforms, declared) {
  return '<div class="lx-platforms">' + PLATS.map(function (p) {
    var item = platforms && platforms[p] ? platforms[p] : null
    var st = item ? item.status : ''
    var isDeclared = !item && declared && declared[p]
    var cls = st === 'usable' ? 'up' : (st === 'failed' ? 'down' : (isDeclared ? 'declared' : ''))
    var label = st === 'usable' ? '可用' : (st === 'failed' ? '不可用' : (item ? (item.message || '未测') : (isDeclared ? '脚本声明支持' : '未检测')))
    var tip = PLAT_NAME[p] + ' · ' + label + (item && item.message ? ' · ' + item.message : '')
    return '<span class="lx-plat ' + cls + '" title="' + esc(tip) + '"><i></i>' + PLAT_NAME[p] + '</span>'
  }).join('') + '</div>'
}
function scoreHtml(e) {
  var checked = !!(e.deep && e.deep.checkedAt)
  if (!checked) return '<div class="lx-score untested" title="尚未进行可用性检测"><span class="lx-score-num">待测</span></div>'
  var score = typeof e.score === 'number' ? e.score : 0
  var cls = score >= 80 ? 'high' : (score >= 50 ? 'mid' : 'low')
  return '<div class="lx-score ' + cls + '" title="综合评分：平台可用性、版本与更新时间"><span class="lx-score-num">' + score + '</span><span class="lx-score-unit">分</span></div>'
}
function sourceTags(e) {
  var html = ''
  if (e.usable) html += '<span class="lx-tag green">实测可用</span>'
  else if (e.status === 'dead') html += '<span class="lx-tag red">已失效</span>'
  else if (e.status === 'unknown') html += '<span class="lx-tag">待检测</span>'
  else if (e.status === 'ok') html += '<span class="lx-tag">可访问</span>'
  if (e.suspected) html += '<span class="lx-tag accent">音源</span>'
  if (e.deprecated) html += '<span class="lx-tag warn" title="' + esc(e.dupReason || '重复') + '">已弃用</span>'
  if (state.importedMap[e.id]) html += '<span class="lx-tag green">已导入</span>'
  return html
}
function updateLoadMoreUI() {
  var btn = $('btnLoadMore')
  if (!btn) return
  var remain = (state.sourceTotal || 0) - state.sources.length
  if (remain > 0) {
    btn.hidden = false
    btn.disabled = !!state.sourceLoading
    btn.textContent = state.sourceLoading ? '加载中…' : '加载更多（剩余 ' + remain + ' 个）'
  } else {
    btn.hidden = true
    btn.disabled = false
  }
}
function refreshSources(reset) {
  if (reset === undefined) reset = true
  if (state.sourceLoading) return Promise.resolve()
  if (reset) {
    state.sourceOffset = 0
    state.sources = []
    state.sourceTotal = 0
  }
  var q = $('q') ? $('q').value.trim() : ''
  var filter = $('filter') ? $('filter').value : 'all'
  var offset = reset ? 0 : state.sources.length
  var url = '/sources?limit=' + state.sourceLimit + '&offset=' + offset + '&filter=' + encodeURIComponent(filter) + (q ? '&q=' + encodeURIComponent(q) : '')
  state.sourceLoading = true
  updateLoadMoreUI()
  return api(url).then(function (d) {
    var rows = d.sources || []
    state.sourceTotal = d.total != null ? d.total : rows.length
    state.sources = reset ? rows : state.sources.concat(rows)
    state.sourceOffset = state.sources.length
    var cnt = $('sourceCount')
    if (cnt) cnt.textContent = String(state.sourceTotal)
    state.sourceLoading = false
    renderSources()
    updateLoadMoreUI()
  }).catch(function (e) {
    state.sourceLoading = false
    updateLoadMoreUI()
    if (reset) {
      var el = $('sourcesList')
      if (el) el.innerHTML = '<div class="lx-empty"><strong>加载失败</strong>' + esc(e.message || String(e)) + '</div>'
    }
  })
}
function renderSources() {
  var rows = state.sources || []
  state.visibleIds = rows.map(function (e) { return e.id })
  var box = $('sourcesList')
  if (!rows.length) {
    var hasQuery = ($('q') && $('q').value.trim()) || ($('filter') && $('filter').value !== 'all')
    box.innerHTML = '<div class="lx-empty"><strong>' + (hasQuery ? '没有符合条件的音源' : '还没有音源') + '</strong>' +
      (hasQuery ? '试试更换关键词或筛选条件' : '点击上方「开始爬取」，完成后会自动检测并按评分排序') + '</div>'
    updateSelectionUI()
    return
  }
  box.innerHTML = rows.map(function (e) {
    var id = esc(e.id)
    var selected = !!state.selected[e.id]
    var checked = !!(e.deep && e.deep.checkedAt)
    var tip = '名称: ' + (e.scriptName || e.name) + '&#10;仓库: ' + (e.repo || '') + '&#10;路径: ' + (e.path || '') +
      (e.deep && e.deep.lxName ? '&#10;@name: ' + e.deep.lxName : '') +
      (e.deep && e.deep.version ? '&#10;版本: ' + e.deep.version : '') +
      (e.lastModified ? '&#10;文件更新: ' + fmtTime(e.lastModified) : '') +
      (e.contentHash ? '&#10;内容指纹: ' + String(e.contentHash).slice(0, 12) : '')
    var meta = []
    meta.push(esc(e.repo || '未知仓库'))
    meta.push(fmtSize(e.size))
    if (e.lastModified) meta.push('更新 ' + esc(fmtTime(e.lastModified)))
    if (e.deep && e.deep.version) meta.push('v' + esc(String(e.deep.version).replace(/^v/i, '')))
    return '<div class="lx-source-row' + (selected ? ' selected' : '') + '" data-id="' + id + '">' +
      '<label class="lx-check-wrap" title="选择此音源">' +
        '<input type="checkbox" data-source-id="' + id + '"' + (selected ? ' checked' : '') + ' aria-label="选择 ' + esc(e.scriptName || e.name) + '">' +
      '</label>' +
      scoreHtml(e) +
      '<div class="lx-source-main">' +
        '<div class="lx-source-title">' +
          '<span class="lx-source-name" title="' + tip + '">' + esc(e.scriptName || e.name) + '</span>' +
          sourceTags(e) +
        '</div>' +
        '<div class="lx-source-meta">' + meta.map(function (x) { return '<span>' + x + '</span>' }).join('') + '</div>' +
        platformChips(e.deep && e.deep.platforms) +
      '</div>' +
      '<div class="lx-source-side">' +
        (e.url ? '<a class="lx-icon-btn" href="' + esc(e.url) + '" target="_blank" rel="noopener" title="打开脚本源地址" aria-label="打开脚本源地址">' +
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6"/><path d="M20 4 10 14"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg></a>' : '') +
      '</div>' +
    '</div>'
  }).join('')
  updateSelectionUI()
}
function selectedIds() {
  return Object.keys(state.selected).filter(function (id) { return state.selected[id] })
}
function findSource(id) {
  for (var i = 0; i < state.sources.length; i++) if (String(state.sources[i].id) === String(id)) return state.sources[i]
  return null
}
function updateSelectionUI() {
  var ids = selectedIds()
  var info = $('selInfo')
  if (info) info.textContent = ids.length ? '已选择 ' + ids.length + ' 个音源' : '未选择音源'
  var exp = $('btnExportSelected')
  var imp = $('btnImportSelected')
  if (exp) exp.disabled = ids.length === 0
  if (imp) imp.disabled = ids.length === 0 || state.importRunning
  var all = $('chkSelectAll')
  if (all) {
    var visible = state.visibleIds || []
    var selVisible = 0
    for (var i = 0; i < visible.length; i++) if (state.selected[visible[i]]) selVisible++
    all.checked = visible.length > 0 && selVisible === visible.length
    all.indeterminate = selVisible > 0 && selVisible < visible.length
    all.disabled = visible.length === 0
  }
  // 同步已渲染行的选中态（不重绘列表）
  var rows = document.querySelectorAll('#sourcesList .lx-source-row')
  for (var j = 0; j < rows.length; j++) {
    var id = rows[j].getAttribute('data-id')
    var on = !!state.selected[id]
    rows[j].classList.toggle('selected', on)
    var cb = rows[j].querySelector('input[data-source-id]')
    if (cb && cb.checked !== on) cb.checked = on
  }
}
function toggleSourceSelection(id, value) {
  if (value === undefined) value = !state.selected[id]
  if (value) state.selected[id] = true
  else delete state.selected[id]
  updateSelectionUI()
}
function bindSourceListEvents() {
  var box = $('sourcesList')
  box.addEventListener('change', function (ev) {
    var t = ev.target
    if (!t || !t.getAttribute) return
    var id = t.getAttribute('data-source-id')
    if (!id) return
    toggleSourceSelection(id, t.checked)
  })
  box.addEventListener('click', function (ev) {
    var t = ev.target
    if (!t) return
    if (t.closest && t.closest('a,button,input,label')) return
    var row = t.closest ? t.closest('.lx-source-row') : null
    if (!row) return
    toggleSourceSelection(row.getAttribute('data-id'))
  })
}
bindEl('chkSelectAll', 'onchange', function () {
  var checked = this.checked
  var visible = state.visibleIds || []
  for (var i = 0; i < visible.length; i++) {
    if (checked) state.selected[visible[i]] = true
    else delete state.selected[visible[i]]
  }
  renderSources()
})

/* ---------- 任务进度 / 日志 ---------- */
function refreshAll() {
  return Promise.all([refreshStats(), refreshSources(true), refreshImported(true)]).catch(function () {})
}
function renderLogs(logs) {
  logs = (logs || []).filter(function (l) { return l.seq > lastLogSeq })
  if (!logs.length) return
  var el = $('log')
  if (!el) return
  var atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 30
  var html = logs.map(function (l) {
    var cls = l.level === 'error' ? 'error' : l.level === 'warn' ? 'warn' : (l.msg.indexOf('✔') === 0 || l.msg.indexOf('已灌入') === 0 ? 'ok' : '')
    var t = new Date(l.ts)
    var hh = ('0' + t.getHours()).slice(-2) + ':' + ('0' + t.getMinutes()).slice(-2) + ':' + ('0' + t.getSeconds()).slice(-2)
    return '<div class="' + cls + '">[' + hh + '][' + esc(l.module) + '] ' + esc(l.msg) + '</div>'
  }).join('')
  el.insertAdjacentHTML('beforeend', html)
  while (el.childNodes.length > 800) el.removeChild(el.firstChild)
  if (atBottom && $chk('chkAutoScroll')) el.scrollTop = el.scrollHeight
  lastLogSeq = logs[logs.length - 1].seq
}
function setTaskPill(text, cls) {
  var pill = $('taskStatusPill')
  if (!pill) return
  pill.textContent = text
  pill.className = 'lx-status-pill' + (cls ? ' ' + cls : '')
}
function pollJob() {
  return api('/job?after=' + lastLogSeq).then(function (d) {
    renderLogs(d.logs || [])
    var p = d.progress || {}
    var wrap = $('progWrap')
    var btn = $('btnCrawl')
    if (d.running) {
      state.jobRunning = true
      if (wrap) wrap.classList.add('show')
      setTaskPill(d.cancelRequested ? '取消中' : (d.type === 'crawl' ? '爬取中' : '检测中'), 'running')
      if (d.cancelRequested) {
        if (btn) { btn.disabled = true; btn.textContent = '取消中…' }
      } else if (btn && btn.textContent !== '取消任务') {
        btn.disabled = false
        btn.textContent = '取消任务'
        btn.classList.remove('lx-btn-primary')
        btn.classList.add('lx-btn-danger')
      }
      var label = d.type === 'crawl' ? '爬取中' : '可用性检测中'
      var detail = ''
      var pct = 0
      if (d.type === 'crawl') {
        detail = '仓库 ' + (p.reposDone || 0) + '/' + (p.reposTotal || 0) + ' · 链接 ' + (p.linksFound || 0) + ' · 新增 ' + (p.added || 0)
        pct = p.reposTotal ? ((p.reposDone || 0) / p.reposTotal) * (p.checkTotal || p.deepTotal ? 30 : 90) : 5
      }
      if (p.checkTotal) {
        detail += (detail ? ' · ' : '') + '基础检测 ' + (p.checkDone || 0) + '/' + p.checkTotal
        pct = 30 + ((p.checkDone || 0) / p.checkTotal) * 40
      }
      if (p.deepTotal) {
        detail += (detail ? ' · ' : '') + '可用性检测 ' + (p.deepDone || 0) + '/' + p.deepTotal
        pct = 70 + ((p.deepDone || 0) / p.deepTotal) * 30
      }
      if ($('progLabel')) $('progLabel').textContent = label
      var idleSec = d.tick ? Math.max(0, Math.round((Date.now() - d.tick) / 1000)) : null
      if ($('progDetail')) $('progDetail').textContent = detail + (idleSec != null ? ' · 最近活动 ' + idleSec + 's 前' : '')
      if ($('progBar')) $('progBar').style.width = Math.min(pct, 100) + '%'
      if ($('btnCheck')) $('btnCheck').disabled = true
      var nowTs = Date.now()
      if (nowTs - lastLiveRefresh > 3000) {
        lastLiveRefresh = nowTs
        refreshStats()
        refreshSources(true)
      }
    } else {
      var wasRunning = state.jobRunning
      if (wasRunning) {
        state.jobRunning = false
        lastLiveRefresh = 0
        if (wrap) wrap.classList.remove('show')
        if (btn) {
          btn.disabled = false
          btn.textContent = '开始爬取'
          btn.classList.remove('lx-btn-danger')
          btn.classList.add('lx-btn-primary')
        }
        if ($('btnCheck')) $('btnCheck').disabled = false
        setTaskPill('已完成', 'success')
        refreshAll()
        refreshSchedule(true)
      } else if (!state.jobRunning) {
        var pill = $('taskStatusPill')
        if (pill && pill.textContent !== '已完成') setTaskPill('空闲', '')
      }
    }
  }).catch(function () {})
}
onClick('btnCrawl', function () {
  if (state.jobRunning) {
    var b = $('btnCrawl')
    if (b) { b.disabled = true; b.textContent = '取消中…' }
    return api('/cancel', { method: 'POST' })
  }
  return api('/crawl', { method: 'POST' }).then(function () {
    setTaskPill('爬取中', 'running')
    pollJob()
  })
})
onClick('btnCheck', function () {
  return api('/check', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
    .then(function () { setTaskPill('检测中', 'running'); pollJob() })
})
onClick('btnRefresh', function () { return refreshAll() })
onClick('btnLoadMore', function () { return refreshSources(false) })
onClick('btnToggleLog', function () {
  var p = $('logPanel')
  if (p) p.classList.toggle('open')
})

/* ---------- 导入所选 / 导入进度 ---------- */
function setImportBusy(busy) {
  state.importRunning = busy
  var ids = ['btnImportSelected', 'btnSyncLx', 'btnRevokeAll', 'btnRefreshImported']
  for (var i = 0; i < ids.length; i++) { var el = $(ids[i]); if (el) el.disabled = busy }
  updateSelectionUI()
  var btn = $('btnImportSelected')
  if (btn) btn.disabled = busy || selectedIds().length === 0
  var sync = $('btnSyncLx')
  if (sync) sync.disabled = busy
}
function stopImportWatch() { if (importTimer) { clearInterval(importTimer); importTimer = null } }
function showImportPanel(show) {
  var panel = $('importProgress')
  if (!panel) return
  panel.classList.toggle('show', show)
  if (show && importHideTimer) { clearTimeout(importHideTimer); importHideTimer = null }
  if (!show) {
    importHideTimer = setTimeout(function () { if (!state.importRunning) panel.classList.remove('show') }, 4500)
  }
}
function releaseImportUI() {
  stopImportWatch()
  importPollFails = 0
  setImportBusy(false)
  var cancel = $('btnCancelImport')
  if (cancel) cancel.hidden = true
}
function setImportControlsRunning() {
  var cancel = $('btnCancelImport')
  if (cancel) cancel.hidden = false
}
function watchImport() {
  setImportBusy(true)
  showImportPanel(true)
  setImportControlsRunning()
  if (importTimer) return
  importPollFails = 0
  importTimer = setInterval(function () {
    api('/import-status').then(function (st) {
      importPollFails = 0
      if (st.running) {
        var done = st.done || 0
        var total = st.total || 0
        var msg = st.cancelRequested
          ? '取消中 ' + done + '/' + total + '（处理完当前音源即停止）'
          : '正在导入 ' + done + '/' + total + (st.current ? '：' + st.current : '（正在下载脚本…）')
        if ($('importMsg')) $('importMsg').textContent = msg
        if ($('importBar')) $('importBar').style.width = (total ? Math.min(100, done / total * 100) : 5) + '%'
        var cancel = $('btnCancelImport')
        if (cancel) cancel.disabled = !!st.cancelRequested
        return
      }
      releaseImportUI()
      var rs = st.results || []
      var ok = rs.filter(function (r) { return r.status === 'success' }).length
      var skip = rs.filter(function (r) { return r.status === 'skipped' }).length
      var fail = rs.filter(function (r) { return r.status === 'failed' }).length
      if (st.cancelRequested) {
        var cancelMsg = '已取消导入 · 成功 ' + ok + ' · 跳过 ' + skip + ' · 失败 ' + fail
        if ($('importMsg')) $('importMsg').textContent = cancelMsg
        toast(cancelMsg)
        showImportPanel(false)
        refreshAll()
      } else {
        if ($('importMsg')) $('importMsg').textContent = '导入完成：成功 ' + ok + ' · 跳过 ' + skip + ' · 失败 ' + fail
        if ($('importBar')) $('importBar').style.width = '100%'
        showImportPanel(false)
        refreshAll()
        refreshSchedule(true)
        if (fail > 0) alert('导入完成：成功 ' + ok + ' 个' + (skip ? '，跳过 ' + skip + ' 个' : '') + '，失败 ' + fail + ' 个（详见运行日志）')
        else toast('导入完成：成功 ' + ok + ' 个' + (skip ? '，跳过 ' + skip + ' 个' : ''))
      }
      refreshSchedule(true)
    }).catch(function () {
      importPollFails++
      if (importPollFails >= IMPORT_POLL_MAX_FAIL) {
        releaseImportUI()
        if ($('importMsg')) $('importMsg').textContent = '连续 ' + importPollFails + ' 次无法获取导入进度，已解除锁定；后台可能仍在导入，请稍后刷新查看。'
        showImportPanel(true)
      }
    })
  }, 1000)
}
onClick('btnImportSelected', function () {
  var allSelected = selectedIds()
  var ids = []
  for (var i = 0; i < allSelected.length; i++) {
    var e = findSource(allSelected[i])
    if (e && e.usable && !e.deprecated) ids.push(allSelected[i])
  }
  if (!ids.length) { alert('请先勾选至少 1 个实测可用的音源'); return Promise.resolve() }
  if (!confirm('将所选 ' + ids.length + ' 个实测可用音源导入系统？\n内容重复或系统中已有同名音源会自动跳过，不会覆盖。')) return Promise.resolve()
  setImportBusy(true)
  return api('/import', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: ids }) })
    .then(function () {
      if ($('importMsg')) $('importMsg').textContent = '准备导入…'
      if ($('importBar')) $('importBar').style.width = '5%'
      watchImport()
    }).catch(function (e) { setImportBusy(false); throw e })
})
onClick('btnCancelImport', function () {
  var b = $('btnCancelImport')
  if (b) b.disabled = true
  if ($('importMsg')) $('importMsg').textContent = '正在取消导入…（处理完当前音源即停止）'
  return api('/import-cancel', { method: 'POST' }).catch(function () {
    releaseImportUI()
    if ($('importMsg')) $('importMsg').textContent = '导入已结束，无需取消'
    refreshAll()
  })
})
onClick('btnExportSelected', function () {
  var ids = selectedIds()
  if (!ids.length) { alert('请先勾选要导出的音源'); return Promise.resolve() }
  return api('/export', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: ids }) })
    .then(function (d) {
      var blob = new Blob([JSON.stringify(d, null, 2)], { type: 'application/json' })
      var a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      var stamp = new Date()
      var date = stamp.getFullYear() + ('0' + (stamp.getMonth() + 1)).slice(-2) + ('0' + stamp.getDate()).slice(-2)
      a.download = 'lx-hunter-selected-' + date + '.json'
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      setTimeout(function () { URL.revokeObjectURL(a.href) }, 1000)
      toast('已导出 ' + (d.count != null ? d.count : ids.length) + ' 个音源')
    })
})

/* ---------- 已导入系统：列表 / 编辑 / 删除 ---------- */
function refreshImported(silent) {
  return api('/imported').then(function (d) {
    var rows = d.imported || []
    state.imported = rows
    state.importedMap = {}
    for (var i = 0; i < rows.length; i++) state.importedMap[rows[i].entryId] = rows[i]
    var cnt = $('importedCount')
    if (cnt) cnt.textContent = String(rows.length)
    renderImported()
    if (!silent && state.stats) {
      // 没拉到 stats 时也不影响列表
    }
    if (state.sources && state.sources.length) renderSources()
  }).catch(function (e) {
    var el = $('importedList')
    if (el) el.innerHTML = '<div class="lx-empty"><strong>加载失败</strong>' + esc(e.message || String(e)) + '</div>'
  })
}
function renderImported() {
  var rows = state.imported || []
  var box = $('importedList')
  if (!rows.length) {
    box.innerHTML = '<div class="lx-empty"><strong>还没有导入任何音源</strong>在「音源库」勾选音源后点击「导入所选到系统」，即可在这里管理和删除</div>'
    return
  }
  box.innerHTML = rows.map(function (r) {
    var score = typeof r.score === 'number' ? r.score : 0
    var scoreCls = score >= 80 ? 'high' : (score >= 50 ? 'mid' : 'low')
    var tags = ''
    if (r.gone) tags += '<span class="lx-tag red" title="系统中已找不到该音源，可能被手动删除">已不存在</span>'
    else if (r.enabled === false) tags += '<span class="lx-tag">已停用</span>'
    else tags += '<span class="lx-tag green">启用中</span>'
    if (r.tracked === false) tags += '<span class="lx-tag accent" title="该音源原本就在系统中（手动导入或历史已有），不是通过本插件导入流程添加的">系统已有</span>'
    if (r.version) tags += '<span class="lx-tag">v' + esc(String(r.version).replace(/^v/i, '').split(/[\s\\]/)[0].slice(0, 20)) + '</span>'
    var meta = []
    if (r.importedAt) meta.push('导入于 ' + esc(fmtTime(r.importedAt)))
    if (r.lxId) meta.push('系统 ID ' + esc(r.lxId))
    return '<div class="lx-imported-row' + (r.enabled === false ? ' disabled' : '') + '" data-entry="' + esc(r.entryId) + '">' +
      '<div class="lx-score ' + scoreCls + '" title="综合评分"><span class="lx-score-num">' + (score || '—') + '</span><span class="lx-score-unit">分</span></div>' +
      '<div class="lx-imported-main">' +
        '<div class="lx-source-title"><span class="lx-source-name">' + esc(r.name) + '</span>' + tags + '</div>' +
        '<div class="lx-source-meta">' + meta.map(function (x) { return '<span>' + x + '</span>' }).join('') + '</div>' +
        platformChips(r.platforms, r.declared) +
      '</div>' +
      '<div class="lx-imported-actions">' +
        '<button class="lx-btn lx-btn-ghost lx-btn-small" type="button" data-edit="' + esc(r.entryId) + '">编辑</button>' +
        '<button class="lx-btn lx-btn-danger-ghost lx-btn-small" type="button" data-delete="' + esc(r.entryId) + '">删除</button>' +
      '</div>' +
    '</div>'
  }).join('')
}
function findImported(entryId) {
  for (var i = 0; i < state.imported.length; i++) if (String(state.imported[i].entryId) === String(entryId)) return state.imported[i]
  return null
}
function openEditModal(entryId) {
  var r = findImported(entryId)
  if (!r) { toast('未找到该导入记录'); return }
  state.editEntryId = entryId
  $('editEntryId').value = entryId
  $('editName').value = r.name || ''
  $('editEnabled').checked = r.enabled !== false
  $('editMeta').textContent = '系统 ID：' + (r.lxId || '未知') +
    (r.importedAt ? ' · 导入时间：' + fmtTime(r.importedAt) : '') +
    (r.gone ? ' · 注意：系统中已找不到该音源' : '') +
    (r.tracked === false ? '\n说明：该音源原本就在系统中（非本插件导入），可直接修改名称、启停或删除' : '') +
    (r.url ? '\n来源：' + r.url : '')
  $('editModal').hidden = false
  setTimeout(function () { try { $('editName').focus(); $('editName').select() } catch (e) {} }, 30)
}
function closeEditModal() {
  $('editModal').hidden = true
  state.editEntryId = ''
}
bindEl('importedList', 'onclick', function (ev) {
  var t = ev.target
  if (!t || !t.closest) return
  var editBtn = t.closest('button[data-edit]')
  if (editBtn) { openEditModal(editBtn.getAttribute('data-edit')); return }
  var delBtn = t.closest('button[data-delete]')
  if (delBtn) {
    var entryId = delBtn.getAttribute('data-delete')
    var r = findImported(entryId)
    if (!r) return
    if (!confirm('从系统中删除「' + r.name + '」？\n删除后播放与搜索将不再使用该音源。')) return
    runRevoke({ ids: [entryId] })
  }
})
onClick('btnSyncLx', function () {
  setImportBusy(true)
  return api('/reconcile', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
    .then(function (d) {
      setImportBusy(false)
      toast('状态已刷新：系统内匹配 ' + d.matched + ' 个' + (d.missing ? '，' + d.missing + ' 个已不存在' : ''))
      refreshStats()
      return refreshImported()
    }).catch(function (e) { setImportBusy(false); throw e })
})
onClick('btnRefreshImported', function () { return refreshImported() })
onClick('btnRevokeAll', function () {
  if (!state.imported.length) { alert('当前没有已导入的音源'); return Promise.resolve() }
  if (!confirm('从系统中删除当前列表中的全部 ' + state.imported.length + ' 个音源？')) return Promise.resolve()
  var ids = state.imported.map(function (r) { return r.entryId })
  return runRevoke({ ids: ids })
})
function runRevoke(body) {
  setImportBusy(true)
  return api('/revoke', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    .then(function (d) {
      setImportBusy(false)
      var fail = (d.total || 0) - (d.success || 0)
      if (fail > 0) alert('删除完成：成功 ' + d.success + ' 个，失败/跳过 ' + fail + ' 个（见运行日志）')
      else toast('已删除 ' + d.success + ' 个音源')
      refreshAll()
      refreshSchedule(true)
    }).catch(function (e) { setImportBusy(false); throw e })
}
onClick('btnEditClose', function () { closeEditModal(); return Promise.resolve() })
onClick('btnEditCancel', function () { closeEditModal(); return Promise.resolve() })
bindEl('editBackdrop', 'onclick', closeEditModal)
document.addEventListener('keydown', function (ev) {
  if (ev.key === 'Escape' && !$('editModal').hidden) closeEditModal()
})
onClick('btnEditSave', function () {
  var entryId = state.editEntryId
  if (!entryId) return Promise.resolve()
  var name = $('editName').value.trim()
  if (!name) { alert('音源名称不能为空'); return Promise.resolve() }
  var enabled = $('editEnabled').checked
  var btn = $('btnEditSave')
  if (btn) btn.disabled = true
  return api('/imported/update', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ entryId: entryId, name: name, enabled: enabled })
  }).then(function (d) {
    if (btn) btn.disabled = false
    closeEditModal()
    if (d.imported) {
      state.imported = d.imported
      state.importedMap = {}
      for (var i = 0; i < state.imported.length; i++) state.importedMap[state.imported[i].entryId] = state.imported[i]
      renderImported()
    } else refreshImported()
    refreshStats()
    refreshSources()
    toast('已保存修改')
  }).catch(function (e) { if (btn) btn.disabled = false; throw e })
})

/* ---------- 定时任务 ---------- */
var SCHEDULE_MODES = ['daily', 'weekly', 'monthly', 'interval']
function updateScheduleModeUI() {
  var mode = $val('schedMode', 'daily')
  if ($('rowSchedTime')) $('rowSchedTime').hidden = mode === 'interval'
  if ($('rowSchedInterval')) $('rowSchedInterval').hidden = mode !== 'interval'
  if ($('rowSchedWeekday')) $('rowSchedWeekday').hidden = mode !== 'weekly'
  if ($('rowSchedDay')) $('rowSchedDay').hidden = mode !== 'monthly'
}
function updateAutoImportUI() {
  var on = $chk('schedAutoImport')
  var overwrite = $chk('schedOverwrite')
  var box = $('autoImportOptions')
  if (!box) return
  box.style.opacity = on ? '1' : '.5'
  var inputs = box.querySelectorAll('input')
  for (var i = 0; i < inputs.length; i++) inputs[i].disabled = !on
  var row = $('schedOverwriteRow')
  if (row) row.classList.toggle('on', on && overwrite)
  var note = $('autoImportNote')
  if (note) {
    note.textContent = overwrite
      ? '覆盖模式：自动导入前会清空系统内全部原有音源，然后重新导入本次评分最高的音源。请确认已开启自动导入；若没有达到最低评分的可用音源，则保留原音源不执行清空。'
      : '补充模式：保留系统已有音源，仅把尚未导入的高分音源补充进系统；内容重复或同名音源会自动跳过。'
  }
}
function fillScheduleForm(sc) {
  sc = sc || {}
  if ($('schedEnabled')) $('schedEnabled').checked = !!sc.enabled
  if ($('schedMode')) $('schedMode').value = SCHEDULE_MODES.indexOf(sc.mode) >= 0 ? sc.mode : 'daily'
  if ($('schedTime')) $('schedTime').value = sc.time || '03:00'
  if ($('schedWeekday')) $('schedWeekday').value = String(sc.weekday || 1)
  if ($('schedDay')) $('schedDay').value = sc.dayOfMonth || 1
  if ($('schedInterval')) $('schedInterval').value = sc.intervalHours || 24
  if ($('schedAutoImport')) $('schedAutoImport').checked = !!sc.autoImport
  if ($('schedOverwrite')) $('schedOverwrite').checked = !!sc.overwrite
  if ($('schedTopN')) $('schedTopN').value = sc.autoImportTopN || 3
  if ($('schedMinScore')) $('schedMinScore').value = sc.minScore != null ? sc.minScore : 60
  updateScheduleModeUI()
  updateAutoImportUI()
}
function renderScheduleStatus(s) {
  var sc = s.schedule || {}
  var nextEl = $('schedNext')
  if (nextEl) nextEl.textContent = sc.enabled && s.nextRunAt ? fmtNext(s.nextRunAt) : '未开启'
  if ($('schedLast')) $('schedLast').textContent = s.lastRunAt ? fmtShort(s.lastRunAt) : '尚未执行'
  var el = $('schedLastResult')
  if (!el) return
  var lr = s.lastResult
  el.className = 'lx-sched-result'
  if (!lr) {
    el.textContent = s.running || s.jobRunning ? '定时任务正在执行…' : '尚未执行过定时任务'
    if (s.running || s.jobRunning) el.classList.add('warn')
    return
  }
  var when = lr.finishedAt || lr.startedAt
  var msg = lr.message || ''
  if (lr.autoImport && lr.autoImport.names && lr.autoImport.names.length) {
    msg += '（' + lr.autoImport.names.slice(0, 5).join('、') + (lr.autoImport.names.length > 5 ? '…' : '') + '）'
  }
  if (lr.status === 'running' || s.running || s.jobRunning) {
    el.classList.add('warn')
    el.textContent = (when ? fmtShort(when) + ' · ' : '') + (lr.message || '正在执行…')
    if (s.importRunning) el.textContent = (when ? fmtShort(when) + ' · ' : '') + '自动导入进行中…'
  } else if (lr.status === 'success') {
    el.classList.add('ok')
    el.textContent = (when ? fmtShort(when) + ' · ' : '') + msg
  } else if (lr.status === 'cancelled' || lr.status === 'partial') {
    el.classList.add('warn')
    el.textContent = (when ? fmtShort(when) + ' · ' : '') + (msg || (lr.status === 'cancelled' ? '任务已取消' : '部分完成'))
  } else {
    el.classList.add('err')
    el.textContent = (when ? fmtShort(when) + ' · ' : '') + (msg || '任务失败')
  }
}
var prevSchedBusy = false
function refreshSchedule(silent) {
  return api('/schedule').then(function (s) {
    state.sched = s
    if (!silent || !state.scheduleDirty) fillScheduleForm(s.schedule)
    renderScheduleStatus(s)
    var busy = !!(s.running || s.jobRunning || s.importRunning)
    var runBtn = $('btnRunScheduleNow')
    if (runBtn) runBtn.disabled = busy
    if (prevSchedBusy && !busy) {
      refreshAll()
    }
    prevSchedBusy = busy
  }).catch(function () {
    if (!silent) {
      var el = $('schedLastResult')
      if (el) { el.className = 'lx-sched-result err'; el.textContent = '定时任务状态加载失败' }
    }
  })
}
function markScheduleDirty() { state.scheduleDirty = true }
bindEl('schedMode', 'onchange', function () { updateScheduleModeUI(); markScheduleDirty() })
bindEl('schedAutoImport', 'onchange', function () { updateAutoImportUI(); markScheduleDirty() })
bindEl('schedOverwrite', 'onchange', function () { updateAutoImportUI(); markScheduleDirty() })
;['schedEnabled', 'schedTime', 'schedWeekday', 'schedDay', 'schedInterval', 'schedTopN', 'schedMinScore'].forEach(function (id) {
  bindEl(id, 'onchange', markScheduleDirty)
  bindEl(id, 'oninput', markScheduleDirty)
})
function clampNum(v, min, max, dft) {
  var n = Math.round(Number(v))
  if (!isFinite(n)) n = dft
  if (n < min) n = min
  if (n > max) n = max
  return n
}
onClick('btnSaveSchedule', function () {
  var mode = $val('schedMode', 'daily')
  if (SCHEDULE_MODES.indexOf(mode) < 0) mode = 'daily'
  var time = $val('schedTime', '03:00')
  if (mode !== 'interval' && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) { alert('请选择有效的执行时间'); return Promise.resolve() }
  var body = {
    enabled: $chk('schedEnabled'),
    mode: mode,
    time: /^([01]\d|2[0-3]):[0-5]\d$/.test(time) ? time : '03:00',
    weekday: clampNum($val('schedWeekday', '1'), 1, 7, 1),
    dayOfMonth: clampNum($val('schedDay', '1'), 1, 31, 1),
    intervalHours: clampNum($val('schedInterval', '24'), 1, 168, 24),
    autoImport: $chk('schedAutoImport'),
    autoImportTopN: clampNum($val('schedTopN', '3'), 1, 20, 3),
    minScore: clampNum($val('schedMinScore', '60'), 0, 100, 60),
    overwrite: $chk('schedOverwrite')
  }
  var btn = $('btnSaveSchedule')
  if (btn) btn.disabled = true
  return api('/schedule', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    .then(function (d) {
      if (btn) btn.disabled = false
      state.scheduleDirty = false
      state.sched = d
      fillScheduleForm(d.schedule)
      renderScheduleStatus(d)
      toast('定时设置已保存')
    }).catch(function (e) { if (btn) btn.disabled = false; throw e })
})
onClick('btnRunScheduleNow', function () {
  return api('/schedule/run', { method: 'POST' }).then(function () {
    toast('已开始执行爬取与检测')
    setTaskPill('爬取中', 'running')
    pollJob()
    refreshSchedule(true)
  })
})

/* ---------- 设置页 ---------- */
var BUILTIN = []
var MIRROR_PRESETS = []
var CUSTOM_OPT = '__custom__'
var NONE_OPT = '__none__'
var builtinFolded = true
var lastCustom = []
function currentMirror() {
  var sel = $('cfgMirrorSel')
  if (!sel) return ''
  var v = sel.value
  if (v === NONE_OPT) return ''
  if (v === CUSTOM_OPT) return $val('cfgMirror', '').trim()
  return v
}
function refreshMirrorSelect(saved) {
  var sel = $('cfgMirrorSel')
  if (!sel) return
  var opts = ['<option value="' + NONE_OPT + '">不使用镜像</option>']
  for (var i = 0; i < MIRROR_PRESETS.length; i++) opts.push('<option value="' + esc(MIRROR_PRESETS[i]) + '">' + esc(MIRROR_PRESETS[i]) + '</option>')
  opts.push('<option value="' + CUSTOM_OPT + '">自定义…</option>')
  sel.innerHTML = opts.join('')
  var hit = MIRROR_PRESETS.indexOf(saved)
  if (saved && hit === -1) {
    sel.value = CUSTOM_OPT
    $('rowMirrorCustom').hidden = false
    $('cfgMirror').value = saved
  } else if (saved) {
    sel.value = saved
    $('rowMirrorCustom').hidden = true
  } else {
    sel.value = NONE_OPT
    $('rowMirrorCustom').hidden = true
  }
}
function renderRepos(custom) {
  lastCustom = custom || []
  if ($('builtinRepos')) {
    $('builtinRepos').innerHTML = BUILTIN.map(function (r) {
      return '<li><span class="lock">内置</span><span class="grow">' + esc(r) + '</span></li>'
    }).join('')
  }
  if ($('builtinCnt')) $('builtinCnt').textContent = BUILTIN.length ? '（' + BUILTIN.length + ' 个，点击' + (builtinFolded ? '展开' : '收起') + '）' : ''
  var fold = $('btnFoldBuiltin')
  if (fold) {
    fold.classList.toggle('open', !builtinFolded)
    fold.onclick = function () {
      builtinFolded = !builtinFolded
      fold.classList.toggle('open', !builtinFolded)
      $('builtinRepos').classList.toggle('collapsed', builtinFolded)
      $('builtinCnt').textContent = BUILTIN.length ? '（' + BUILTIN.length + ' 个，点击' + (builtinFolded ? '展开' : '收起') + '）' : ''
    }
  }
  if ($('builtinRepos')) $('builtinRepos').classList.toggle('collapsed', builtinFolded)
  if ($('customRepos')) {
    $('customRepos').innerHTML = custom.length
      ? custom.map(function (r) {
        return '<li><span class="lock">自定义</span><span class="grow">' + esc(r) + '</span>' +
          '<button class="lx-btn lx-btn-danger-ghost lx-btn-small" data-repo="' + esc(r) + '" type="button">删除</button></li>'
      }).join('')
      : '<li class="grow-empty">暂无自定义仓库，用下方输入框添加</li>'
  }
  var btns = document.querySelectorAll('#customRepos button[data-repo]')
  for (var i = 0; i < btns.length; i++) {
    btns[i].onclick = guard(function () {
      var repo = this.getAttribute('data-repo')
      if (!confirm('删除自定义仓库 ' + repo + '？（已收录的链接不受影响）')) return
      return api('/repos/remove', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ repo: repo }) })
        .then(function () { invalidateExportCfg(); refreshSettings() })
    })
  }
}
function refreshSettings() {
  return api('/lx-settings').then(function (ls) {
    if ($('cfgPlayQuality')) $('cfgPlayQuality').value = ls.playQuality || '320k'
    if ($('cfgDownloadQuality')) $('cfgDownloadQuality').value = ls.downloadQuality || '320k'
    if ($('cfgAutoSwitch')) $('cfgAutoSwitch').checked = ls.autoSwitch !== false
    if ($('cfgSwitchTimeout')) $('cfgSwitchTimeout').value = String(ls.switchTimeoutSec || 6)
  }).catch(function () {}).then(function () { return api('/config') }).then(function (c) {
    state.cfg = c
    BUILTIN = c.builtinRepos || []
    MIRROR_PRESETS = c.mirrorPresets || []
    if ($('cfgProxy')) $('cfgProxy').value = c.proxy || ''
    refreshMirrorSelect(c.ghMirror || '')
    if ($('rowMirrorTest')) $('rowMirrorTest').hidden = true
    if ($('cfgForceProxy')) $('cfgForceProxy').checked = !!c.forceProxy
    if ($('cfgUseJsdelivr')) $('cfgUseJsdelivr').checked = !!c.useJsdelivr
    if ($('cfgDeep')) $('cfgDeep').checked = !!c.deepCheck
    if ($('cfgMaxDeep')) $('cfgMaxDeep').value = c.maxDeepCheck || 60
    if ($('cfgDebug')) $('cfgDebug').checked = !!c.debugMode
    if ($('cfgFastMode')) $('cfgFastMode').checked = !!c.fastMode
    if ($('ghTokenState')) $('ghTokenState').textContent = c.ghTokenSet ? '已配置 ✓' : '未配置（未认证限额 60 次/小时）'
    renderRepos(c.customRepos || [])
  }).catch(function () {})
}
onClick('btnSaveCfg', function () {
  var settingsBody = {
    playQuality: $val('cfgPlayQuality', '320k'),
    downloadQuality: $val('cfgDownloadQuality', '320k'),
    autoSwitch: $chk('cfgAutoSwitch'),
    switchTimeoutSec: Math.max(1, Math.min(30, parseInt($val('cfgSwitchTimeout', '6'), 10) || 6))
  }
  var body = {
    proxy: $val('cfgProxy', ''),
    ghMirror: currentMirror(),
    forceProxy: $chk('cfgForceProxy'),
    useJsdelivr: $chk('cfgUseJsdelivr'),
    deepCheck: $chk('cfgDeep'),
    maxDeepCheck: parseInt($val('cfgMaxDeep', '60'), 10) || 60,
    debugMode: $chk('cfgDebug'),
    fastMode: $chk('cfgFastMode')
  }
  var tk = $val('cfgGhToken', '').trim()
  if (tk) body.ghToken = tk
  return api('/lx-settings', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(settingsBody)
  }).then(function () {
    return api('/config', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    })
  }).then(function () {
    if ($('cfgGhToken')) $('cfgGhToken').value = ''
    invalidateExportCfg()
    return refreshSettings()
  }).then(function () { toast('设置已保存') })
})
bindEl('cfgMirrorSel', 'onchange', function () {
  if ($('rowMirrorCustom')) $('rowMirrorCustom').hidden = this.value !== CUSTOM_OPT
  if ($('rowMirrorTest')) $('rowMirrorTest').hidden = true
})
onClick('btnTestMirror', function () {
  var mirror = currentMirror()
  if (!mirror) { alert('请先选择或填写一个镜像（当前为"不使用镜像"）'); return Promise.resolve() }
  var btn = $('btnTestMirror')
  var old = btn.textContent
  btn.disabled = true
  btn.textContent = '测试中…'
  if ($('rowMirrorTest')) $('rowMirrorTest').hidden = false
  var res = $('mirrorTestResult')
  res.className = 'lx-field-hint'
  res.textContent = '测试中…'
  return api('/test-mirror', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mirror: mirror }) })
    .then(function (r) {
      var best = null
      for (var i = 0; i < r.results.length; i++) {
        var x = r.results[i]
        if (x.ok && (!best || x.latencyMs < best.latencyMs)) best = x
      }
      if (best) {
        res.className = 'lx-field-hint ok'
        res.textContent = '可用 · ' + best.latencyMs + 'ms · ' + Math.max(1, Math.round(best.bytes / 1024)) + 'KB'
      } else {
        var why = (r.results[0] && r.results[0].error) || '连接失败'
        res.className = 'lx-field-hint fail'
        res.textContent = '不可用（' + why + '）'
      }
    })
    .catch(function (e) {
      res.className = 'lx-field-hint fail'
      res.textContent = '测试失败：' + (e.message || String(e))
    })
    .then(function () { btn.disabled = false; btn.textContent = old })
})
onClick('btnAddRepo', function () {
  var raw = $val('inpRepo', '').trim()
  if (!raw) { alert('请输入仓库，如 owner/repo'); return Promise.resolve() }
  var repo = raw.replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/i, '').replace(/\/+$/, '')
  if (!/^[A-Za-z0-9_-]+\/[A-Za-z0-9._-]+$/.test(repo)) { alert('仓库格式无效，应为 owner/repo（如 guoyue2010/lxmusic-）'); return Promise.resolve() }
  for (var i = 0; i < BUILTIN.length; i++) {
    if (BUILTIN[i].toLowerCase() === repo.toLowerCase()) { alert('「' + repo + '」已在内置仓库中，无需添加'); return Promise.resolve() }
  }
  for (var j = 0; j < lastCustom.length; j++) {
    if (lastCustom[j].toLowerCase() === repo.toLowerCase()) { alert('「' + repo + '」已添加过，无需重复添加'); return Promise.resolve() }
  }
  return api('/repos/add', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ repo: repo }) })
    .then(function () { if ($('inpRepo')) $('inpRepo').value = ''; invalidateExportCfg(); refreshSettings(); toast('仓库已添加') })
    .catch(function (e) {
      var msg = e.message || String(e)
      if (/内置/.test(msg)) alert('「' + repo + '」已在内置仓库中，无需添加')
      else if (/已存在|已添加/.test(msg)) alert('「' + repo + '」已添加过，无需重复添加')
      else throw e
    })
})
bindEl('inpRepo', 'onkeydown', function (e) { if (e.key === 'Enter') $('btnAddRepo').onclick() })

/* ---------- 导出配置（脱敏） ---------- */
function pluginVersion() {
  try {
    var s = document.querySelector('script[src*="app.js?v="]')
    if (s) {
      var m = String(s.getAttribute('src')).match(/[?&]v=([0-9.]+)/)
      if (m) return m[1]
    }
  } catch (e) {}
  try {
    var f = document.querySelector('.foot-line')
    if (f) {
      var m2 = String(f.textContent).match(/v([0-9.]+)/)
      if (m2) return m2[1]
    }
  } catch (e) {}
  return ''
}
function timeZoneName() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || '' } catch (e) { return '' }
}
function legacyCopy(txt) {
  try {
    try { window.focus() } catch (e0) {}
    var ta = document.createElement('textarea')
    ta.value = txt
    ta.setAttribute('readonly', '')
    ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0'
    document.body.appendChild(ta)
    ta.focus()
    ta.select()
    if (ta.setSelectionRange) ta.setSelectionRange(0, txt.length)
    var ok = document.execCommand ? document.execCommand('copy') : false
    document.body.removeChild(ta)
    return !!ok
  } catch (e) { return false }
}
function copyNow(txt) {
  if (legacyCopy(txt)) return Promise.resolve(true)
  if (navigator.clipboard && navigator.clipboard.writeText) {
    return navigator.clipboard.writeText(txt).then(function () { return true }, function () { return false })
  }
  return Promise.resolve(false)
}
var exportCfgCache = { text: '', at: 0, inflight: null }
var EXPORT_CFG_TTL = 60000
function exportCfgQuery() {
  return '?ver=' + encodeURIComponent(pluginVersion()) +
    '&ua=' + encodeURIComponent(navigator.userAgent || '') +
    '&screen=' + encodeURIComponent((typeof screen !== 'undefined' && screen.width) ? (screen.width + 'x' + screen.height) : '') +
    '&lang=' + encodeURIComponent(navigator.language || '') +
    '&tz=' + encodeURIComponent(timeZoneName()) +
    '&touch=' + ((('ontouchstart' in window) || (navigator.maxTouchPoints > 0)) ? '1' : '0')
}
function cacheFresh() { return !!exportCfgCache.text && (Date.now() - exportCfgCache.at < EXPORT_CFG_TTL) }
function invalidateExportCfg() { exportCfgCache.at = 0 }
function fetchExportCfg() {
  if (exportCfgCache.inflight) return exportCfgCache.inflight
  var p = api('/export-config' + exportCfgQuery()).then(function (r) {
    exportCfgCache.text = r.text || ''
    exportCfgCache.at = (exportCfgCache.text.indexOf('探测中') === -1) ? Date.now() : 0
    exportCfgCache.inflight = null
    return exportCfgCache.text
  })
  exportCfgCache.inflight = p
  p.then(null, function () { exportCfgCache.inflight = null })
  return p
}
function prefetchExportCfg() {
  if (cacheFresh() || exportCfgCache.inflight) return
  fetchExportCfg().then(null, function () {})
}
onClick('btnExportCfg', function () {
  var btn = $('btnExportCfg')
  var row = $('rowExportCfg')
  var ta = $('exportCfgText')
  if (!btn || !ta) return Promise.resolve()
  var old = btn.textContent
  function restore() { btn.disabled = false; btn.textContent = old }
  function done() {
    if (row) row.hidden = true
    btn.disabled = false
    btn.textContent = '已复制 ✓'
    setTimeout(restore, 1800)
  }
  function manual(txt) {
    ta.value = txt
    if (row) row.hidden = false
    ta.focus()
    ta.select()
    if (ta.setSelectionRange) ta.setSelectionRange(0, txt.length)
    btn.disabled = false
    btn.textContent = '请按 Ctrl+C'
    setTimeout(restore, 3000)
  }
  btn.disabled = true
  btn.textContent = '复制中…'
  if (cacheFresh()) {
    var cached = exportCfgCache.text
    invalidateExportCfg()
    prefetchExportCfg()
    return copyNow(cached).then(function (ok) { if (ok) done(); else manual(cached) })
  }
  return fetchExportCfg().then(function (txt) {
    return copyNow(txt).then(function (ok) { if (ok) done(); else manual(txt) })
  }).catch(function (e) {
    restore()
    alert('导出失败：' + (e && e.message ? e.message : e))
  })
})

/* ---------- 发现页（搜歌曲 / 搜歌单） ---------- */
var API_BASE = '/api/v1/jsplugin/lxmusic/api'
function apiCore(path, opts) {
  var w = withAuth(path, opts)
  return fetch(API_BASE + w.path, w.opts).then(function (r) {
    return r.text().then(function (t) {
      var d = {}
      try { d = JSON.parse(t) } catch (e) { d = { error: t } }
      if (!r.ok) throw new Error(d.error || d.msg || ('HTTP ' + r.status))
      return d
    })
  })
}
var DISC_PLATS = [
  { id: 'all', name: '全部' }, { id: 'kw', name: '酷我' }, { id: 'wy', name: '网易云' },
  { id: 'tx', name: 'QQ' }, { id: 'kg', name: '酷狗' }, { id: 'mg', name: '咪咕' }
]
var disc = {
  mode: 'song', platform: 'all', results: [], selected: {}, page: 1, kw: '', hasMore: false, sort: 'default', raw: [],
  detail: null, detailTracks: [], detailSelected: {}, pendingImport: [], defaultNewName: ''
}
function discPlatName(id) {
  for (var i = 0; i < DISC_PLATS.length; i++) if (DISC_PLATS[i].id === id) return DISC_PLATS[i].name
  return id || ''
}
function discStatus(msg, isError) {
  var el = $('discStatus')
  if (!el) return
  el.textContent = msg || ''
  el.className = 'lx-disc-status' + (msg ? ' show' : '') + (isError ? ' error' : '')
}
function discRenderChips() {
  var plats = DISC_PLATS
  $('discChips').innerHTML = plats.map(function (p) {
    return '<button type="button" class="lx-disc-chip' + (disc.platform === p.id ? ' active' : '') + '" data-plat="' + p.id + '">' + p.name + '</button>'
  }).join('')
  var chips = $('discChips').querySelectorAll('.lx-disc-chip')
  for (var i = 0; i < chips.length; i++) {
    chips[i].onclick = function () { disc.platform = this.getAttribute('data-plat'); discRenderChips() }
  }
}
function discSetMode(mode) {
  disc.mode = mode
  ;['Song', 'Artist', 'List'].forEach(function (k) {
    var el = $('discMode' + k), on = mode === k.toLowerCase()
    if (el) { el.classList.toggle('active', on); el.setAttribute('aria-selected', on ? 'true' : 'false') }
  })
  $('discHint').textContent = mode === 'song'
    ? '搜歌曲可直接播放或加入歌单；勾选多首可批量加入。'
    : mode === 'artist'
      ? '输入歌手名，列出该歌手的歌曲，可播放或批量加入歌单。'
      : '搜歌单点开可看曲目，整单或勾选导入到你的歌单。'
  disc.sort = 'default'
  discRenderChips()
  discRenderSort()
}
function discCover(item, idx) {
  var url = item.img || item.cover_url || item.cover || ''
  var tag = idx != null ? ' data-cover-idx="' + idx + '"' : ''
  if (!url) return '<span class="lx-disc-cover"' + tag + '></span>'
  return '<img class="lx-disc-cover"' + tag + ' src="' + esc(url) + '" alt="" referrerpolicy="no-referrer" onerror="this.style.visibility=\'hidden\'">'
}
function discFillCovers(platform) {
  // 弹窗清单渲染后，无封面曲目串行分批补封面（每批 24），关闭弹窗即停
  var tracks = disc.detailTracks || []
  var missing = []
  tracks.forEach(function (t, i) { if (!t.img) missing.push(i) })
  var pos = 0
  var next = function () {
    if (pos >= missing.length || $('discDetail').hidden || disc.detailTracks !== tracks) return
    var batch = missing.slice(pos, pos + 24); pos += 24
    apiCore('/covers', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ platform: platform, items: batch.map(function (i) { var t = tracks[i]; return { name: t.name || t.title || '', singer: t.singer || t.artist || '', songmid: t.songmid || '', albumId: t.albumId || '', hash: t.hash || '' } }) })
    }).then(function (d) {
      var imgs = (d.data && d.data.imgs) || []
      batch.forEach(function (idx, k) {
        if (!imgs[k]) return
        tracks[idx].img = imgs[k]
        var el = $('discDetailList').querySelector('[data-cover-idx="' + idx + '"]')
        if (el) {
          var img = document.createElement('img')
          img.className = 'lx-disc-cover'; img.alt = ''; img.referrerPolicy = 'no-referrer'; img.src = imgs[k]
          img.setAttribute('data-cover-idx', idx)
          el.replaceWith(img)
        }
      })
      next()
    }).catch(function () { next() })
  }
  next()
}
function discDuration(item) {
  if (item.interval) return item.interval
  var s = Math.round(Number(item.duration) || 0)
  if (!s) return ''
  return Math.floor(s / 60) + ':' + ('0' + (s % 60)).slice(-2)
}
var DISC_SORTS = {
  song: [['default', '默认（相关度）'], ['name', '按名称'], ['singer', '按歌手'], ['duration', '按时长']],
  artist: [['default', '默认（相关度）'], ['name', '按名称'], ['duration', '按时长']],
  list: [['default', '默认（相关度）'], ['hot', '按热度（播放量）'], ['total', '按曲目数'], ['name', '按名称']]
}
function discRenderSort() {
  var sel = $('discSort')
  if (!sel) return
  sel.innerHTML = DISC_SORTS[disc.mode].map(function (o) {
    return '<option value="' + o[0] + '"' + (disc.sort === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'
  }).join('')
}
function discPlayCount(v) {
  var n = parseFloat(String(v || '').replace(/[^0-9.]/g, '')) || 0
  if (/亿/.test(v)) return n * 1e8
  if (/万/.test(v)) return n * 1e4
  return n
}
function discApplySort() {
  var list = disc.raw.slice()
  var byName = function (x, y) { return String(x.name || x.title || '').localeCompare(String(y.name || y.title || ''), 'zh') }
  if (disc.sort === 'name') list.sort(byName)
  else if (disc.sort === 'singer') list.sort(function (x, y) { return String(x.singer || '').localeCompare(String(y.singer || ''), 'zh') || byName(x, y) })
  else if (disc.sort === 'duration') list.sort(function (x, y) { return (Number(x.duration) || 0) - (Number(y.duration) || 0) })
  else if (disc.sort === 'hot') list.sort(function (x, y) { return discPlayCount(y.play_count) - discPlayCount(x.play_count) })
  else if (disc.sort === 'total') list.sort(function (x, y) { return (Number(y.total) || 0) - (Number(x.total) || 0) })
  disc.results = list
  disc.selected = {}
  disc._sorting = true
  if (disc.mode === 'list') discRenderLists(); else discRenderSongs()
  disc._sorting = false
}
function discRenderPager() {
  var info = $('discPageInfo')
  if (info) info.textContent = '第 ' + disc.page + ' 页'
  var prev = $('discBtnPrev'), next = $('discBtnNext')
  if (prev) prev.disabled = disc.page <= 1
  if (next) next.disabled = !disc.hasMore
}
function discRenderSongs() {
  if (!disc._sorting) disc.raw = disc.results.slice()
  var html = disc.results.map(function (item, idx) {
    var meta = [item.singer || item.artist || '', item.albumName || item.album || '', discDuration(item)].filter(Boolean).join(' · ')
    return '<div class="lx-disc-row">' +
      '<label class="lx-check-wrap"><input type="checkbox" data-disc-check="' + idx + '"' + (disc.selected[idx] ? ' checked' : '') + ' aria-label="选择"></label>' +
      discCover(item) +
      '<div class="lx-disc-main"><div class="lx-disc-title">' + esc(item.name || item.title || '') + '</div>' +
      '<div class="lx-disc-meta">' + esc(meta) + '</div></div>' +
      '<span class="lx-tag">' + esc(discPlatName(item.source)) + '</span>' +
      '<button type="button" class="lx-btn lx-btn-tonal lx-btn-small" data-disc-play="' + idx + '">播放</button>' +
      '<button type="button" class="lx-btn lx-btn-ghost lx-btn-small" data-disc-add="' + idx + '">加入</button>' +
      '</div>'
  }).join('')
  $('discResults').innerHTML = html || '<div class="lx-empty"><strong>没有找到歌曲</strong>换个关键词或平台试试</div>'
  $('discBar').classList.toggle('show', disc.results.length > 0)
  $('discBtnBatch').hidden = false
  $('discBtnSelectAll').hidden = false
  $('discBtnBatch').textContent = '批量加入歌单'
  discRenderPager()
  discBindSongRows($('discResults'), disc.results, disc.selected, 'disc')
}
function discFmtPlayCount(v) {
  var n = discPlayCount(v)
  if (!n) return ''
  if (n >= 1e8) return (n / 1e8).toFixed(1).replace(/\.0$/, '') + '亿次'
  if (n >= 1e4) return (n / 1e4).toFixed(1).replace(/\.0$/, '') + '万次'
  return Math.round(n) + '次'
}
function discRenderLists() {
  if (!disc._sorting) disc.raw = disc.results.slice()
  var html = disc.results.map(function (item, idx) {
    var meta = [item.total ? item.total + ' 首' : '', item.play_count ? '播放 ' + discFmtPlayCount(item.play_count) : '', item.author || ''].filter(Boolean).join(' · ')
    return '<div class="lx-disc-row"><label class="lx-check-wrap"><input type="checkbox" data-disc-check="' + idx + '"' + (disc.selected[idx] ? ' checked' : '') + ' aria-label="选择歌单"></label>' + discCover(item) +
      '<div class="lx-disc-main"><div class="lx-disc-title">' + esc(item.name || '') + '</div>' +
      '<div class="lx-disc-meta">' + esc(meta) + '</div></div>' +
      '<span class="lx-tag">' + esc(discPlatName(item.source || disc.platform)) + '</span>' +
      '<button type="button" class="lx-btn lx-btn-tonal lx-btn-small" data-disc-open="' + idx + '">查看</button></div>'
  }).join('')
  $('discResults').innerHTML = html || '<div class="lx-empty"><strong>没有找到歌单</strong>换个关键词或平台试试</div>'
  $('discBar').classList.toggle('show', disc.results.length > 0)
  $('discBtnBatch').hidden = false
  $('discBtnSelectAll').hidden = false
  $('discBtnBatch').textContent = '批量导入歌单'
  discRenderPager()
  var checks = $('discResults').querySelectorAll('[data-disc-check]')
  for (var c = 0; c < checks.length; c++) {
    checks[c].onchange = function () {
      var idx = this.getAttribute('data-disc-check')
      if (this.checked) disc.selected[idx] = true; else delete disc.selected[idx]
    }
  }
  var btns = $('discResults').querySelectorAll('[data-disc-open]')
  for (var i = 0; i < btns.length; i++) {
    btns[i].onclick = guard(function () { return discOpenDetail(disc.results[Number(this.getAttribute('data-disc-open'))]) })
  }
}
function discBindSongRows(container, items, selected, prefix) {
  var checks = container.querySelectorAll('[data-' + prefix + '-check]')
  for (var i = 0; i < checks.length; i++) {
    checks[i].onchange = function () {
      var idx = this.getAttribute('data-' + prefix + '-check')
      if (this.checked) selected[idx] = true; else delete selected[idx]
    }
  }
  var plays = container.querySelectorAll('[data-' + prefix + '-play]')
  for (var j = 0; j < plays.length; j++) {
    plays[j].onclick = guard(function () { return discPlay(items[Number(this.getAttribute('data-' + prefix + '-play'))]) })
  }
  var adds = container.querySelectorAll('[data-' + prefix + '-add]')
  for (var k = 0; k < adds.length; k++) {
    adds[k].onclick = guard(function () { return discOpenImport([items[Number(this.getAttribute('data-' + prefix + '-add'))]], '') })
  }
}
function discSearch(page) {
  var kw = page ? disc.kw : ($('discKw').value || '').trim()
  disc.page = page || 1
  if (!page) disc.kw = kw
  if (!kw) { discStatus('先输入关键词', true); return Promise.resolve() }
  disc.selected = {}
  $('discDetail').hidden = true
  discStatus('搜索中…')
  $('discBtnSearch').disabled = true
  var done = function () { $('discBtnSearch').disabled = false }
  var fail = function (e) { done(); discStatus('搜索失败：' + (e.message || e) + '（点搜索重试）', true) }
  if (disc.mode === 'list') {
    return apiCore('/songlist/search?source_id=' + encodeURIComponent(disc.platform) + '&keyword=' + encodeURIComponent(kw) + '&page=' + disc.page)
      .then(function (d) {
        done()
        var list = (d.data && d.data.list) || []
        disc.hasMore = list.length >= 20
        disc.results = list
        discStatus(disc.results.length ? '找到 ' + disc.results.length + ' 个歌单' : '')
        discRenderLists()
      }).catch(fail)
  }
  if (disc.platform === 'all') {
    return apiCore('/search', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ keyword: kw, page_size: 20 })
    }).then(function (d) {
      done()
      disc.results = (d.results || []).map(function (r) {
        var sd = r.source_data || {}
        var item = Object.assign({}, sd.songInfo || {})
        item.name = r.title; item.singer = r.artist; item.albumName = r.album
        item.duration = r.duration; item.img = r.cover_url; item.source = sd.platform || item.source
        item._sourceData = sd
        return item
      })
      disc.hasMore = false
      if (disc.mode === 'artist') disc.results = disc.results.filter(function (r) { return (r.singer || '').indexOf(kw) >= 0 })
      discStatus(disc.results.length ? (disc.mode === 'artist' ? '歌手「' + kw + '」共 ' + disc.results.length + ' 首' : '找到 ' + disc.results.length + ' 首') : '')
      discRenderSongs()
    }).catch(fail)
  }
  return apiCore('/search', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ keyword: kw, source_id: disc.platform, type: 'music', page: disc.page })
  }).then(function (d) {
    done()
    var list2 = (d.data && d.data.list) || []
    disc.hasMore = list2.length >= 20
    disc.results = list2
    if (disc.mode === 'artist') disc.results = disc.results.filter(function (r) { return (r.singer || '').indexOf(kw) >= 0 })
    discStatus(disc.results.length ? (disc.mode === 'artist' ? '歌手「' + kw + '」共 ' + disc.results.length + ' 首' : '找到 ' + disc.results.length + ' 首') : '')
    discRenderSongs()
  }).catch(fail)
}
function discPlay(item) {
  if (!item) return Promise.resolve()
  var sd = item._sourceData || { platform: item.source, quality: '320k', songInfo: item }
  discStatus('取链中…')
  return apiCore('/music/url', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source_data: sd, purpose: 'play' })
  }).then(function (d) {
    if (!d.url) throw new Error('没有拿到播放链接')
    var audio = $('discAudio')
    audio.src = d.url
    return audio.play().then(function () {
      discStatus('')
      $('discNowText').textContent = '正在播放：' + (item.name || item.title || '') + (item.singer ? ' - ' + item.singer : '')
      $('discNow').classList.add('show')
    })
  }).catch(function (e) { discStatus('播放失败：' + (e.message || e), true) })
}
function discOpenDetail(item) {
  if (!item) return Promise.resolve()
  var platform = item.source || disc.platform
  // 立刻弹蒙板显示加载中，加载完在蒙板内切换成清单
  $('discDetailTitle').textContent = item.name || '歌单'
  $('discDetailMeta').textContent = [item.author || '', discPlatName(platform)].filter(Boolean).join(' · ')
  $('discDetailList').innerHTML = '<div class="lx-empty">加载歌单曲目…</div>'
  $('discDetail').hidden = false
  return apiCore('/songlist/detail?source_id=' + encodeURIComponent(platform) + '&id=' + encodeURIComponent(item.id) + '&page=1')
    .then(function (d) {
      var data = d.data || {}
      disc.detail = item
      disc.detailTracks = data.list || []
      disc.detailSelected = {}
      var info = data.info || {}
      $('discDetailTitle').textContent = info.name || item.name || '歌单'
      $('discDetailMeta').textContent = [disc.detailTracks.length + ' 首', info.author || item.author || '', discPlatName(platform)].filter(Boolean).join(' · ')
      $('discDetailList').innerHTML = disc.detailTracks.map(function (track, idx) {
        var meta = [track.singer || track.artist || '', track.albumName || track.album || '', discDuration(track)].filter(Boolean).join(' · ')
        return '<div class="lx-disc-row">' +
          '<label class="lx-check-wrap"><input type="checkbox" data-detail-check="' + idx + '" aria-label="选择"></label>' +
          discCover(track, idx) +
          '<div class="lx-disc-main"><div class="lx-disc-title">' + esc(track.name || track.title || '') + '</div>' +
          '<div class="lx-disc-meta">' + esc(meta) + '</div></div>' +
          '<button type="button" class="lx-btn lx-btn-tonal lx-btn-small" data-detail-play="' + idx + '">播放</button>' +
          '<button type="button" class="lx-btn lx-btn-ghost lx-btn-small" data-detail-add="' + idx + '">加入</button></div>'
      }).join('') || '<div class="lx-empty">这个歌单没有曲目</div>'
      discBindSongRows($('discDetailList'), disc.detailTracks, disc.detailSelected, 'detail')
      $('discDetail').hidden = false
      discFillCovers(platform)
    }).catch(function (e) { $('discDetailList').innerHTML = '<div class="lx-empty">歌单加载失败：' + esc(e.message || e) + '</div>' })
}
function discOpenImport(songs, defaultNewName) {
  if (!songs || !songs.length) { toast('先选择要导入的歌曲'); return Promise.resolve() }
  disc.pendingImport = songs
  disc.defaultNewName = defaultNewName || ''
  $('discImportMeta').textContent = '共 ' + songs.length + ' 首，重复歌曲会自动跳过。'
  $('discImportNewName').value = disc.defaultNewName
  return apiCore('/playlists').then(function (d) {
    var list = d.data || []
    var opts = list.map(function (p) {
      return '<option value="' + p.id + '">' + esc(p.name) + '（' + (p.song_count || 0) + ' 首）</option>'
    }).join('')
    opts += '<option value="__new__">＋ 新建歌单</option>'
    $('discImportPlaylist').innerHTML = opts
    $('discImportPlaylist').value = disc.defaultNewName || !list.length ? '__new__' : String(list[0].id)
    discImportToggleNew()
    $('discImportModal').hidden = false
  }).catch(function (e) { toast('歌单列表加载失败：' + (e.message || e)) })
}
function discImportToggleNew() {
  $('discImportNewRow').hidden = $('discImportPlaylist').value !== '__new__'
}
function discConfirmImport() {
  var sel = $('discImportPlaylist').value
  var body = { songs: disc.pendingImport.map(function (item) { var c = Object.assign({}, item); delete c._sourceData; return c }) }
  if (sel === '__new__') {
    var name = ($('discImportNewName').value || '').trim()
    if (!name) { toast('填一下新歌单名称'); return Promise.resolve() }
    body.new_playlist_name = name
  } else {
    body.playlist_id = Number(sel)
  }
  $('discImportConfirm').disabled = true
  return apiCore('/songs/import', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  }).then(function (d) {
    var r = d.data || {}
    $('discImportModal').hidden = true
    toast('导入完成：成功 ' + (r.success || 0) + '，跳过重复 ' + (r.skipped || 0) + '，失败 ' + (r.failed || 0))
  }).catch(function (e) {
    toast('导入失败：' + (e.message || e))
  }).then(function () { $('discImportConfirm').disabled = false })
}
function bindDiscover() {
  discRenderChips()
  discRenderSort()
  bindEl('discSort', 'onchange', function () { disc.sort = this.value; discApplySort() })
  onClick('discModeSong', function () { discSetMode('song') })
  onClick('discModeArtist', function () { discSetMode('artist') })
  onClick('discModeList', function () { discSetMode('list') })
  onClick('discBtnSearch', function () { return discSearch(0) })
  onClick('discBtnPrev', function () { return discSearch(Math.max(1, disc.page - 1)) })
  onClick('discBtnNext', function () { return discSearch(disc.page + 1) })
  bindEl('discKw', 'onkeydown', function (e) { if (e.key === 'Enter') guard(function () { return discSearch(0) })() })
  onClick('discBtnStop', function () {
    var audio = $('discAudio'); audio.pause(); audio.removeAttribute('src')
    $('discNow').classList.remove('show')
  })
  onClick('discBtnSelectAll', function () {
    var all = disc.results.length && Object.keys(disc.selected).length >= disc.results.length
    disc.selected = {}
    if (!all) disc.results.forEach(function (_, i) { disc.selected[i] = true })
    $('discBtnSelectAll').textContent = all ? '全选' : '取消全选'
    if (disc.mode === 'list') discRenderLists(); else discRenderSongs()
  })
  onClick('discBtnDetailSelectAll', function () {
    var all = disc.detailTracks.length && Object.keys(disc.detailSelected).length >= disc.detailTracks.length
    disc.detailSelected = {}
    if (!all) disc.detailTracks.forEach(function (_, i) { disc.detailSelected[i] = true })
    $('discBtnDetailSelectAll').textContent = all ? '全选' : '取消全选'
    var checks = $('discDetailList').querySelectorAll('[data-detail-check]')
    for (var i = 0; i < checks.length; i++) checks[i].checked = !all
  })
  onClick('discBtnBatch', function () {
    var picked = Object.keys(disc.selected).map(function (i) { return disc.results[Number(i)] }).filter(Boolean)
    if (disc.mode !== 'list') return discOpenImport(picked, '')
    if (!picked.length) { toast('先勾选要导入的歌单'); return Promise.resolve() }
    discStatus('批量导入 ' + picked.length + ' 个歌单中…')
    var chain = Promise.resolve(), ok = 0, fail = 0
    picked.forEach(function (pl) {
      chain = chain.then(function () {
        var platform = pl.source || disc.platform
        return apiCore('/songlist/detail?source_id=' + encodeURIComponent(platform) + '&id=' + encodeURIComponent(pl.id) + '&page=1')
          .then(function (d) {
            var tracks = (d.data && d.data.list) || []
            if (!tracks.length) { fail++; return }
            return apiCore('/songs/import', {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ songs: tracks, new_playlist_name: pl.name || '导入歌单' })
            }).then(function () { ok++ })
          }).catch(function () { fail++ })
      })
    })
    return chain.then(function () {
      discStatus('')
      toast('批量导入完成：成功 ' + ok + ' 个歌单，失败 ' + fail + ' 个')
    })
  })
  onClick('discBtnBack', function () { $('discDetail').hidden = true })
  onClick('discDetailBackdrop', function () { $('discDetail').hidden = true })
  onClick('discBtnImportAll', function () {
    return discOpenImport(disc.detailTracks, disc.detail ? (disc.detail.name || '') : '')
  })
  onClick('discBtnImportSel', function () {
    var songs = Object.keys(disc.detailSelected).map(function (i) { return disc.detailTracks[Number(i)] }).filter(Boolean)
    return discOpenImport(songs, disc.detail ? (disc.detail.name || '') : '')
  })
  bindEl('discImportPlaylist', 'onchange', discImportToggleNew)
  onClick('discImportConfirm', discConfirmImport)
  var close = function () { $('discImportModal').hidden = true }
  onClick('discImportClose', close)
  onClick('discImportCancel', close)
  onClick('discImportBackdrop', close)
}

/* ---------- 启动 ---------- */
bindNav()
bindDiscover()
bindSourceListEvents()
bindEl('q', 'oninput', debounce(function () { refreshSources(true) }, 300))
bindEl('filter', 'onchange', function () { refreshSources(true) })
bindEl('chkAutoScroll', 'onchange', function () { if (this.checked) { var el = $('log'); if (el) el.scrollTop = el.scrollHeight } })

refreshAll()
refreshSchedule(false)
api('/import-status').then(function (st) {
  if (st.running) {
    if ($('importMsg')) $('importMsg').textContent = '恢复导入进度…'
    watchImport()
  } else releaseImportUI()
}).catch(function () { releaseImportUI() })
setInterval(pollJob, 1500)
pollJob()
setInterval(function () {
  var busy = state.sched && (state.sched.running || state.sched.jobRunning || state.sched.importRunning)
  if (state.view === 'schedule' || busy) refreshSchedule(true)
}, 5000)
setTimeout(prefetchExportCfg, 1500)
