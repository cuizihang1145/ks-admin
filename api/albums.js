import { readFile, writeFile, checkAuth } from './utils.js';

const MAIN_REPO = 'cuizihang1145/cuizihang1145.github.io';
const ALBUMS_PATH = 'albums/albums.json';
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const EXIF_KEYS = ['camera', 'lens', 'focal', 'aperture', 'shutter', 'iso', 'date'];

function str(v, max = 2000) {
  return typeof v === 'string' ? v.slice(0, max) : '';
}

// 图片项清洗：加密相册的图片必须带 iv；exif 只保留白名单字段
function cleanImage(img, isEnc) {
  if (!img || typeof img !== 'object') return null;
  const src = str(img.src, 1200).trim();
  if (!src) return null;
  const out = { src };
  if (typeof img.alt === 'string' && img.alt) out.alt = str(img.alt, 300);
  if (typeof img.thumb === 'string' && img.thumb) out.thumb = str(img.thumb, 1200);
  // Live 图：封面是静态图，live 是视频地址（album.html 只对公开相册启用）
  if (!isEnc && typeof img.live === 'string' && img.live.trim()) out.live = str(img.live, 1200).trim();
  if (isEnc) {
    const iv = str(img.iv, 120).trim();
    if (!iv) return null;
    out.iv = iv;
  }
  if (img.exif && typeof img.exif === 'object') {
    const exif = {};
    for (const k of EXIF_KEYS) {
      if (typeof img.exif[k] === 'string' && img.exif[k]) exif[k] = str(img.exif[k], 200);
    }
    if (Object.keys(exif).length) out.exif = exif;
  }
  return out;
}


function cleanEncParts(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const out = {};
  const allowed = ['images', 'meta', 'cover', 'title'];
  for (const k of allowed) {
    const e = v[k];
    if (!e || typeof e !== 'object') continue;
    const salt = str(e.salt, 400).trim();
    const iv = str(e.iv, 400).trim();
    const payload = str(e.payload, 8000000).trim();
    if (!salt || !iv || !payload) continue;
    out[k] = { v: e.v, alg: e.alg, iter: e.iter, salt, iv, payload };
  }
  return Object.keys(out).length ? out : null;
}

function cleanAlbum(input) {
  if (!input || typeof input !== 'object') throw new Error('数据格式错误');
  const id = str(input.id, 64).trim();
  if (!ID_RE.test(id)) throw new Error('相册 id 只能用字母、数字、下划线、短横线（1-64 位）');
  const title = str(input.title, 200).trim();
  if (!title) throw new Error('标题不能为空');

  const album = { id, title };
  album.user = str(input.user, 64).trim() || 'ks';
  album.order = Number.isFinite(Number(input.order)) ? Number(input.order) : 0;

  if (input.encrypted === true) {
    const parts = cleanEncParts(input.encParts);
    if (parts) {
      album.encrypted = true;
      album.encParts = parts;
      album.encMode = input.encMode === 'independent' ? 'independent' : 'same';
      // 未加密的部分保持在顶层明文；已加密的部分不写明文
      if (!parts.meta) {
        album.desc = str(input.desc, 40000);
        const date = str(input.date, 32).trim();
        if (date) album.date = date;
        const location = str(input.location, 120).trim();
        if (location) album.location = location;
        if (Array.isArray(input.tags)) {
          album.tags = input.tags.map(t => str(t, 40).trim()).filter(Boolean).slice(0, 30);
        }
      }
      if (!parts.cover && typeof input.cover === 'string' && input.cover.trim()) {
        album.cover = str(input.cover, 1200).trim();
      }
      if (!parts.images) {
        album.images = Array.isArray(input.images)
          ? input.images.map(i => cleanImage(i, false)).filter(Boolean).slice(0, 600)
          : [];
      }
    } else {
      const salt = str(input.salt, 400).trim();
      const iv = str(input.iv, 400).trim();
      const payload = str(input.payload, 8000000).trim();
      if (!salt || !iv || !payload) throw new Error('加密相册缺少 salt / iv / payload');
      album.encrypted = true;
      album.salt = salt;
      album.iv = iv;
      album.payload = payload;
    }
  } else {
    album.encrypted = false;
    album.desc = str(input.desc, 40000);
    const date = str(input.date, 32).trim();
    if (date) album.date = date;
    const location = str(input.location, 120).trim();
    if (location) album.location = location;
    if (Array.isArray(input.tags)) {
      album.tags = input.tags.map(t => str(t, 40).trim()).filter(Boolean).slice(0, 30);
    }
    if (typeof input.cover === 'string' && input.cover.trim()) {
      album.cover = str(input.cover, 1200).trim();
    }
    album.images = Array.isArray(input.images)
      ? input.images.map(i => cleanImage(i, false)).filter(Boolean).slice(0, 600)
      : [];
  }

  album.delete = input.delete === true;
  return album;
}

export default async function handler(req, res) {
  try {
    // ===== CSRF 防护：校验 Referer =====
    const referer = req.headers.referer || '';
    const allowedDomains = ['admin.cuizi.top', 'cuizi.top', 'localhost'];
    let isAllowed = false;
    for (const domain of allowedDomains) {
      if (referer.includes(domain)) {
        isAllowed = true;
        break;
      }
    }
    if (!isAllowed) {
      return res.status(403).json({ error: '请求来源不合法' });
    }

    if (!checkAuth(req)) {
      return res.status(401).json({ error: '密码错误' });
    }

    const result = await readFile(MAIN_REPO, ALBUMS_PATH);
    const store = result.data;
    const sha = result.sha;
    if (!Array.isArray(store.albums)) store.albums = [];

    // ===== GET =====
    if (req.method === 'GET') {
      return res.status(200).json({ albums: store.albums });
    }

    // ===== POST（新建） =====
    if (req.method === 'POST') {
      const album = cleanAlbum(req.body);
      if (store.albums.some(a => a.id === album.id)) {
        return res.status(400).json({ error: '相册 id 已存在：' + album.id });
      }
      album.delete = false;
      store.albums.push(album);
      await writeFile(MAIN_REPO, ALBUMS_PATH, store, sha, `新建相册：${album.title}`);
      return res.status(200).json({ success: true, message: '已创建', album });
    }

    // ===== PUT（批量导入，整份替换） =====
    if (req.method === 'PUT' && req.body && req.body.replaceAll === true) {
      if (!Array.isArray(req.body.albums)) {
        return res.status(400).json({ error: 'albums 必须是数组' });
      }
      const cleaned = [];
      const seen = new Set();
      for (const item of req.body.albums) {
        const album = cleanAlbum(item);
        if (seen.has(album.id)) throw new Error('导入数据存在重复 id：' + album.id);
        seen.add(album.id);
        cleaned.push(album);
      }
      store.albums = cleaned;
      await writeFile(MAIN_REPO, ALBUMS_PATH, store, sha, `导入相册数据（${cleaned.length} 个）`);
      return res.status(200).json({ success: true, message: '已导入 ' + cleaned.length + ' 个相册', total: cleaned.length });
    }

    // ===== PUT（整体替换某相册） =====
    if (req.method === 'PUT') {
      const album = cleanAlbum(req.body);
      const idx = store.albums.findIndex(a => a.id === album.id);
      if (idx < 0) {
        return res.status(404).json({ error: '相册不存在：' + album.id });
      }
      store.albums[idx] = album;
      await writeFile(MAIN_REPO, ALBUMS_PATH, store, sha, `编辑相册：${album.title}`);
      return res.status(200).json({ success: true, message: '已保存', album });
    }

    // ===== DELETE（软删 / 恢复 / 硬删） =====
    if (req.method === 'DELETE') {
      const id = str(req.body && req.body.id, 64).trim();
      const idx = store.albums.findIndex(a => a.id === id);
      if (idx < 0) {
        return res.status(404).json({ error: '相册不存在：' + id });
      }
      if (req.body && req.body.hard === true) {
        const removed = store.albums[idx];
        store.albums.splice(idx, 1);
        await writeFile(MAIN_REPO, ALBUMS_PATH, store, sha, `硬删除相册：${removed.title || id}`);
        return res.status(200).json({ success: true, message: '已硬删除' });
      }
      store.albums[idx].delete = !(req.body && req.body.restore === true);
      const msg = store.albums[idx].delete ? '删除相册' : '恢复相册';
      await writeFile(MAIN_REPO, ALBUMS_PATH, store, sha, `${msg}：${store.albums[idx].title || id}`);
      return res.status(200).json({ success: true, message: msg + '成功', delete: store.albums[idx].delete === true });
    }

    return res.status(405).json({ error: '方法不允许' });
  } catch (error) {
    console.error('Albums API 错误:', error.message);
    return res.status(500).json({ error: error.message });
  }
}
