import { checkAuth } from './utils.js';

// 受控的图片/资源代理：后台与博客不同域，直接 fetch 会被 CORS 拦掉（错误信息还是空的）
const MAX_BYTES = 8 * 1024 * 1024;
const BLOG_HOSTS = ['www.cuizi.top', 'cuizi.top'];
const CDN_HOSTS = ['cdn.jsdelivr.net'];

function isPrivateHost(host) {
  return /^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.0\.0\.0|\[::1\])/.test(host);
}

function validate(urlStr) {
  let u;
  try { u = new URL(urlStr); } catch (e) { throw new Error('非法地址'); }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('只允许 http(s)');
  const host = u.hostname.toLowerCase();
  if (isPrivateHost(host)) throw new Error('不允许访问内网地址');

  if (BLOG_HOSTS.indexOf(host) >= 0) {
    // 只放行博客自己的相册资源
    if (!/^\/albums\//.test(u.pathname)) throw new Error('只允许读取 /albums/ 下的资源');
    return u.toString();
  }
  if (CDN_HOSTS.indexOf(host) >= 0) {
    // jsDelivr 只放行本项目的 pan 仓库
    if (!/^\/gh\/cuizihang1145\/pan@/i.test(u.pathname)) throw new Error('CDN 路径不在允许范围');
    return u.toString();
  }
  // 外部图床（相册里现存的外链）允许只读，用于加密时取原图
  if (/(^|\.)ax1x\.com$|(^|\.)danielpetrica\.com$|(^|\.)picsum\.photos$|(^|\.)imgur\.com$|(^|\.)githubusercontent\.com$/.test(host)) {
    return u.toString();
  }
  throw new Error('该域名不允许代理：' + host);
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

    const target = validate(String((req.body && req.body.url) || '').trim());
    const upstream = await fetch(target, {
      headers: { 'User-Agent': 'ks-admin/1.0', 'Accept': 'image/*,video/*,*/*' },
      redirect: 'follow'
    });
    if (!upstream.ok) {
      return res.status(502).json({ error: `上游返回 ${upstream.status}` });
    }
    const type = upstream.headers.get('content-type') || '';
    if (!/^(image|video|application\/octet-stream)/i.test(type)) {
      return res.status(415).json({ error: '不是图片/视频资源：' + type });
    }
    const len = Number(upstream.headers.get('content-length') || 0);
    if (len && len > MAX_BYTES) {
      return res.status(413).json({ error: `资源过大（${(len / 1048576).toFixed(1)}MB）` });
    }
    const buf = Buffer.from(await upstream.arrayBuffer());
    if (buf.length > MAX_BYTES) {
      return res.status(413).json({ error: `资源过大（${(buf.length / 1048576).toFixed(1)}MB）` });
    }

    return res.status(200).json({
      success: true,
      mime: type,
      size: buf.length,
      base64: buf.toString('base64')
    });
  } catch (error) {
    console.error('资源代理错误:', error.message);
    return res.status(400).json({ error: error.message });
  }
}
