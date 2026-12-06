import { readFile, writeFile, checkAuth } from './utils.js';

const MAIN_REPO = 'cuizihang1145/cuizihang1145.github.io';


// 细粒度加密字段清洗：只保留白名单部分，防止超大数据写入
function cleanEncParts(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const out = {};
  const allowed = ['content', 'summary', 'cover', 'meta'];
  for (const k of allowed) {
    const e = v[k];
    if (!e || typeof e !== 'object') continue;
    const salt = typeof e.salt === 'string' ? e.salt.slice(0, 400) : '';
    const iv = typeof e.iv === 'string' ? e.iv.slice(0, 400) : '';
    const payload = typeof e.payload === 'string' ? e.payload.slice(0, 8000000) : '';
    if (!salt || !iv || !payload) continue;
    out[k] = { v: e.v, alg: e.alg, iter: e.iter, salt, iv, payload };
  }
  return Object.keys(out).length ? out : null;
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

    const result = await readFile(MAIN_REPO, 'wenzhang.json');
    const posts = result.data;
    const sha = result.sha;

    // ===== GET =====
    if (req.method === 'GET') {
      return res.status(200).json(posts);
    }

    // ===== POST（新建） =====
    if (req.method === 'POST') {
      const { title, content, tags, date, all, encrypted, enc, encParts, encMode, cover, emoji, summary } = req.body;
      // 加密文章的正文在 enc 里，content 可以为空
      if (!title || (!content && !(encrypted === true && ((enc && enc.payload) || cleanEncParts(encParts))))) {
        return res.status(400).json({ error: '标题和内容不能为空' });
      }
      const now = date || new Date().toISOString().slice(0, 10);
      const newArticle = {
        title: title.trim(),
        date: now,
        tags: tags || [],
        delete: false,
        content: content || ''
      };
      if (all !== undefined && all !== null) {
        newArticle.all = String(all);
      }
      if (typeof cover === 'string' && cover.trim()) newArticle.cover = cover.trim().slice(0, 1000);
      if (typeof emoji === 'string' && emoji.trim()) newArticle.emoji = emoji.trim().slice(0, 16);
      if (typeof summary === 'string' && summary.trim()) newArticle.summary = summary.trim().slice(0, 500);
      if (encrypted === true) {
        const parts = cleanEncParts(encParts);
        if (parts) {
          newArticle.encrypted = true;
          newArticle.encParts = parts;
          newArticle.encMode = encMode === 'independent' ? 'independent' : 'same';
          if (parts.content) newArticle.enc = parts.content;
        } else if (enc && enc.payload) {
          newArticle.encrypted = true;
          newArticle.enc = enc;
        }
      }
      posts.announcements.push(newArticle);
      await writeFile(MAIN_REPO, 'wenzhang.json', posts, sha, `发布文章：${title.trim()}`);
      return res.status(200).json({ success: true, message: '发布成功', id: posts.announcements.length - 1 });
    }

    // ===== PUT（编辑 / 硬删除） =====
    if (req.method === 'PUT') {
      const { id, title, content, tags, date, all, encrypted, enc, encParts, encMode, hardDelete, articles, items, cover, emoji, summary } = req.body;

      const targetItems = articles || items;

      // 1️⃣ 硬删除：直接替换整个数组
      if (hardDelete && targetItems) {
        await writeFile(MAIN_REPO, 'wenzhang.json', { announcements: targetItems }, sha, '硬删除文章');
        return res.status(200).json({ success: true, message: '已硬删除' });
      }

      // 2️⃣ 编辑 / 软删除
      const idx = parseInt(id);
      if (isNaN(idx) || idx < 0 || idx >= posts.announcements.length) {
        return res.status(400).json({ error: '文章不存在' });
      }

      const article = posts.announcements[idx];
      if (title !== undefined) article.title = title.trim();
      if (content !== undefined) article.content = content;
      if (tags !== undefined) article.tags = tags;
      if (date !== undefined && date) article.date = date;
      if (all !== undefined && all !== null) article.all = String(all);
      if (cover !== undefined) {
        const cv = typeof cover === 'string' ? cover.trim().slice(0, 1000) : '';
        if (cv) article.cover = cv; else delete article.cover;
      }
      if (emoji !== undefined) {
        const em = typeof emoji === 'string' ? emoji.trim().slice(0, 16) : '';
        if (em) article.emoji = em; else delete article.emoji;
      }
      if (summary !== undefined) {
        const sm = typeof summary === 'string' ? summary.trim().slice(0, 500) : '';
        if (sm) article.summary = sm; else delete article.summary;
      }
      if (encrypted === true) {
        const parts = cleanEncParts(encParts);
        if (parts) {
          article.encrypted = true;
          article.encParts = parts;
          article.encMode = encMode === 'independent' ? 'independent' : 'same';
          if (parts.content) {
            article.enc = parts.content;
          } else {
            delete article.enc;
          }
        } else if (enc && enc.payload) {
          article.encrypted = true;
          article.enc = enc;
          delete article.encParts;
          delete article.encMode;
        }
      } else if (encrypted === false) {
        delete article.encrypted;
        delete article.enc;
        delete article.encParts;
        delete article.encMode;
      }
      await writeFile(MAIN_REPO, 'wenzhang.json', posts, sha, `编辑文章：${article.title}`);
      return res.status(200).json({ success: true, message: '保存成功' });
    }

    // ===== DELETE（软删除 / 恢复） =====
    if (req.method === 'DELETE') {
      const { id, restore } = req.body;
      const idx = parseInt(id);
      if (isNaN(idx) || idx < 0 || idx >= posts.announcements.length) {
        return res.status(400).json({ error: '文章不存在' });
      }
      const article = posts.announcements[idx];
      article.delete = restore ? false : true;
      await writeFile(MAIN_REPO, 'wenzhang.json', posts, sha, `${restore ? '恢复' : '删除'}文章：${article.title}`);
      return res.status(200).json({ success: true, message: restore ? '已恢复' : '已删除' });
    }

    return res.status(405).json({ error: '方法不允许' });
  } catch (error) {
    console.error('Error:', error.message);
    return res.status(500).json({ error: error.message });
  }
}
