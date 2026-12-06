import { writeBlob, checkAuth } from './utils.js';

const PAN_REPO = 'cuizihang1145/pan';
const PAN_BRANCH = 'main';
const CDN_BASE = `https://cdn.jsdelivr.net/gh/${PAN_REPO}@${PAN_BRANCH}/`;
const MAX_BYTES = 3 * 1024 * 1024; // 单文件 3MB（base64 后约 4MB，控制在 Vercel 请求体上限内）
const EXT_WHITELIST = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'enc'];

function safeId(v) {
  const id = String(v || '').replace(/[^A-Za-z0-9_-]/g, '');
  return id.slice(0, 48) || 'album';
}

export default async function handler(req, res) {
  try {
    const referer = req.headers.referer || '';
    const allowedDomains = ['admin.cuizi.top', 'cuizi.top', 'localhost'];
    let isAllowed = false;
    for (const domain of allowedDomains) {
      if (referer.includes(domain)) { isAllowed = true; break; }
    }
    if (!isAllowed) return res.status(403).json({ error: '请求来源不合法' });

    if (!checkAuth(req)) return res.status(401).json({ error: '密码错误' });

    if (req.method !== 'POST') return res.status(405).json({ error: '方法不允许' });

    const { albumId, ext, data } = req.body || {};
    const extName = String(ext || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!EXT_WHITELIST.includes(extName)) {
      return res.status(400).json({ error: '不支持的文件类型：' + extName });
    }
    if (typeof data !== 'string' || !data) {
      return res.status(400).json({ error: '缺少文件内容' });
    }
    // 允许 data 带 dataURL 前缀，统一剥掉
    const base64 = data.replace(/^data:[^;]+;base64,/, '').replace(/\s/g, '');
    if (!/^[A-Za-z0-9+/=]+$/.test(base64)) {
      return res.status(400).json({ error: '文件内容不是合法 base64' });
    }
    const bytes = Math.floor(base64.length * 3 / 4);
    if (bytes > MAX_BYTES) {
      return res.status(413).json({ error: `文件太大（${(bytes / 1048576).toFixed(1)}MB），单张上限 ${MAX_BYTES / 1048576}MB` });
    }

    const name = `${safeId(albumId)}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}.${extName}`;
    const path = `albums/${name}`;
    // 只创建 blob、不产生 commit；由 /api/album-commit 统一提交，批量上传只留一条提交记录
    const sha = await writeBlob(PAN_REPO, base64);

    return res.status(200).json({
      success: true,
      path,
      sha,
      url: CDN_BASE + path,
      size: bytes
    });
  } catch (error) {
    console.error('相册上传错误:', error.message);
    return res.status(500).json({ error: error.message });
  }
}
