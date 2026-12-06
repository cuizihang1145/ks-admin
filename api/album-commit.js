import { commitTree, checkAuth } from './utils.js';

const PAN_REPO = 'cuizihang1145/pan';
const PATH_RE = /^albums\/[A-Za-z0-9_.-]{1,120}$/;
const SHA_RE = /^[0-9a-f]{40}$/;

function cleanPath(p) {
  const path = String(p || '').trim();
  if (!PATH_RE.test(path) || path.indexOf('..') >= 0) throw new Error('非法文件路径：' + path);
  return path;
}

// 一次提交完成「新增多张图 + 删除旧文件」，避免每张图一条 commit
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

    const body = req.body || {};
    const adds = [];
    if (Array.isArray(body.files)) {
      for (const item of body.files) {
        if (!item || !item.path) continue;
        const path = cleanPath(item.path);
        const sha = String(item.sha || '').trim();
        if (!SHA_RE.test(sha)) throw new Error('非法 blob sha：' + sha);
        adds.push({ path, sha });
      }
    }
    const deletes = [];
    if (Array.isArray(body.deletes)) {
      for (const p of body.deletes) {
        if (!p) continue;
        deletes.push(cleanPath(p));
      }
    }
    if (!adds.length && !deletes.length) {
      return res.status(400).json({ error: '没有需要提交的文件' });
    }

    const message = String(body.message || '').trim() || `相册图片更新（+${adds.length} / -${deletes.length}）`;
    const result = await commitTree(PAN_REPO, { adds, deletes, message });

    return res.status(200).json({
      success: true,
      commit: result.commit,
      files: result.files,
      deletes: result.deletes
    });
  } catch (error) {
    console.error('相册提交错误:', error.message);
    return res.status(500).json({ error: error.message });
  }
}
