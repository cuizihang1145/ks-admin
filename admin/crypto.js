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

  // ===== 相册加密：与 album.html 完全一致（PBKDF2 250000 → AES-GCM → gzip）=====
  var ALBUM_PWD_KEY = 'ks_album_passwords';

  async function gzipJson(obj) {
    var ds = new CompressionStream('gzip'), w = ds.writable.getWriter();
    w.write(new TextEncoder().encode(JSON.stringify(obj))); w.close();
    return await new Response(ds.readable).arrayBuffer();
  }
  async function gunzipJson(buf) {
    var ds = new DecompressionStream('gzip'), w = ds.writable.getWriter();
    w.write(new Uint8Array(buf)); w.close();
    return JSON.parse(await new Response(ds.readable).text());
  }

  // 相册元数据加密：输出 {salt, iv, payload}，直接写进 albums.json 顶层
  async function encryptAlbumPayload(data, password) {
    if (!password) throw new Error('密码不能为空');
    var salt = crypto.getRandomValues(new Uint8Array(16));
    var iv = crypto.getRandomValues(new Uint8Array(12));
    var key = await deriveKey(password, salt, ['encrypt']);
    var gz = await gzipJson(data);
    var ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, key, gz);
    return { salt: bufToBase64(salt), iv: bufToBase64(iv), payload: bufToBase64(ct) };
  }

  // 复用指定 salt 加密（编辑已有加密相册时必须用原 salt，否则图片密钥失效）
  async function encryptAlbumPayloadWithSalt(data, password, saltB64) {
    if (!password) throw new Error('密码不能为空');
    if (!saltB64) throw new Error('缺少 salt');
    var salt = base64ToBuf(saltB64);
    var iv = crypto.getRandomValues(new Uint8Array(12));
    var key = await deriveKey(password, salt, ['encrypt']);
    var gz = await gzipJson(data);
    var ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, key, gz);
    return { salt: saltB64, iv: bufToBase64(iv), payload: bufToBase64(ct) };
  }

  async function decryptAlbumPayload(entry, password) {
    if (!entry || !entry.payload) throw new Error('无加密数据');
    if (!password) throw new Error('请输入密码');
    var salt = base64ToBuf(entry.salt);
    var iv = base64ToBuf(entry.iv);
    var ct = base64ToBuf(entry.payload);
    var key = await deriveKey(password, salt, ['decrypt']);
    var pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv }, key, ct);
    return await gunzipJson(pt);
  }

  // 用相册 salt 推导长期密钥，供图片加解密复用
  async function importAlbumKey(password, saltB64) {
    if (!password) throw new Error('密码不能为空');
    var salt = base64ToBuf(saltB64);
    var km = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt: salt, iterations: ITERATIONS, hash: 'SHA-256' },
      km, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']
    );
  }

  // 图片加密：不 gzip，直接加密原始字节（album.html 的 decryptImageBlob 就是直接解密）
  async function encryptImageBytes(arrayBuffer, key) {
    var iv = crypto.getRandomValues(new Uint8Array(12));
    var ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, key, arrayBuffer);
    return { iv: bufToBase64(iv), bytes: new Uint8Array(ct) };
  }

  async function decryptImageBytes(arrayBuffer, ivB64, key) {
    return await crypto.subtle.decrypt({ name: 'AES-GCM', iv: base64ToBuf(ivB64) }, key, arrayBuffer);
  }

  function loadAlbumPasswords() {
    try { return JSON.parse(localStorage.getItem(ALBUM_PWD_KEY) || '{}') || {}; }
    catch (e) { return {}; }
  }
  function saveAlbumPassword(id, password) {
    var all = loadAlbumPasswords();
    if (password) all[String(id)] = password; else delete all[String(id)];
    localStorage.setItem(ALBUM_PWD_KEY, JSON.stringify(all));
  }
  function getAlbumPassword(id) { return loadAlbumPasswords()[String(id)] || ''; }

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


  // ===== 细粒度加密：每个部分独立 salt/iv，支持统一密码或独立密码 =====
  async function encryptPart(value, password) {
    var raw = typeof value === 'string' ? value : JSON.stringify(value == null ? '' : value);
    var enc = await encryptContent(raw, password);
    return { v: enc.v, alg: enc.alg, iter: enc.iter, salt: enc.salt, iv: enc.iv, payload: enc.payload };
  }

  async function decryptPart(part, password) {
    return await decryptContent(part, password);
  }

  // values: {partName: plainValue}；passwords 为字符串（统一密码）或 {partName: password}
  // 返回 { parts: {partName: encPart}, independent: Boolean }
  async function encryptParts(values, passwords) {
    var names = Object.keys(values || {});
    var independent = !!passwords && typeof passwords === 'object';
    var parts = {};
    for (var i = 0; i < names.length; i++) {
      var name = names[i];
      var pwd = independent ? passwords[name] : passwords;
      if (!pwd) throw new Error('缺少「' + name + '」的密码');
      parts[name] = await encryptPart(values[name], pwd);
    }
    return { parts: parts, independent: independent };
  }

  function partKey(ns, id, part) {
    return String(id) + ':' + part;
  }
  function loadPartPasswords(ns) {
    var key = ns === 'article' ? STORE_KEY : ALBUM_PWD_KEY;
    try { return JSON.parse(localStorage.getItem(key) || '{}') || {}; }
    catch (e) { return {}; }
  }
  function savePartPassword(ns, id, part, password) {
    var key = ns === 'article' ? STORE_KEY : ALBUM_PWD_KEY;
    var all = loadPartPasswords(ns);
    if (password) all[partKey(ns, id, part)] = password; else delete all[partKey(ns, id, part)];
    localStorage.setItem(key, JSON.stringify(all));
  }
  function getPartPassword(ns, id, part) {
    return loadPartPasswords(ns)[partKey(ns, id, part)] || '';
  }

  K.crypto = {
    encryptContent: encryptContent,
    decryptContent: decryptContent,
    savePassword: savePassword,
    getPassword: getPassword,
    bufToBase64: bufToBase64,
    base64ToBuf: base64ToBuf,
    encryptAlbumPayload: encryptAlbumPayload,
    encryptAlbumPayloadWithSalt: encryptAlbumPayloadWithSalt,
    decryptAlbumPayload: decryptAlbumPayload,
    importAlbumKey: importAlbumKey,
    encryptImageBytes: encryptImageBytes,
    decryptImageBytes: decryptImageBytes,
    saveAlbumPassword: saveAlbumPassword,
    getAlbumPassword: getAlbumPassword,
    encryptPart: encryptPart,
    decryptPart: decryptPart,
    encryptParts: encryptParts,
    savePartPassword: savePartPassword,
    getPartPassword: getPartPassword
  };
})();
