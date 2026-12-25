import CryptoJS from 'crypto-js'

export const AES_MODE = {
  CBC_128_PKCS7Padding: 'AES/CBC/PKCS7Padding',
  ECB_128_NoPadding: 'AES',
}
export const RSA_PADDING = {
  OAEPWithSHA1AndMGF1Padding: 'RSA/ECB/OAEPWithSHA1AndMGF1Padding',
  NoPadding: 'RSA/ECB/NoPadding',
}

function b64ToWA(text) {
  return CryptoJS.enc.Base64.parse(String(text || ''))
}
function base64ToBytes(text) {
  const wa = b64ToWA(text)
  const words = wa.words, sigBytes = wa.sigBytes
  const out = new Uint8Array(sigBytes)
  for (let i = 0; i < sigBytes; i++) out[i] = (words[i >>> 2] >>> (24 - (i % 4) * 8)) & 0xff
  return out
}
function bytesToBase64(bytes) {
  let hex = ''
  for (let i = 0; i < bytes.length; i++) hex += bytes[i].toString(16).padStart(2, '0')
  const wa = CryptoJS.enc.Hex.parse(hex)
  return CryptoJS.enc.Base64.stringify(wa)
}
function aesCtx(key, iv, mode) {
  const k = b64ToWA(key)
  if (mode === AES_MODE.ECB_128_NoPadding) {
    return { key: k, mode: CryptoJS.mode.ECB, padding: CryptoJS.pad.NoPadding }
  }
  return { key: k, iv: iv ? b64ToWA(iv) : b64ToWA(''), mode: CryptoJS.mode.CBC, padding: CryptoJS.pad.Pkcs7 }
}
export function aesEncryptSync(text, key, iv, mode) {
  const cfg = aesCtx(key, iv, mode)
  const encrypted = CryptoJS.AES.encrypt(b64ToWA(text), cfg.key, {
    iv: cfg.iv, mode: cfg.mode, padding: cfg.padding,
  })
  return CryptoJS.enc.Base64.stringify(encrypted.ciphertext)
}
export function aesDecryptSync(text, key, iv, mode) {
  const cfg = aesCtx(key, iv, mode)
  const decrypted = CryptoJS.AES.decrypt({ ciphertext: b64ToWA(text) }, cfg.key, {
    iv: cfg.iv, mode: cfg.mode, padding: cfg.padding,
  })
  return decrypted.toString(CryptoJS.enc.Utf8)
}
export const aesEncrypt = async (...args) => aesEncryptSync(...args)
export const aesDecrypt = async (...args) => aesDecryptSync(...args)
export const hashSHA1 = async (text) => CryptoJS.SHA1(String(text)).toString()

// Minimal RSA raw (NoPadding) public-key encryption via BigInt.
function readLen(bytes, pos) {
  let len = bytes[pos++]
  if (len & 0x80) {
    const n = len & 0x7f
    len = 0
    for (let i = 0; i < n; i++) len = (len << 8) | bytes[pos++]
  }
  return { len, pos }
}
function parseSpki(base64Key) {
  const clean = String(base64Key || '').replace(/-----[^-]+-----/g, '').replace(/\s+/g, '')
  const bytes = base64ToBytes(clean)
  let pos = 0
  if (bytes[pos++] !== 0x30) throw new Error('invalid RSA key')
  pos = readLen(bytes, pos).pos
  if (bytes[pos++] !== 0x30) throw new Error('invalid RSA key')
  const alg = readLen(bytes, pos)
  pos = alg.pos + alg.len
  if (bytes[pos++] !== 0x03) throw new Error('invalid RSA key')
  pos = readLen(bytes, pos).pos
  pos++ // unused bits
  if (bytes[pos++] !== 0x30) throw new Error('invalid RSA key')
  pos = readLen(bytes, pos).pos
  function readInt() {
    if (bytes[pos++] !== 0x02) throw new Error('invalid RSA key')
    const r = readLen(bytes, pos)
    let start = r.pos
    let end = start + r.len
    while (start < end - 1 && bytes[start] === 0) start++
    let v = 0n
    for (let i = start; i < end; i++) v = (v << 8n) | BigInt(bytes[i])
    pos = end
    return v
  }
  const modulus = readInt()
  const exponent = readInt()
  const bytesLen = Math.ceil(modulus.toString(162).length) // placeholder unused
  return { modulus, exponent, size: Math.ceil((modulus.toString(2).length) / 8) }
}
function modPow(base, exp, mod) {
  let result = 1n
  base %= mod
  while (exp > 0n) {
    if (exp & 1n) result = (result * base) % mod
    base = (base * base) % mod
    exp >>= 1n
  }
  return result
}
export function rsaEncryptSync(text, key, padding) {
  // Only raw NoPadding is used by the bundled platform SDK (wy weapi).
  const data = base64ToBytes(text)
  const { modulus, exponent, size } = parseSpki(key)
  let msg = 0n
  for (let i = 0; i < data.length; i++) msg = (msg << 8n) | BigInt(data[i])
  if (data.length > size) throw new Error('RSA input too long')
  const enc = modPow(msg, exponent, modulus)
  let hex = enc.toString(16)
  if (hex.length % 2) hex = '0' + hex
  const out = new Uint8Array(hex.length / 2)
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  return bytesToBase64(out)
}
export function rsaDecryptSync() { throw new Error('rsaDecryptSync not supported') }
