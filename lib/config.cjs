const fs = require('node:fs');
const path = require('node:path');
const toml = require('../vendor/smol-toml/index.cjs');
const { AppError, hash, noLinks, textRead, stable } = require('./safe.cjs');

function parse(text) { return toml.parse(text.replace(/^\uFEFF/, '')); }
function snapshot(home) {
  const file = path.join(home, 'config.toml');
  noLinks(file);
  const exists = fs.existsSync(file);
  if (exists && (!fs.statSync(file).isFile() || fs.statSync(file).size > 4 * 1024 * 1024)) throw new AppError('配置必须是不超过 4 MB 的普通文件');
  const bytes = exists ? fs.readFileSync(file) : Buffer.alloc(0);
  if (bytes.length > 4 * 1024 * 1024) throw new AppError('配置超过 4 MB，未读取');
  let parsed;
  try { parsed = parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw new AppError('config.toml 不是有效的 UTF-8 TOML，未进行任何写入'); }
  return { file, exists, bytes, text: bytes.toString('utf8'), parsed, sha256: hash(bytes) };
}
function setInstructionFile(text, file) {
  const before = parse(text);
  const expected = { ...before, model_instructions_file: file };
  const same = candidate => {
    try { return JSON.stringify(stable(parse(candidate))) === JSON.stringify(stable(expected)); } catch { return false; }
  };
  const newline = text.includes('\r\n') ? '\r\n' : '\n';
  const field = 'model_instructions_file = ' + JSON.stringify(file);
  if (!Object.hasOwn(before, 'model_instructions_file')) {
    const bom = text.startsWith('\uFEFF') ? '\uFEFF' : '';
    const next = bom + field + newline + text.replace(/^\uFEFF/, '');
    if (same(next)) return next;
  }
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    if (!/^\s*(?:model_instructions_file|"model_instructions_file"|'model_instructions_file')\s*=/.test(lines[i])) continue;
    const copy = [...lines];
    copy[i] = field;
    const next = copy.join(newline);
    if (same(next)) return next;
  }
  throw new AppError('该字段采用了特殊或跨行写法，无法保证最小改动，已停止写入');
}
function baseText(snap, dataDir, active) {
  const ref = snap.parsed.model_instructions_file;
  if (!ref) return { text: '', path: null };
  if (typeof ref !== 'string') throw new AppError('model_instructions_file 必须是字符串');
  const file = path.resolve(path.dirname(snap.file), ref);
  if (active && path.resolve(active.generatedFile) === file) return { text: active.baseText, path: active.basePath };
  if (file.startsWith(path.join(dataDir, 'generated') + path.sep)) throw new AppError('受管指令缺少原始基线。请恢复备份或选择替换模式');
  if (!['.md', '.txt'].includes(path.extname(file).toLowerCase())) throw new AppError('原指令入口不是 Markdown/TXT，未读取');
  if (!fs.existsSync(file)) throw new AppError('原指令文件不存在，保留模式无法读取基线；可先修复原路径');
  return { text: textRead(file), path: file };
}
module.exports = { snapshot, setInstructionFile, baseText };
