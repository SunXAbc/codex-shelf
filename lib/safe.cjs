const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

class AppError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const id = () => crypto.randomUUID();
function inside(root, target) {
  const rel = path.relative(path.resolve(root), path.resolve(target));
  return rel === '' || (!rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel));
}
function noLinks(target) {
  let current = path.resolve(target);
  while (true) {
    try { if (fs.lstatSync(current).isSymbolicLink()) throw new AppError('不处理符号链接或目录联接：' + current); }
    catch (e) { if (e.code !== 'ENOENT') throw e; }
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
}
function owned(root, ...segments) {
  const target = path.resolve(root, ...segments);
  if (!inside(root, target)) throw new AppError('路径超出受管目录');
  noLinks(target);
  return target;
}
function atomic(file, value) {
  noLinks(file);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = file + '.' + id() + '.tmp';
  const mode = fs.existsSync(file) ? fs.statSync(file).mode : 0o600;
  try {
    fs.writeFileSync(temp, value, { mode, flag: 'wx' });
    fs.renameSync(temp, file);
  } finally { if (fs.existsSync(temp)) fs.unlinkSync(temp); }
}
function jsonRead(file, fallback) {
  if (!fs.existsSync(file)) return fallback;
  noLinks(file);
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}
const jsonWrite = (file, value) => atomic(file, JSON.stringify(value, null, 2));
function textRead(file, max = 2 * 1024 * 1024) {
  noLinks(file);
  const st = fs.statSync(file);
  if (!st.isFile() || st.size > max) throw new AppError('只接受不超过 2 MB 的普通文本文件');
  return new TextDecoder('utf-8', { fatal: true }).decode(fs.readFileSync(file));
}
function metadata(text, fallback = '') {
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] || '';
  const clean = value => value.trim().replace(/^(["'])(.*)\1$/, '$2');
  const name = clean(/^name:\s*(.*)$/m.exec(fm)?.[1] || fallback);
  let description = clean(/^description:\s*(.*)$/m.exec(fm)?.[1] || '');
  if (description === '|' || description === '>') {
    description = /description:\s*[|>]\r?\n((?:[ \t]+.*\r?\n?)*)/.exec(fm)?.[1]?.trim().replace(/\s+/g, ' ') || '';
  }
  return { name, description };
}
function collectTree(root) {
  noLinks(root);
  if (!fs.statSync(root).isDirectory()) throw new AppError('请选择技能目录');
  const files = [];
  let total = 0;
  function walk(dir, depth) {
    if (depth > 12) throw new AppError('技能目录层级过深');
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (['.git', 'node_modules', '__pycache__', '.env', '.codex-shelf.json'].includes(e.name)) continue;
      const file = path.join(dir, e.name);
      if (e.isSymbolicLink()) throw new AppError('技能中包含符号链接，已停止导入');
      if (e.isDirectory()) walk(file, depth + 1);
      else if (e.isFile()) {
        if (fs.statSync(file).size > 2 * 1024 * 1024) throw new AppError('单文件超过 2 MB');
        const b = fs.readFileSync(file);
        total += b.length;
        if (files.length >= 250 || b.length > 2 * 1024 * 1024 || total > 12 * 1024 * 1024) throw new AppError('技能最多 250 个文件、单文件 2 MB、总计 12 MB');
        files.push({ relative: path.relative(root, file), bytes: b, sha256: hash(b) });
      }
    }
  }
  walk(root, 0);
  files.sort((a, b) => a.relative.localeCompare(b.relative));
  return { files, total, digest: hash(files.map(f => f.relative.replaceAll('\\', '/') + '\0' + f.sha256).join('\n')) };
}
function copyTree(source, target) {
  const tree = collectTree(source);
  if (fs.existsSync(target)) throw new AppError('目标已存在，未覆盖', 409);
  fs.mkdirSync(target, { recursive: true });
  for (const f of tree.files) atomic(owned(target, f.relative), f.bytes);
  return tree;
}
function stable(v) {
  if (v && typeof v === 'object' && !Array.isArray(v) && typeof v.toJSON !== 'function') return Object.fromEntries(Object.keys(v).sort().map(k => [k, stable(v[k])]));
  return Array.isArray(v) ? v.map(stable) : v;
}
module.exports = { AppError, hash, id, inside, noLinks, owned, atomic, jsonRead, jsonWrite, textRead, metadata, collectTree, copyTree, stable };
