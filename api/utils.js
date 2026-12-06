// api/utils.js
const crypto = require('crypto');

const TOKEN = process.env.TOKEN;
const MAIN_REPO = 'cuizihang1145/cuizihang1145.github.io';
const ADMIN_REPO = 'cuizihang1145/ks-admin';
const BRANCH = 'main';

export async function readFile(repo, path) {
  const url = `https://api.github.com/repos/${repo}/contents/${path}`;
  const res = await fetch(url, {
    headers: { 
      Authorization: `token ${TOKEN}`, 
      'User-Agent': 'ks-admin',
      'Accept': 'application/vnd.github.v3+json'
    }
  });
  if (!res.ok) {
    throw new Error(`读取 ${path} 失败: ${res.status} ${res.statusText}`);
  }
  const data = await res.json();
  const content = Buffer.from(data.content, 'base64').toString('utf-8');
  return { data: JSON.parse(content), sha: data.sha };
}

export async function writeFile(repo, path, jsonData, sha, commitMsg = '更新文件') {
  const content = Buffer.from(JSON.stringify(jsonData, null, 2)).toString('base64');
  const url = `https://api.github.com/repos/${repo}/contents/${path}`;
  const res = await fetch(url, {
    method: 'PUT',
    headers: {
      Authorization: `token ${TOKEN}`,
      'Content-Type': 'application/json',
      'User-Agent': 'ks-admin',
      'Accept': 'application/vnd.github.v3+json'
    },
    body: JSON.stringify({
      message: commitMsg,
      content,
      sha,
      branch: BRANCH
    })
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`写入 ${path} 失败: ${res.status} ${res.statusText} - ${errText}`);
  }
  return await res.json();
}

// ===== 二进制文件（相册图片等） =====
export async function getFileSha(repo, path) {
  const url = `https://api.github.com/repos/${repo}/contents/${path}?ref=${BRANCH}`;
  const res = await fetch(url, {
    headers: {
      Authorization: `token ${TOKEN}`,
      'User-Agent': 'ks-admin',
      'Accept': 'application/vnd.github.v3+json'
    }
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`查询 ${path} 失败: ${res.status} ${res.statusText}`);
  }
  const data = await res.json();
  return data.sha || null;
}

// base64Content 必须是纯 base64（不带 data: 前缀）
export async function writeBinary(repo, path, base64Content, commitMsg = '上传文件') {
  const sha = await getFileSha(repo, path);
  const url = `https://api.github.com/repos/${repo}/contents/${path}`;
  const body = { message: commitMsg, content: base64Content, branch: BRANCH };
  if (sha) body.sha = sha;
  const res = await fetch(url, {
    method: 'PUT',
    headers: {
      Authorization: `token ${TOKEN}`,
      'Content-Type': 'application/json',
      'User-Agent': 'ks-admin',
      'Accept': 'application/vnd.github.v3+json'
    },
    body: JSON.stringify(body)
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`写入 ${path} 失败: ${res.status} ${res.statusText} - ${errText}`);
  }
  return await res.json();
}

// ===== 批量提交（Git Data API）：一次 commit 提交多张图 / 附带删除旧文件 =====
function ghHeaders(extra) {
  return Object.assign({
    Authorization: `token ${TOKEN}`,
    'User-Agent': 'ks-admin',
    'Accept': 'application/vnd.github.v3+json'
  }, extra || {});
}

// 只创建 blob，不产生 commit（随后用 commitTree 一次性提交）
export async function writeBlob(repo, base64Content) {
  const url = `https://api.github.com/repos/${repo}/git/blobs`;
  const res = await fetch(url, {
    method: 'POST',
    headers: ghHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ content: base64Content, encoding: 'base64' })
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`创建 blob 失败: ${res.status} ${res.statusText} - ${errText}`);
  }
  const data = await res.json();
  return data.sha;
}

// adds: [{ path, sha }]，deletes: [path]；一次提交完成，避免每张图一条 commit
export async function commitTree(repo, opts) {
  const adds = opts.adds || [];
  const deletes = opts.deletes || [];
  const message = opts.message || '相册图片更新';
  if (!adds.length && !deletes.length) return { commit: null, files: 0, deletes: 0 };

  const base = `https://api.github.com/repos/${repo}`;
  const refRes = await fetch(`${base}/git/ref/heads/${BRANCH}`, { headers: ghHeaders() });
  if (!refRes.ok) throw new Error(`读取分支失败: ${refRes.status} ${refRes.statusText}`);
  const headSha = (await refRes.json()).object.sha;

  const commitRes = await fetch(`${base}/git/commits/${headSha}`, { headers: ghHeaders() });
  if (!commitRes.ok) throw new Error(`读取提交失败: ${commitRes.status} ${commitRes.statusText}`);
  const baseTree = (await commitRes.json()).tree.sha;

  const tree = [];
  adds.forEach(item => tree.push({ path: item.path, mode: '100644', type: 'blob', sha: item.sha }));
  deletes.forEach(path => tree.push({ path, mode: '100644', type: 'blob', sha: null }));

  const treeRes = await fetch(`${base}/git/trees`, {
    method: 'POST',
    headers: ghHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ base_tree: baseTree, tree })
  });
  if (!treeRes.ok) {
    const errText = await treeRes.text();
    throw new Error(`创建 tree 失败: ${treeRes.status} - ${errText}`);
  }
  const newTree = (await treeRes.json()).sha;

  const newCommitRes = await fetch(`${base}/git/commits`, {
    method: 'POST',
    headers: ghHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ message, tree: newTree, parents: [headSha] })
  });
  if (!newCommitRes.ok) {
    const errText = await newCommitRes.text();
    throw new Error(`创建提交失败: ${newCommitRes.status} - ${errText}`);
  }
  const newCommit = (await newCommitRes.json()).sha;

  const patchRes = await fetch(`${base}/git/refs/heads/${BRANCH}`, {
    method: 'PATCH',
    headers: ghHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ sha: newCommit, force: false })
  });
  if (!patchRes.ok) {
    const errText = await patchRes.text();
    throw new Error(`更新分支失败: ${patchRes.status} - ${errText}`);
  }

  return { commit: newCommit, files: adds.length, deletes: deletes.length };
}

// ===== 验证 Token（带签名校验） =====
function verifyToken(token) {
  if (!token) return false;
  
  try {
    const parts = token.split('.');
    if (parts.length !== 2) return false;
    
    const payloadBase64 = parts[0];
    const signature = parts[1];
    
    // 验证签名
    const secret = process.env.TOKEN_SECRET || 'ks-admin-secret-key-change-me';
    const expected = crypto.createHmac('sha256', secret).update(payloadBase64).digest('hex');
    if (signature !== expected) return false;
    
    // 验证过期时间
    const payload = JSON.parse(Buffer.from(payloadBase64, 'base64').toString('utf-8'));
    if (payload.authenticated !== true) return false;
    if (payload.exp < Date.now()) return false;
    
    return true;
  } catch (e) {
    return false;
  }
}

// ===== 验证：支持 Token + 密码两种方式 =====
export function checkAuth(req) {
  // 1. 先检查带签名的 Token
  const token = req.headers['x-admin-token'] || '';
  if (token && verifyToken(token)) {
    return true;
  }

  // 2. 再检查密码（兼容旧方式）
  const password = req.headers['x-admin-password'];
  return password === process.env.ADMIN_PASSWORD;
}
