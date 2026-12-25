import fs from 'node:fs'
import path from 'node:path'
import { build } from 'esbuild'

const root = process.cwd()
const src = path.join(root, 'src')
const sdkSrc = path.join(root, 'src/vendor/lx-music-mobile/src')
const shim = (name) => path.join(src, 'shims', name)
const plugin = {
  name: 'lx-aliases',
  setup(build) {
    const exact = {
      'react-native-background-timer': shim('background-timer.js'),
      'react-native-quick-md5': shim('quick-md5.js'),
      'react-native-quick-base64': shim('quick-base64.js'),
      '@/utils/nativeModules/crypto': shim('native-crypto.js'),
    }
    build.onLoad({ filter: /utils[\\/]request\.js$/ }, (args) => {
      let contents = fs.readFileSync(args.path, 'utf8')
      contents = contents.replace('options.cache = cache', '/* cache option ignored */')
      contents = contents.replace(/console\.log\('---start---',[^\n]*\)/g, '')
      // Songloft JS env fetch response headers are a plain object (no .map)
      contents = contents.replace('headers: resp.headers.map,', 'headers: (resp.headers && resp.headers.map) || {},')
      // Songloft fetch Response has arrayBuffer() but no blob(); use Buffer from the bundled polyfill.
      contents = contents.replace("options.binary ? resp.blob() : resp.text()", "options.binary ? resp.arrayBuffer() : resp.text()")
      contents = contents.replace(
        /if \(options\.binary\) \{\s*return blobToBuffer\(resp\.body\)\.then\(buffer => \{\s*resp\.body = buffer\s*return resp\s*\}\)\s*\} else \{/,
        "if (options.binary) { resp.body = Buffer.from(resp.body); return resp } else {"
      )
      contents = "import { Buffer } from 'buffer'\n" + contents
      return { contents, loader: 'js' }
    })
    // Lyric decoders use Buffer; make sure they resolve to the bundled polyfill instead of the host's
    // minimal global Buffer (which lacks subarray/slice/indexed writes).
    build.onLoad({ filter: /musicSdk[\\/](tx[\\/]qrcDecode|kg[\\/]lyric|kw[\\/]decodeLyric|mg[\\/]utils[\\/]mrc)\.js$/ }, (args) => {
      let contents = fs.readFileSync(args.path, 'utf8')
      if (/require\(['"]pako['"]\)/.test(contents)) contents = contents.replace(/const \{ inflate \} = require\(['"]pako['"]\)/, "import { inflate } from 'pako'")
      contents = "import { Buffer } from 'buffer'\n" + contents
      return { contents, loader: 'js' }
    })
    build.onResolve({ filter: /.*/ }, (args) => {
      if (Object.hasOwn(exact, args.path)) return { path: exact[args.path] }
      if (args.path.startsWith('@/')) {
        const rel = args.path.slice(2)
        let p = path.join(sdkSrc, rel)
        if (fs.existsSync(p + '.js')) p += '.js'
        else if (fs.existsSync(p + '.ts')) p += '.ts'
        else if (fs.existsSync(p + '/index.js')) p = path.join(p, 'index.js')
        return { path: p }
      }
    })
  },
}
const sdkOut = await build({
  entryPoints: [path.join(src, 'sdk/entry.js')],
  bundle: true,
  write: false,
  format: 'iife',
  globalName: '__lxSdk',
  platform: 'browser',
  target: 'es2020',
  define: { 'process.env.NODE_ENV': '"production"' },
  nodePaths: [path.join(root, 'node_modules')],
  mainFields: ['main', 'module'],
  plugins: [plugin],
  logLevel: 'warning',
})
const sdkCode = sdkOut.outputFiles[0].text + '\nglobalThis.__lxSdk = __lxSdk;\n'
const hunter = fs.readFileSync(path.join(src, 'hunter.js'), 'utf8')
const core = fs.readFileSync(path.join(src, 'core.js'), 'utf8')
const banner = `/* 落雪音源（融合版）v1.0.0 — GPL-3.0-or-later
 * 音源猎手部分基于 zlyon/lx-hunter v1.4.22 (GPL-3.0-or-later)
 * 平台元数据部分移植自 bingyi-liu/lx-music-mobile (Apache-2.0)
 */\n`
// Runtime prelude: the Songloft jsenv (QuickJS/goja-like) is missing a few
// web/node globals the vendored lx-music-mobile SDK expects. Install shims
// BEFORE the SDK bundle evaluates, and alias globalThis.global.
const prelude = `(function () {
  var G = typeof globalThis !== 'undefined' ? globalThis : this;
  if (typeof G.global === 'undefined') G.global = G;
  if (typeof G.AbortController === 'undefined') {
    G.AbortController = function AbortController() {
      this.signal = { aborted: false };
      var self = this;
      this.abort = function () { self.signal.aborted = true; };
    };
  }
  if (typeof G.FileReader === 'undefined') {
    G.FileReader = function FileReader() {
      this.onerror = null;
      this.onload = null;
      this.result = '';
      this.readAsDataURL = function () {
        if (typeof this.onerror === 'function') this.onerror(new Error('FileReader unsupported'));
      };
    };
  }
  if (typeof G.process === 'undefined') {
    G.process = { versions: { app: '1.0.0' }, env: {}, platform: 'web', cwd: function () { return ''; } };
  } else {
    if (!G.process.versions) G.process.versions = {};
    if (!G.process.versions.app) G.process.versions.app = '1.0.0';
    if (!G.process.env) G.process.env = {};
  }
  if (typeof G.Promise !== 'undefined' && !G.Promise.prototype.finally) {
    G.Promise.prototype.finally = function (cb) {
      var P = this.constructor || G.Promise;
      return this.then(function (v) {
        return P.resolve(typeof cb === 'function' ? cb() : undefined).then(function () { return v; });
      }, function (e) {
        return P.resolve(typeof cb === 'function' ? cb() : undefined).then(function () { throw e; });
      });
    };
  }
  if (typeof G.String !== 'undefined' && !G.String.prototype.padStart) {
    G.String.prototype.padStart = function (len, pad) {
      var s = String(this); pad = pad === undefined ? ' ' : String(pad);
      while (s.length < len) s = pad + s;
      return s.slice(-len);
    };
  }
})();\n`
const out = banner + prelude + sdkCode + '\n' + hunter + '\n' + core
fs.mkdirSync(path.join(root, 'dist'), { recursive: true })
fs.writeFileSync(path.join(root, 'main.js'), out)
console.log('built main.js', out.length)
