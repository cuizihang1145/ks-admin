// 文章加密工具（浏览器端 Web Crypto），与相册页同一套参数：
// PBKDF2(SHA-256, 250000) → AES-256-GCM → gzip。密码不落盘、不上传。
(function () {
  'use strict';
  var K = window.KSAdmin = window.KSAdmin || {};
  var ITERATIONS = 250000;
  var STORE_KEY = 'ks_article_passwords';

  function bufToBase64(buf) {
    var bytes = new Uint8Array(buf), s = '';
    for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s);
  }
  function base64ToBuf(b64) {
    var bin = atob(b64), b = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
    return b;
  }
  async function deriveKey(password, salt, usages) {
    var enc = new TextEncoder();
    var km = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt: salt, iterations: ITERATIONS, hash: 'SHA-256' },
      km, { name: 'AES-GCM', length: 256 }, false, usages
    );
  }
  async function gzipStr(str) {
    var ds = new CompressionStream('gzip'), w = ds.writable.getWriter();
    w.write(new TextEncoder().encode(str)); w.close();
    return await new Response(ds.readable).arrayBuffer();
  }
  async function gunzipStr(buf) {
    var ds = new DecompressionStream('gzip'), w = ds.writable.getWriter();
    w.write(new Uint8Array(buf)); w.close();
    return await new Response(ds.readable).text();
  }

  // 加密明文，返回可直接放进 wenzhang.json 的 payload
  async function encryptContent(plainText, password) {
    if (!password) throw new Error('密码不能为空');
    var salt = crypto.getRandomValues(new Uint8Array(16));
    var iv = crypto.getRandomValues(new Uint8Array(12));
    var key = await deriveKey(password, salt, ['encrypt']);
    var gz = await gzipStr(plainText || '');
    var ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, key, gz);
    return {
      v: 1,
      alg: 'AES-GCM',
      iter: ITERATIONS,
      salt: bufToBase64(salt),
      iv: bufToBase64(iv),
      payload: bufToBase64(ct)
    };
  }

  // 用密码解密 payload，失败抛错（密码错误 / 数据损坏）
  async function decryptContent(enc, password) {
    if (!enc || !enc.payload) throw new Error('无加密数据');
    if (!password) throw new Error('请输入密码');
    var salt = base64ToBuf(enc.salt);
    var iv = base64ToBuf(enc.iv);
    var ct = base64ToBuf(enc.payload);
    var key = await deriveKey(password, salt, ['decrypt']);
    var pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv }, key, ct);
    return await gunzipStr(pt);
  }

  // 后台本地记住密码（按文章 id 存），仅存浏览器 localStorage，不上传
  function loadPasswords() {
    try { return JSON.parse(localStorage.getItem(STORE_KEY) || '{}') || {}; }
    catch (e) { return {}; }
  }
  function savePassword(id, password) {
    var all = loadPasswords();
    if (password) all[String(id)] = password; else delete all[String(id)];
    localStorage.setItem(STORE_KEY, JSON.stringify(all));
  }
  function getPassword(id) { return loadPasswords()[String(id)] || ''; }

  K.crypto = {
    encryptContent: encryptContent,
    decryptContent: decryptContent,
    savePassword: savePassword,
    getPassword: getPassword,
    bufToBase64: bufToBase64,
    base64ToBuf: base64ToBuf
  };
})();
