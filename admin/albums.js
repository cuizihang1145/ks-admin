// 相册管理：列表 / 编辑器 / 图片上传（pan 仓库 + jsDelivr）/ 加密与改密码
(function () {
  'use strict';
  var K = window.KSAdmin;
  var C = K.crypto;
  var A = (K.albums = {});
  var SITE = 'https://www.cuizi.top';
  var MAX_UPLOAD_MB = 3;

  var st = {
    all: [],
    id: null,
    original: null,     // 打开时的快照，用于判断是否是新相册 / 原本是否加密
    isNew: false,
    dirty: false,
    locked: false,      // 加密相册但未解锁
    salt: '',
    iv: '',
    payload: '',
    key: null,
    password: '',
    images: [],
    pendingDeletes: [],   // 用户删除的图片文件（保存时统一清理）
    batchAdds: [],        // 重加密过程中新上传的 blob
    batchDeletes: [],     // 重加密过程中被替换的旧文件
    filter: 'all',
    search: ''
  };

  var el = {};

  function q(id) { return document.getElementById(id); }
  function esc(t) { return K.ui.escapeHtml(t); }
  function toast(m, e) { K.ui.toast(m, e); }
  function bytesToBase64(u8) {
    var s = '', chunk = 0x8000;
    for (var i = 0; i < u8.length; i += chunk) {
      s += String.fromCharCode.apply(null, u8.subarray(i, i + chunk));
    }
    return btoa(s);
  }
  function extOfName(name, fallback) {
    var m = /\.([a-z0-9]+)$/i.exec(name || '');
    var e = m ? m[1].toLowerCase() : '';
    if (['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif'].indexOf(e) < 0) return fallback || 'jpg';
    return e === 'jpeg' ? 'jpg' : e;
  }
  function extOfUrl(url, fallback) {
    var m = /\.([a-z0-9]+)(?:[?#]|$)/i.exec(url || '');
    return m ? extOfName('x.' + m[1]) : (fallback || 'jpg');
  }
  function uid(prefix) {
    return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  }
  function markDirty() {
    st.dirty = true;
    var f = q('albumDirtyFlag');
    if (f) f.style.display = 'inline-flex';
  }
  function clearDirty() {
    st.dirty = false;
    var f = q('albumDirtyFlag');
    if (f) f.style.display = 'none';
  }
  // 老数据里的图片是相对路径（相对博客站的 albums/），后台域下必须补全
  function resolveAssetUrl(src) {
    if (!src) return '';
    if (/^(https?:)?\/\//i.test(src) || /^data:/i.test(src) || /^blob:/i.test(src)) return src;
    return SITE + '/albums/' + String(src).replace(/^\/+/, '');
  }

  // 通过服务端代理读取字节：跨域 fetch 会被 CORS 拦截且错误为空，走代理最稳
  async function fetchBytes(url) {
    var full = resolveAssetUrl(url);
    if (!full) throw new Error('图片地址为空');
    var res = await K.api.call('album-asset', {
      method: 'POST',
      body: JSON.stringify({ url: full })
    });
    var data = await res.json().catch(function () { return {}; });
    if (!res.ok) throw new Error(data.error || ('读取图片失败 HTTP ' + res.status));
    var bin = atob(data.base64 || '');
    var u8 = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return u8;
  }

  // ===== 列表 =====
  A.load = function () {
    return K.api.call('albums', { method: 'GET' })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        st.all = (d.albums || []).slice();
        A.renderList();
        A.updateBadge();
      })
      .catch(function (e) {
        toast('相册加载失败：' + e.message, true);
        st.all = [];
        A.renderList();
      });
  };

  A.updateBadge = function () {
    var b = q('albumBadge');
    if (b) b.textContent = st.all.filter(function (a) { return a.delete !== true; }).length;
  };

  A.renderList = function () {
    var list = q('albumAdminList');
    if (!list) return;
    var kw = st.search.trim().toLowerCase();
    var arr = st.all.filter(function (a) {
      if (st.filter === 'deleted') { if (a.delete !== true) return false; }
      else if (a.delete === true) return false;
      if (st.filter === 'public' && a.encrypted === true) return false;
      if (st.filter === 'encrypted' && a.encrypted !== true) return false;
      if (!kw) return true;
      var hay = [a.id, a.title, a.user, a.date, a.location].concat(a.tags || []).join(' ').toLowerCase();
      return hay.indexOf(kw) >= 0;
    });
    arr.sort(function (x, y) {
      var ox = Number(x.order) || 0, oy = Number(y.order) || 0;
      if (ox !== oy) return oy - ox;
      return String(y.date || '').localeCompare(String(x.date || ''));
    });
    if (!arr.length) {
      list.innerHTML = '<div class="empty">没有相册</div>';
      return;
    }
    var html = '';
    arr.forEach(function (a) {
      var enc = a.encrypted === true;
      var active = a.id === st.id ? ' active' : '';
      var deleted = a.delete === true ? ' deleted' : '';
      var thumb = '';
      if (enc) {
        thumb = '<i class="fas fa-lock"></i>';
      } else if (a.cover || (a.images && a.images[0])) {
        var src = resolveAssetUrl(a.cover || (a.images[0].thumb || a.images[0].src));
        thumb = '<img src="' + esc(src) + '" alt="" loading="lazy">';
      } else {
        thumb = '<i class="fas fa-image"></i>';
      }
      var meta = [];
      meta.push(esc(a.id));
      meta.push(enc ? '加密' : ((a.images || []).length + ' 张'));
      if (a.delete === true) meta.push('已删除');
      html += '<div class="album-admin-item' + active + deleted + '" data-id="' + esc(a.id) + '">' +
        '<div class="aai-thumb">' + thumb + '</div>' +
        '<div class="aai-info"><div class="aai-title">' + esc(a.title || '无标题') + '</div>' +
        '<div class="aai-meta">' + meta.join(' · ') + '</div></div>' +
        (a.id === st.id && st.dirty ? '<span class="aai-dirty" title="未保存"></span>' : '') +
        '</div>';
    });
    list.innerHTML = html;
    list.querySelectorAll('.album-admin-item').forEach(function (node) {
      node.addEventListener('click', function () {
        var id = node.dataset.id;
        if (id === st.id) return;
        if (st.dirty) {
          K.ui.modal('<i class="fas fa-exclamation-triangle"></i>', '有未保存的修改', '切换相册会丢失当前修改，确定继续？', '放弃修改', 'btn-confirm').then(function (ok) {
            if (ok) A.open(id);
          });
          return;
        }
        A.open(id);
      });
    });
  };

  // ===== 打开 / 新建 =====
  A.open = function (id) {
    var album = st.all.find(function (a) { return a.id === id; });
    if (!album) return;
    st.id = id;
    st.isNew = false;
    st.original = JSON.parse(JSON.stringify(album));
    st.locked = false;
    st.key = null;
    st.password = '';
    st.salt = album.salt || '';
    st.iv = album.iv || '';
    st.payload = album.payload || '';
    st.images = [];
    st.pendingDeletes = [];
    st.batchAdds = [];
    st.batchDeletes = [];

    fillForm({
      id: album.id,
      title: album.title || '',
      user: album.user || 'ks',
      date: album.date || '',
      location: album.location || '',
      tags: album.tags || [],
      order: album.order == null ? 0 : album.order,
      desc: album.desc || '',
      cover: album.cover || ''
    });
    q('albumEncrypted').checked = album.encrypted === true;
    q('albumPassword').value = '';
    st.parts = album.encParts && Object.keys(album.encParts).length ? album.encParts : null;
    var modeEl0 = q('albumEncMode');
    if (modeEl0) modeEl0.value = album.encMode || 'same';
    document.querySelectorAll('.album-enc-part').forEach(function (cb) {
      cb.checked = st.parts ? !!st.parts[cb.dataset.part] : cb.dataset.part === 'images';
    });
    if (st.parts && st.parts.images && st.parts.images.salt) st.salt = st.parts.images.salt;
    document.querySelectorAll('[data-album-part-pwd]').forEach(function (inp) { inp.value = ''; });
    if (typeof A.syncEncUI === 'function') A.syncEncUI();
    var pwdRow = q('albumPwdRow');
    if (pwdRow) pwdRow.style.display = album.encrypted === true ? '' : 'none';

    if (album.encrypted === true) {
      var saved = C.getAlbumPassword(id);
      if (!saved && st.parts) {
        // 新格式优先找统一保存的密码
        saved = C.getPartPassword('album', id, Object.keys(st.parts)[0]) || '';
      }
      q('albumPassword').value = saved || '';
      if (saved) {
        A.unlock(true).catch(function () { /* 解不开就停在锁定态 */ });
      } else {
        st.locked = true;
        setEncHint('这个相册已加密，本机没记住密码。输入密码后点「解锁」才能查看和编辑内容。');
      }
    } else {
      st.images = (album.images || []).map(function (i) { return JSON.parse(JSON.stringify(i)); });
      setEncHint('');
    }
    showEditor();
    renderImages();
    A.renderList();
    clearDirty();
  };

  A.create = function () {
    st.id = uid('album_');
    st.isNew = true;
    st.original = null;
    st.locked = false;
    st.key = null;
    st.password = '';
    st.salt = '';
    st.iv = '';
    st.payload = '';
    st.images = [];
    st.pendingDeletes = [];
    st.batchAdds = [];
    st.batchDeletes = [];
    fillForm({
      id: st.id, title: '', user: 'ks',
      date: new Date().toISOString().slice(0, 10),
      location: '', tags: [], order: 0, desc: '', cover: ''
    });
    q('albumEncrypted').checked = false;
    q('albumPassword').value = '';
    st.parts = null;
    var modeEl1 = q('albumEncMode'); if (modeEl1) modeEl1.value = 'same';
    document.querySelectorAll('.album-enc-part').forEach(function (cb) { cb.checked = cb.dataset.part === 'images'; });
    document.querySelectorAll('[data-album-part-pwd]').forEach(function (inp) { inp.value = ''; });
    if (typeof A.syncEncUI === 'function') A.syncEncUI();
    var pwdRowNew = q('albumPwdRow');
    if (pwdRowNew) pwdRowNew.style.display = 'none';
    setEncHint('');
    showEditor();
    renderImages();
    A.renderList();
    clearDirty();
    q('albumTitle').focus();
  };

  function showEditor() {
    if (el.empty) el.empty.style.display = 'none';
    if (el.body) el.body.style.display = '';
    if (el.idInput) el.idInput.readOnly = !st.isNew;
    if (el.delBtn) {
      var deleted = st.original && st.original.delete === true;
      el.delBtn.innerHTML = deleted
        ? '<i class="fas fa-rotate-left"></i> 恢复'
        : '<i class="fas fa-trash"></i> 删除';
    }
    if (el.dupBtn) el.dupBtn.style.display = st.isNew ? 'none' : '';
    if (el.previewBtn) el.previewBtn.style.display = st.isNew ? 'none' : '';
    if (el.hardBtn) el.hardBtn.style.display = st.isNew ? 'none' : '';
  }

  function fillForm(v) {
    q('albumId').value = v.id;
    q('albumTitle').value = v.title;
    q('albumUser').value = v.user;
    q('albumDate').value = v.date;
    var dp = q('albumDatePicker');
    if (dp) dp.value = /^\d{4}-\d{2}-\d{2}$/.test(v.date) ? v.date : '';
    q('albumLocation').value = v.location;
    q('albumTags').value = (v.tags || []).join('，');
    q('albumOrder').value = v.order;
    q('albumDesc').value = v.desc;
    var cp = q('albumCover');
    if (cp) cp.value = v.cover || '';
    updateDescPreview();
  }

  function readForm() {
    var tags = q('albumTags').value.split(/[，,]/).map(function (t) { return t.trim(); }).filter(Boolean);
    return {
      id: q('albumId').value.trim(),
      title: q('albumTitle').value.trim(),
      user: q('albumUser').value.trim(),
      date: q('albumDate').value.trim(),
      location: q('albumLocation').value.trim(),
      tags: tags,
      order: Number(q('albumOrder').value) || 0,
      desc: q('albumDesc').value,
      cover: (q('albumCover').value || '').trim(),
      encrypted: q('albumEncrypted').checked,
      encParts: Array.prototype.slice.call(document.querySelectorAll('.album-enc-part')).filter(function (cb) { return cb.checked; }).map(function (cb) { return cb.dataset.part; }).filter(function (part) {
        if (part === 'cover' && !(q('albumCover') && q('albumCover').value.trim())) return false;
        return true;
      }),
      encMode: (q('albumEncMode') && q('albumEncMode').value) || 'same'
    };
  }

  function setEncHint(text) {
    var h = q('albumEncHint');
    if (h) h.textContent = text || '';
  }

  // ===== 解锁 =====
  A.unlock = function (silent) {
    var pwd = q('albumPassword').value.trim();
    if (!pwd) {
      if (!silent) toast('请输入密码', true);
      return Promise.reject(new Error('no password'));
    }
    setEncHint('正在解密…');
    var applyData = function (data) {
      st.password = pwd;
      st.locked = false;
      if (Array.isArray(data.images)) {
        st.images = data.images.map(function (i) { return JSON.parse(JSON.stringify(i)); });
      }
      if (data.desc !== undefined) q('albumDesc').value = data.desc || '';
      if (data.tags !== undefined) q('albumTags').value = (data.tags || []).join('，');
      if (data.date !== undefined) {
        q('albumDate').value = data.date || '';
        var dp = q('albumDatePicker');
        if (dp) dp.value = /^\d{4}-\d{2}-\d{2}$/.test(data.date || '') ? data.date : '';
      }
      if (data.location !== undefined) q('albumLocation').value = data.location || '';
      updateDescPreview();
      renderImages();
      clearDirty();
    };

    if (st.parts) {
      var unified = pwd;
      var failed = [];
      var jobs = [];
      var self = this;
      Object.keys(st.parts).forEach(function (part) {
        var pw = C.getPartPassword('album', st.id, part) || unified;
        jobs.push(C.decryptPart(st.parts[part], pw).then(function (val) {
          if (part === 'images') {
            var arr = JSON.parse(val);
            st.images = (arr || []).map(function (i) { return JSON.parse(JSON.stringify(i)); });
            st.salt = st.parts.images.salt;
            st.key = null;
          } else if (part === 'meta') {
            var m = JSON.parse(val);
            q('albumDesc').value = m.desc || '';
            q('albumTags').value = (m.tags || []).join('，');
            q('albumDate').value = m.date || '';
            var dp2 = q('albumDatePicker');
            if (dp2) dp2.value = /^\d{4}-\d{2}-\d{2}$/.test(m.date || '') ? m.date : '';
            q('albumLocation').value = m.location || '';
          } else if (part === 'cover') {
            q('albumCover').value = val || '';
          } else if (part === 'title') {
            q('albumTitle').value = val || '';
          }
        }).catch(function () { failed.push(part); }));
      });
      return Promise.all(jobs).then(async function () {
        if (!st.key && st.salt) {
          try { st.key = await C.importAlbumKey(pwd, st.salt); } catch (e) { /* 图片密码可能不同 */ }
        }
        st.locked = false;
        updateDescPreview();
        renderImages();
        clearDirty();
        C.saveAlbumPassword(st.id, pwd);
        setEncHint(failed.length ? ('已解锁 ' + (Object.keys(st.parts).length - failed.length) + ' 个部分，其余部分需用各自密码单独解锁') : '已全部解锁，可直接编辑；密码已记在本机。');
        if (!silent) toast(failed.length ? '部分解锁' : '解锁成功');
      });
    }

    return C.decryptAlbumPayload({ salt: st.salt, iv: st.iv, payload: st.payload }, pwd)
      .then(async function (data) {
        st.password = pwd;
        st.locked = false;
        st.key = await C.importAlbumKey(pwd, st.salt);
        C.saveAlbumPassword(st.id, pwd);
        applyData(data);
        setEncHint('已解锁，可直接编辑；密码已记在本机。');
        if (!silent) toast('解锁成功');
      })
      .catch(function (e) {
        st.locked = true;
        setEncHint('密码不对，解不开。');
        if (!silent) toast('密码错误', true);
        throw e;
      });
  };

  async function ensureKey() {
    if (st.key) return st.key;
    var pwd = q('albumPassword').value.trim() || st.password;
    if (!pwd) throw new Error('请先输入密码');
    if (!st.salt) {
      st.salt = C.bufToBase64(crypto.getRandomValues(new Uint8Array(16)));
    }
    st.key = await C.importAlbumKey(pwd, st.salt);
    return st.key;
  }

  // ===== 图片区 =====
  // 新版 renderImages：图片地址可编辑、按钮带文字、缩略图实时更新
function renderImages() {
  var grid = q('albumImagesGrid');
  if (!grid) return;
  var countEl = q('albumImagesCount');
  if (countEl) countEl.textContent = st.images.length + ' 张';
  var isEncAlbum = q('albumEncrypted') && q('albumEncrypted').checked;
  if (!st.images.length) {
    grid.innerHTML = '<div class="aimg-empty"><i class="fas fa-cloud-arrow-up"></i><p>还没有图片，用上面「上传图片」或「添加外链」</p></div>';
    return;
  }
  var cover = q('albumCover') ? q('albumCover').value : '';
  var html = '';
  st.images.forEach(function (img, idx) {
    var enc = !!img.iv;
    var thumbUrl = enc ? '' : resolveAssetUrl(img.thumb || img.src);
    var isCover = cover && cover === img.src;
    var exifCount = img.exif ? Object.keys(img.exif).length : 0;
    html += '<div class="aimg-card' + (enc ? ' enc' : '') + '" data-idx="' + idx + '" draggable="true">' +
      '<div class="aimg-thumb">' +
        (enc
          ? '<div class="aimg-locked" data-act="preview-enc"><i class="fas fa-lock"></i><span>点击解密预览</span></div>'
          : '<img src="' + esc(thumbUrl) + '" alt="" loading="lazy">') +
        '<span class="aimg-order">' + (idx + 1) + '</span>' +
        (img.live ? '<span class="aimg-live-flag"><i class="fas fa-circle-play"></i> LIVE</span>' : '') +
        (isCover ? '<span class="aimg-cover-flag"><i class="fas fa-star"></i> 封面</span>' : '') +
      '</div>' +
      '<div class="aimg-body">' +
        '<label class="aimg-field"><span>图片地址</span><input class="aimg-input aimg-src-input" value="' + esc(img.src || '') + '" placeholder="https://…"></label>' +
        '<label class="aimg-field"><span>说明 alt</span><input class="aimg-input aimg-alt" value="' + esc(img.alt || '') + '" placeholder="图片说明"></label>' +
        (isEncAlbum ? '' : '<label class="aimg-field"><span>Live 视频</span><input class="aimg-input aimg-live" value="' + esc(img.live || '') + '" placeholder="可选，填视频地址"></label>') +
        '<div class="aimg-actions">' +
          '<button data-act="up" title="上移"' + (idx === 0 ? ' disabled' : '') + '><i class="fas fa-arrow-up"></i>上移</button>' +
          '<button data-act="down" title="下移"' + (idx === st.images.length - 1 ? ' disabled' : '') + '><i class="fas fa-arrow-down"></i>下移</button>' +
          '<button data-act="cover" title="设为相册封面"><i class="fas fa-star"></i>封面</button>' +
          '<button data-act="exif" class="aimg-exif-btn' + (exifCount ? ' filled' : '') + '" title="编辑拍摄参数"><i class="fas fa-camera"></i>EXIF' + (exifCount ? '<em>' + exifCount + '</em>' : '') + '</button>' +
          '<button data-act="remove" class="danger" title="移除这张图"><i class="fas fa-trash"></i>删除</button>' +
        '</div>' +
        '<div class="aimg-exif" style="display:' + (exifCount ? '' : 'none') + '">' + exifInputs(idx, img.exif || {}) + '</div>' +
      '</div>' +
    '</div>';
  });
  grid.innerHTML = html;

  grid.querySelectorAll('.aimg-card').forEach(function (card) {
    var idx = Number(card.dataset.idx);

    card.querySelectorAll('[data-act]').forEach(function (btn) {
      btn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        var act = btn.dataset.act;
        if (act === 'up' && idx > 0) swapImage(idx, idx - 1);
        else if (act === 'down' && idx < st.images.length - 1) swapImage(idx, idx + 1);
        else if (act === 'cover') setCover(idx);
        else if (act === 'remove') removeImage(idx);
        else if (act === 'exif') {
          var box = card.querySelector('.aimg-exif');
          var open = box.style.display === 'none';
          box.style.display = open ? '' : 'none';
          btn.classList.toggle('active', open);
        } else if (act === 'preview-enc') {
          previewEncryptedImage(idx, card);
        }
      });
    });

    var srcInput = card.querySelector('.aimg-src-input');
    if (srcInput) srcInput.addEventListener('change', function () {
      var oldVal = st.images[idx].src || '';
      var val = srcInput.value.trim();
      if (!val) { srcInput.value = oldVal; return; }
      if (val === oldVal) return;
      st.images[idx].src = val;
      delete st.images[idx].thumb;
      var coverEl = q('albumCover');
      if (coverEl && coverEl.value === oldVal) coverEl.value = val;
      markDirty();
      renderImages();
    });

    var alt = card.querySelector('.aimg-alt');
    if (alt) alt.addEventListener('input', function () {
      st.images[idx].alt = alt.value;
      markDirty();
    });

    var liveInput = card.querySelector('.aimg-live');
    if (liveInput) liveInput.addEventListener('input', function () {
      var v = liveInput.value.trim();
      if (v) st.images[idx].live = v; else delete st.images[idx].live;
      markDirty();
    });

    var exifBox = card.querySelector('.aimg-exif');
    if (exifBox) exifBox.addEventListener('input', function (ev) {
      var f = ev.target.dataset.exif;
      if (!f) return;
      var exif = st.images[idx].exif || {};
      if (ev.target.value.trim()) exif[f] = ev.target.value.trim();
      else delete exif[f];
      if (Object.keys(exif).length) st.images[idx].exif = exif;
      else delete st.images[idx].exif;
      markDirty();
    });

    card.addEventListener('dragstart', function (ev) {
      ev.dataTransfer.setData('text/plain', String(idx));
      card.classList.add('dragging');
    });
    card.addEventListener('dragend', function () { card.classList.remove('dragging'); });
    card.addEventListener('dragover', function (ev) { ev.preventDefault(); card.classList.add('dragover'); });
    card.addEventListener('dragleave', function () { card.classList.remove('dragover'); });
    card.addEventListener('drop', function (ev) {
      ev.preventDefault();
      card.classList.remove('dragover');
      var from = Number(ev.dataTransfer.getData('text/plain'));
      if (isNaN(from) || from === idx) return;
      var moved = st.images.splice(from, 1)[0];
      st.images.splice(idx, 0, moved);
      markDirty();
      renderImages();
    });
  });
}

  function exifInputs(idx, exif) {
    var fields = [['camera', '相机'], ['lens', '镜头'], ['focal', '焦距'], ['aperture', '光圈'], ['shutter', '快门'], ['iso', 'ISO'], ['date', '拍摄时间']];
    return fields.map(function (f) {
      return '<label class="aimg-exif-row"><span>' + f[1] + '</span><input data-exif="' + f[0] + '" value="' + esc(exif[f[0]] || '') + '" placeholder="' + f[1] + '"></label>';
    }).join('');
  }

  function swapImage(a, b) {
    var t = st.images[a];
    st.images[a] = st.images[b];
    st.images[b] = t;
    markDirty();
    renderImages();
  }

  function setCover(idx) {
    var src = st.images[idx].src;
    q('albumCover').value = src;
    markDirty();
    renderImages();
    toast('已设为封面');
  }

  function removeImage(idx) {
    var removed = st.images[idx];
    var path = removed && panPathOf(removed.src);
    if (path && st.pendingDeletes.indexOf(path) < 0) st.pendingDeletes.push(path);
    st.images.splice(idx, 1);
    markDirty();
    renderImages();
  }

  async function previewEncryptedImage(idx, card) {
    var img = st.images[idx];
    var box = card.querySelector('.aimg-thumb');
    if (!st.key) {
      try { await ensureKey(); } catch (e) { toast('需要先输入密码解锁', true); return; }
    }
    box.innerHTML = '<div class="aimg-loading"><i class="fas fa-spinner fa-spin"></i></div>';
    try {
      var bytes = await fetchBytes(img.src);
      var raw = await C.decryptImageBytes(bytes.buffer, img.iv, st.key);
      var blob = new Blob([raw]);
      var url = URL.createObjectURL(blob);
      box.innerHTML = '<img src="' + url + '" alt="">';
    } catch (e) {
      box.innerHTML = '<div class="aimg-locked"><i class="fas fa-triangle-exclamation"></i><span>解密失败</span></div>';
      toast('解密失败：' + e.message, true);
    }
  }

  // ===== 上传 =====
  async function compressImage(file) {
    var type = (file.type || '').toLowerCase();
    if (type === 'image/gif') {
      return { bytes: new Uint8Array(await file.arrayBuffer()), ext: 'gif' };
    }
    var bitmap = null;
    try { bitmap = await createImageBitmap(file); } catch (e) { bitmap = null; }
    if (!bitmap) {
      return { bytes: new Uint8Array(await file.arrayBuffer()), ext: extOfName(file.name, 'jpg') };
    }
    // 依次尝试 2400 / 2000 / 1600，直到压到上限以内
    var attempts = [[2400, 0.86], [2000, 0.78], [1600, 0.7]];
    var last = null;
    for (var a = 0; a < attempts.length; a++) {
      var max = attempts[a][0], quality = attempts[a][1];
      var w = bitmap.width, h = bitmap.height;
      if (w > max || h > max) {
        var r = Math.min(max / w, max / h);
        w = Math.round(w * r);
        h = Math.round(h * r);
      }
      var canvas = document.createElement('canvas');
      canvas.width = w; canvas.height = h;
      canvas.getContext('2d').drawImage(bitmap, 0, 0, w, h);
      var blob = await new Promise(function (res) { canvas.toBlob(res, 'image/jpeg', quality); });
      if (!blob) continue;
      last = new Uint8Array(await blob.arrayBuffer());
      if (last.length <= MAX_UPLOAD_MB * 1024 * 1024) break;
    }
    if (!last) throw new Error('图片压缩失败');
    return { bytes: last, ext: 'jpg' };
  }

  async function uploadBytes(bytes, ext) {
    if (bytes.length > MAX_UPLOAD_MB * 1024 * 1024) {
      throw new Error('单张超过 ' + MAX_UPLOAD_MB + 'MB，请先压缩');
    }
    var res = await K.api.call('album-upload', {
      method: 'POST',
      body: JSON.stringify({ albumId: st.id, ext: ext, data: bytesToBase64(bytes) })
    });
    var data = await res.json().catch(function () { return {}; });
    if (!res.ok) throw new Error(data.error || ('上传失败 HTTP ' + res.status));
    return { url: data.url, path: data.path, sha: data.sha };
  }

  // 把一批 blob 合成一条 commit（可附带删除旧文件）
  async function commitUploads(adds, deletes, message) {
    if ((!adds || !adds.length) && (!deletes || !deletes.length)) return null;
    var res = await K.api.call('album-commit', {
      method: 'POST',
      body: JSON.stringify({ files: adds || [], deletes: deletes || [], message: message || '' })
    });
    var data = await res.json().catch(function () { return {}; });
    if (!res.ok) throw new Error(data.error || ('提交失败 HTTP ' + res.status));
    return data;
  }

  // 从 CDN 链接反推 pan 仓库内的路径（不是 pan 的链接返回空）
  function panPathOf(src) {
    var m = /^https?:\/\/cdn\.jsdelivr\.net\/gh\/cuizihang1145\/pan@[^/]+\/(.+)$/i.exec(src || '');
    return m ? m[1] : '';
  }

  async function readExif(file) {
    if (!window.exifr || !window.exifr.parse) return null;
    try {
      var raw = await window.exifr.parse(file, { pick: ['Make', 'Model', 'LensModel', 'FocalLength', 'FNumber', 'ExposureTime', 'ISO', 'DateTimeOriginal'] });
      if (!raw) return null;
      var out = {};
      var cam = [raw.Make, raw.Model].filter(Boolean).join(' ').trim();
      if (cam) out.camera = cam;
      if (raw.LensModel) out.lens = String(raw.LensModel);
      if (raw.FocalLength) out.focal = Number(raw.FocalLength).toFixed(0) + 'mm';
      if (raw.FNumber) out.aperture = 'f/' + Number(raw.FNumber).toFixed(1);
      if (raw.ExposureTime) out.shutter = Number(raw.ExposureTime) >= 1 ? Number(raw.ExposureTime).toFixed(1) + 's' : '1/' + Math.round(1 / Number(raw.ExposureTime)) + 's';
      if (raw.ISO) out.iso = String(raw.ISO);
      if (raw.DateTimeOriginal) {
        var d = new Date(raw.DateTimeOriginal);
        if (!isNaN(d.getTime())) out.date = d.toISOString().slice(0, 10);
      }
      return Object.keys(out).length ? out : null;
    } catch (e) { return null; }
  }

  function setProgress(text) {
    var p = q('albumUploadStatus');
    if (p) p.textContent = text || '';
  }

  async function handleFiles(files) {
    var list = Array.prototype.slice.call(files).filter(function (f) { return /^image\//.test(f.type); });
    if (!list.length) { toast('没有可上传的图片', true); return; }
    var encrypted = q('albumEncrypted').checked;
    if (encrypted) {
      var pwd = q('albumPassword').value.trim() || st.password;
      if (!pwd) { toast('加密相册要先填密码', true); return; }
      try { await ensureKey(); } catch (e) { toast(e.message, true); return; }
    }
    var done = 0, failed = 0;
    var batch = [], addedItems = [];
    for (var i = 0; i < list.length; i++) {
      setProgress('上传中 ' + (i + 1) + '/' + list.length + ' …');
      try {
        var file = list[i];
        var exif = encrypted ? null : await readExif(file);
        var packed, up, item;
        if (encrypted) {
          // 压缩后再加密：既控制体积，也顺手去掉原始 EXIF
          var packedEnc = await compressImage(file);
          var enc = await C.encryptImageBytes(packedEnc.bytes.buffer, st.key);
          up = await uploadBytes(enc.bytes, 'enc');
          item = { src: up.url, iv: enc.iv, alt: file.name.replace(/\.[^.]+$/, '') };
        } else {
          packed = await compressImage(file);
          up = await uploadBytes(packed.bytes, packed.ext);
          item = { src: up.url, alt: file.name.replace(/\.[^.]+$/, '') };
          if (exif) item.exif = exif;
        }
        batch.push({ path: up.path, sha: up.sha });
        st.images.push(item);
        addedItems.push(item);
        done++;
        markDirty();
        renderImages();
      } catch (e) {
        failed++;
        toast('第 ' + (i + 1) + ' 张失败：' + e.message, true);
      }
    }
    if (batch.length) {
      setProgress('提交中（' + batch.length + ' 张合并为 1 条提交）…');
      try {
        await commitUploads(batch, [], '上传相册图片 ' + batch.length + ' 张');
      } catch (e) {
        st.images = st.images.filter(function (it) { return addedItems.indexOf(it) < 0; });
        renderImages();
        toast('提交失败，本批图片已撤回：' + e.message, true);
        done = 0;
      }
    }
    setProgress(failed ? ('完成 ' + done + ' 张，失败 ' + failed + ' 张') : ('已上传 ' + done + ' 张'));
    setTimeout(function () { setProgress(''); }, 4000);
  }

  A.addByUrl = function () {
    var url = (q('albumUrlInput').value || '').trim();
    if (!url) { toast('请填写图片地址', true); return; }
    if (!/^(https?:)?\/\//.test(url)) { toast('请填写完整 URL（http/https）', true); return; }
    if (q('albumEncrypted').checked) {
      toast('加密相册不能直接加外链，请上传图片（会加密后存到 pan 仓库）', true);
      return;
    }
    st.images.push({ src: url, alt: '' });
    q('albumUrlInput').value = '';
    markDirty();
    renderImages();
  };

  // ===== 加密开关 / 改密码（需要重加密图片）=====
  async function reencryptImagesTo(targetKeyOrNull, oldKey) {
    // targetKeyOrNull 为 null 表示改成公开（解密后重新上传明文）；oldKey 用于解密现有密文
    var total = st.images.length;
    st.batchAdds = [];
    st.batchDeletes = [];
    for (var i = 0; i < total; i++) {
      var img = st.images[i];
      setProgress('处理图片 ' + (i + 1) + '/' + total + ' …');
      var bytes;
      try {
        bytes = await fetchBytes(img.src);
      } catch (e) {
        throw new Error('第 ' + (i + 1) + ' 张图片读取失败（外链可能不允许跨域）：' + img.src);
      }
      var oldPath = panPathOf(img.src);
      if (img.iv) {
        if (!oldKey) throw new Error('需要先解锁才能处理加密图片');
        var raw = await C.decryptImageBytes(bytes.buffer, img.iv, oldKey);
        if (targetKeyOrNull) {
          var re = await C.encryptImageBytes(raw, targetKeyOrNull);
          var upRe = await uploadBytes(re.bytes, 'enc');
          if (oldPath) st.batchDeletes.push(oldPath);
          st.batchAdds.push({ path: upRe.path, sha: upRe.sha });
          img.src = upRe.url;
          img.iv = re.iv;
        } else {
          var ext = extOfUrl(img.src, 'jpg');
          var upPlain = await uploadBytes(new Uint8Array(raw), ext === 'enc' ? 'jpg' : ext);
          if (oldPath) st.batchDeletes.push(oldPath);
          st.batchAdds.push({ path: upPlain.path, sha: upPlain.sha });
          img.src = upPlain.url;
          delete img.iv;
          delete img.thumb;
        }
      } else {
        if (!targetKeyOrNull) continue;
        var enc = await C.encryptImageBytes(bytes.buffer, targetKeyOrNull);
        var upEnc = await uploadBytes(enc.bytes, 'enc');
        st.batchAdds.push({ path: upEnc.path, sha: upEnc.sha });
        img.src = upEnc.url;
        img.iv = enc.iv;
        delete img.thumb;
      }
    }
    setProgress('');
  }

  // ===== 保存 =====
  A.save = async function () {
    var f = readForm();
    if (!st.isNew && !/^[A-Za-z0-9_-]{1,64}$/.test(f.id)) {
      toast('相册 id 只能用字母、数字、下划线、短横线', true);
      return;
    }
    if (st.isNew && !/^[A-Za-z0-9_-]{1,64}$/.test(f.id)) {
      toast('相册 id 只能用字母、数字、下划线、短横线', true);
      return;
    }
    if (!f.title) { toast('标题不能为空', true); return; }
    var btn = q('albumSaveBtn');
    if (btn) btn.disabled = true;
    try {
      var body = {
        id: f.id, title: f.title, user: f.user || 'ks', order: f.order,
        encrypted: f.encrypted, delete: st.original ? st.original.delete === true : false
      };

      var wasEncrypted = st.original && st.original.encrypted === true;

      if (f.encrypted) {
        var selected = f.encParts || [];
        if (!selected.length) throw new Error('至少勾选一个要加密的部分');
        var pwd = q('albumPassword').value.trim() || st.password;
        var unified = pwd;
        if (!unified && st.parts) {
          var first = Object.keys(st.parts)[0];
          unified = C.getPartPassword('album', f.id, first) || '';
        }
        if (st.locked && !unified) {
          body.salt = st.salt; body.iv = st.iv; body.payload = st.payload;
          body.encParts = st.parts; body.encMode = (q('albumEncMode') && q('albumEncMode').value) || 'same';
          toast('仅保存了未加密部分（加密部分未解锁）');
        } else {
          if (!unified) throw new Error('加密相册必须设置密码');
          var passwords = null;
          if (f.encMode === 'independent') {
            passwords = {};
            selected.forEach(function (part) {
              var inp = document.querySelector('[data-album-part-pwd="' + part + '"]');
              passwords[part] = (inp && inp.value.trim()) ? inp.value.trim() : unified;
            });
          }
          var imagesSelected = selected.indexOf('images') >= 0;
          var wasImagesEncrypted = !!(st.parts && st.parts.images) || (!!st.salt && !!(st.original && st.original.payload));
          if (imagesSelected) {
            if (st.parts && st.parts.images && st.parts.images.salt) st.salt = st.parts.images.salt;
            if (!st.salt) st.salt = C.bufToBase64(crypto.getRandomValues(new Uint8Array(16)));
            var imgPwd = passwords ? passwords.images : unified;
            var newKey = await C.importAlbumKey(imgPwd, st.salt);
            if (!wasImagesEncrypted || imgPwd !== st.password || !st.key) {
              setProgress('准备加密图片…');
              await reencryptImagesTo(newKey, st.key || newKey);
            }
            st.key = newKey;
          } else if (wasImagesEncrypted && st.key) {
            setProgress('准备解密图片…');
            await reencryptImagesTo(null, st.key);
            st.key = null;
          }
          st.images.forEach(function (it) { delete it.live; });
          var values = {};
          if (imagesSelected) values.images = st.images;
          if (selected.indexOf('meta') >= 0) {
            values.meta = { desc: f.desc, tags: f.tags, date: f.date, location: f.location };
          }
          if (selected.indexOf('cover') >= 0 && f.cover) values.cover = f.cover;
          if (selected.indexOf('title') >= 0) values.title = f.title;
          var res = await C.encryptParts(values, f.encMode === 'independent' ? passwords : unified);
          body.encrypted = true;
          body.encParts = res.parts;
          body.encMode = res.independent ? 'independent' : 'same';
          if (res.parts.images) {
            body.salt = res.parts.images.salt;
          } else {
            body.images = st.images;
          }
          if (!res.parts.meta) {
            body.desc = f.desc; body.date = f.date; body.location = f.location; body.tags = f.tags;
          }
          if (!res.parts.cover && f.cover) body.cover = f.cover;
          if (res.parts.title) body.title = '🔒 已加密';
          if (f.encMode === 'independent') {
            selected.forEach(function (part) { C.savePartPassword('album', f.id, part, passwords[part]); });
          } else {
            C.saveAlbumPassword(f.id, unified);
          }
          st.password = unified;
          st.parts = res.parts;
        }
      } else {
        if (wasEncrypted && !st.key) throw new Error('这个相册原来是加密的，请先解锁再取消加密');
        if (wasEncrypted && st.key) {
          setProgress('准备解密图片…');
          await reencryptImagesTo(null, st.key);
          st.key = null;
        }
        body.desc = f.desc;
        body.date = f.date;
        body.location = f.location;
        body.tags = f.tags;
        body.images = st.images;
        if (f.cover) body.cover = f.cover;
      }

      // 1) 先提交新增的图片（失败则整个保存中止，相册数据不动）
      var pendingAdds = st.batchAdds || [];
      var pendingDels = (st.batchDeletes || []).concat(st.pendingDeletes || []);
      if (pendingAdds.length) {
        setProgress('提交新增图片（' + pendingAdds.length + ' 张）…');
        try {
          await commitUploads(pendingAdds, [], '相册「' + (f.title || f.id) + '」新增图片');
          st.batchAdds = [];
        } catch (e) {
          throw new Error('图片提交失败（相册数据未改动）：' + e.message);
        }
      }

      setProgress('保存中…');
      var res = await K.api.call('albums', {
        method: st.isNew ? 'POST' : 'PUT',
        body: JSON.stringify(body)
      });
      var data = await res.json().catch(function () { return {}; });
      if (!res.ok) throw new Error(data.error || ('保存失败 HTTP ' + res.status));
      toast(st.isNew ? '已创建相册' : '已保存');
      // 2) 相册数据写成功后再清理被替换/删除的旧文件（失败只提示，不回滚数据）
      if (pendingDels.length) {
        try {
          await commitUploads([], pendingDels, '相册「' + (f.title || f.id) + '」清理旧文件');
        } catch (e) {
          toast('旧文件清理失败（不影响相册）：' + e.message, true);
        }
      }
      st.batchDeletes = [];
      st.pendingDeletes = [];
      st.isNew = false;
      st.original = JSON.parse(JSON.stringify(data.album || body));
      clearDirty();
      await A.load();
      A.open(f.id);
    } catch (e) {
      toast(e.message || '保存失败', true);
    } finally {
      setProgress('');
      if (btn) btn.disabled = false;
    }
  };

  A.remove = function (hard) {
    if (!st.id || st.isNew) return;
    var deleted = st.original && st.original.delete === true;
    var isHard = hard === true;
    var title = isHard ? '硬删除相册' : (deleted ? '恢复相册' : '删除相册');
    var desc = isHard
      ? '这会从 albums.json 里彻底移除「' + esc(st.original.title) + '」，不可恢复。'
      : (deleted ? '恢复后相册会重新出现在相册页。' : '相册会被标记为删除，不会出现在相册页（可恢复）。');
    K.ui.modal('<i class="fas fa-trash"></i>', title, desc, isHard ? '确认硬删' : '确认', 'btn-confirm').then(async function (ok) {
      if (!ok) return;
      try {
        var res = await K.api.call('albums', {
          method: 'DELETE',
          body: JSON.stringify(isHard ? { id: st.id, hard: true } : { id: st.id, restore: deleted })
        });
        var data = await res.json().catch(function () { return {}; });
        if (!res.ok) throw new Error(data.error || '操作失败');
        toast(data.message || '已处理');
        st.dirty = false;
        st.id = null;
        st.original = null;
        if (el.body) el.body.style.display = 'none';
        if (el.empty) el.empty.style.display = '';
        await A.load();
      } catch (e) { toast(e.message, true); }
    });
  };

  A.duplicate = async function () {
    if (!st.id || st.isNew) return;
    try {
      var src = st.original || {};
      var base = src.id + '_copy';
      var n = 1;
      while (st.all.some(function (a) { return a.id === base + (n > 1 ? n : ''); })) n++;
      var newId = base + (n > 1 ? n : '');
      if (src.encrypted === true) {
        toast('加密相册不支持复制（需要重新加密图片）', true);
        return;
      }
      var body = {
        id: newId,
        title: (src.title || '相册') + ' 副本',
        user: src.user || 'ks',
        order: Number(src.order) || 0,
        encrypted: false,
        desc: src.desc || '',
        date: src.date || '',
        location: src.location || '',
        tags: (src.tags || []).slice(),
        cover: src.cover || '',
        images: (src.images || []).slice(),
        delete: false
      };
      var res = await K.api.call('albums', { method: 'POST', body: JSON.stringify(body) });
      var data = await res.json().catch(function () { return {}; });
      if (!res.ok) throw new Error(data.error || '复制失败');
      toast('已复制为 ' + newId);
      await A.load();
      A.open(newId);
    } catch (e) { toast(e.message, true); }
  };

  A.preview = function () {
    if (!st.id) return;
    window.open(SITE + '/album.html#album=' + encodeURIComponent(st.id), '_blank');
  };

  A.exportJson = function () {
    var blob = new Blob([JSON.stringify({ albums: st.all }, null, 2)], { type: 'application/json' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'albums-' + new Date().toISOString().slice(0, 10) + '.json';
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  };

  A.importJson = function (file) {
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var data = JSON.parse(String(reader.result));
        var list = Array.isArray(data) ? data : data.albums;
        if (!Array.isArray(list)) throw new Error('文件里没有 albums 数组');
        K.ui.modal('<i class="fas fa-file-import"></i>', '导入相册数据', '将用文件里的 ' + list.length + ' 个相册**整份替换**现有数据，确定？', '确认导入', 'btn-confirm').then(async function (ok) {
          if (!ok) return;
          var res = await K.api.call('albums', { method: 'PUT', body: JSON.stringify({ replaceAll: true, albums: list }) });
          var r = await res.json().catch(function () { return {}; });
          if (!res.ok) throw new Error(r.error || '导入失败');
          toast(r.message || '已导入');
          await A.load();
        });
      } catch (e) { toast('导入失败：' + e.message, true); }
    };
    reader.readAsText(file);
  };

  // ===== 描述预览 =====
  function updateDescPreview() {
    var box = q('albumDescPreview');
    var src = q('albumDesc');
    if (!box || !src) return;
    if (box.style.display === 'none') return;
    var md = src.value || '';
    if (window.KSMarkdown && window.KSMarkdown.renderMarkdown) {
      box.innerHTML = window.KSMarkdown.renderMarkdown(md, { html: false });
    } else {
      box.textContent = md;
    }
  }

  // ===== 初始化 =====
  A.init = function () {
    el.empty = q('albumEmpty');
    el.body = q('albumEditorBody');
    el.idInput = q('albumId');
    el.delBtn = q('albumDeleteBtn');
    el.dupBtn = q('albumDupBtn');
    el.previewBtn = q('albumPreviewBtn');
    el.hardBtn = q('albumHardDeleteBtn');

    var bind = function (id, ev, fn) {
      var n = q(id);
      if (n) n.addEventListener(ev, fn);
    };
    bind('albumNewBtn', 'click', A.create);
    bind('albumRefreshBtn', 'click', function () { A.load().then(function () { toast('已刷新'); }); });
    bind('albumSearch', 'input', function () { st.search = this.value; A.renderList(); });
    bind('albumExportBtn', 'click', A.exportJson);
    bind('albumImportInput', 'change', function () { A.importJson(this.files[0]); this.value = ''; });
    bind('albumSaveBtn', 'click', A.save);
    bind('albumDeleteBtn', 'click', function () { A.remove(false); });
    bind('albumHardDeleteBtn', 'click', function () { A.remove(true); });
    bind('albumDupBtn', 'click', A.duplicate);
    bind('albumPreviewBtn', 'click', A.preview);
    bind('albumUnlockBtn', 'click', function () { A.unlock(false).catch(function () {}); });
    bind('albumAddUrlBtn', 'click', A.addByUrl);
    bind('albumPwdToggle', 'click', function () {
      var inp = q('albumPassword');
      if (!inp) return;
      inp.type = inp.type === 'password' ? 'text' : 'password';
      this.innerHTML = inp.type === 'password' ? '<i class="fas fa-eye"></i>' : '<i class="fas fa-eye-slash"></i>';
    });
    bind('albumDescPreviewBtn', 'click', function () {
      var box = q('albumDescPreview');
      if (!box) return;
      var show = box.style.display === 'none';
      box.style.display = show ? '' : 'none';
      this.classList.toggle('active', show);
      if (show) updateDescPreview();
    });
    bind('albumUploadBtn', 'click', function () { q('albumUploadInput').click(); });
    bind('albumUploadInput', 'change', function () { handleFiles(this.files); this.value = ''; });
    bind('albumEncrypted', 'change', function () {
      var on = this.checked;
      q('albumPwdRow').style.display = on ? '' : 'none';
      if (on) setEncHint(st.original && st.original.encrypted === true ? '已加密相册：改密码会重新加密所有图片' : '保存时会加密正文并逐张加密图片');
      else if (st.original && st.original.encrypted === true) setEncHint('取消加密会解密所有图片并重新上传明文，比较慢');
      else setEncHint('');
      markDirty();
    });
    bind('albumDatePicker', 'change', function () { q('albumDate').value = this.value; markDirty(); });
    bind('albumCover', 'input', function () { markDirty(); });

    var editor = q('albumEditorBody');
    if (editor) {
      editor.addEventListener('input', function (ev) {
        if (ev.target && ev.target.id === 'albumDesc') updateDescPreview();
        markDirty();
      });
    }

    var filters = q('albumFilters');
    if (filters) {
      filters.addEventListener('click', function (ev) {
        var b = ev.target.closest('.filter-btn');
        if (!b) return;
        filters.querySelectorAll('.filter-btn').forEach(function (x) { x.classList.remove('active'); });
        b.classList.add('active');
        st.filter = b.dataset.afilter;
        A.renderList();
      });
    }

    document.addEventListener('keydown', function (ev) {
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's') {
        var tab = q('tabAlbums');
        if (tab && tab.classList.contains('active')) {
          ev.preventDefault();
          A.save();
        }
      }
    });

    window.addEventListener('beforeunload', function (ev) {
      if (st.dirty) { ev.preventDefault(); ev.returnValue = ''; }
    });

    // 拖拽文件到图片区
    var grid = q('albumImagesGrid');
    if (grid) {
      ['dragenter', 'dragover'].forEach(function (t) {
        grid.addEventListener(t, function (ev) { ev.preventDefault(); grid.classList.add('drag-file'); });
      });
      ['dragleave', 'drop'].forEach(function (t) {
        grid.addEventListener(t, function () { grid.classList.remove('drag-file'); });
      });
      grid.addEventListener('drop', function (ev) {
        ev.preventDefault();
        if (ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files.length) handleFiles(ev.dataTransfer.files);
      });
    }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', A.init);
  else A.init();

  // 角标数量：进后台就静默拉一次
  A.load().catch(function () {});

A.syncEncUI = function () {
  var encEl = q('albumEncrypted');
  var modeEl = q('albumEncMode');
  var on = !!(encEl && encEl.checked);
  var partsRow = q('albumEncPartsRow');
  var pwdRow = q('albumPwdRow');
  var indepRow = q('albumEncIndependentRow');
  if (partsRow) partsRow.style.display = on ? '' : 'none';
  if (pwdRow) pwdRow.style.display = on ? '' : 'none';
  if (indepRow) indepRow.style.display = (on && modeEl && modeEl.value === 'independent') ? '' : 'none';
  var showIndep = !!(on && modeEl && modeEl.value === 'independent');
  document.querySelectorAll('[data-album-part-pwd]').forEach(function (inp) {
    var part = inp.getAttribute('data-album-part-pwd');
    var cb = document.querySelector('.album-enc-part[data-part="' + part + '"]');
    var label = inp.parentNode;
    if (label) label.style.display = (showIndep && cb && cb.checked) ? '' : 'none';
  });
};
(function () {
  var a = q('albumEncrypted');
  var b = q('albumEncMode');
  if (a) a.addEventListener('change', function () { A.syncEncUI(); });
  if (b) b.addEventListener('change', function () { A.syncEncUI(); });
  document.querySelectorAll('.album-enc-part').forEach(function (cb) {
    cb.addEventListener('change', function () { A.syncEncUI(); });
  });
  A.syncEncUI();
})();
})();
