const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const S = require('./safe.cjs');
const C = require('./config.cjs');

class Store {
  constructor(root, options = {}) {
    this.root = path.resolve(root);
    this.data = path.resolve(options.dataDir || path.join(root, '.data'));
    S.noLinks(this.data);
    fs.mkdirSync(this.data, { recursive: true });
    this.settingsFile = path.join(this.data, 'settings.json');
    this.settings = S.jsonRead(this.settingsFile, { codexHome: options.codexHome || process.env.CODEX_HOME || path.join(os.homedir(), '.codex') });
    this.settings.codexHome = path.resolve(this.settings.codexHome);
    this.discovery = options.discovery || S.jsonRead(path.join(root, 'catalog', 'discovery.json'), { roots: [] });
    this.catalog = options.catalog || S.jsonRead(path.join(root, 'catalog', 'index.json'), []);
    this.stateFile = path.join(this.data, 'library.json');
    this.plans = new Map();
    if (!fs.existsSync(this.stateFile)) {
      S.jsonWrite(this.stateFile, { version: 1, prompts: [
        { id: S.id(), name: '清晰的中文沟通', category: '日常协作', content: '使用简洁、准确的中文回答。说明已验证的事实和仍待确认的内容。优先直接完成用户明确授权的任务。', enabled: false, updatedAt: new Date().toISOString() },
        { id: S.id(), name: '代码审查工作流', category: '软件开发', content: '审查代码时优先检查正确性、回归风险和边界情况。每条问题给出文件位置、影响和可行的修复方向。不要为了风格偏好重写无关代码。', enabled: false, updatedAt: new Date().toISOString() }
      ], skills: [] });
    }
    this.recoverTransactions();
    this.refresh();
  }
  state() { return S.jsonRead(this.stateFile, { version: 1, prompts: [], skills: [] }); }
  save(state) { S.jsonWrite(this.stateFile, state); }
  refresh() {
    this.items = new Map();
    this.issues = [];
    const directEdits = S.jsonRead(path.join(this.data, 'direct-edits.json'), {});
    const add = item => {
      const edit = directEdits[item.id];
      if (edit && edit.afterSHA256 === item.sha256) Object.assign(item, { userEdited: true, directBackupId: edit.backupId, verification: item.kind === 'skill' ? '已直接覆盖保存 SKILL.md；原文备份可恢复' : '已直接修改本工具提取文本；不再等同原始快照，原始 exe 未改' });
      this.items.set(item.id, item);
    };
    for (const p of this.catalog) {
      try {
        const file = S.owned(path.join(this.root, 'catalog'), p.file);
        const content = S.textRead(file);
        add({ ...p, readonly: true, content, path: file, sha256: S.hash(content) });
      } catch (e) { this.issues.push(p.name + '：' + e.message); }
    }
    const state = this.state();
    for (const p of state.prompts) add({ ...p, kind: 'prompt', group: '我的提示词', readonly: false, source: '本工具管理的提示词库', verification: '本地自建内容，不代表已写入模型请求', sha256: S.hash(p.content) });
    const installed = new Set(state.skills.filter(s => s.installedTarget).map(s => path.resolve(s.installedTarget).toLowerCase()));
    const roots = [...this.discovery.roots.filter(r => !r.path.toLowerCase().endsWith(path.sep + 'skills') || !r.path.toLowerCase().startsWith(os.homedir().toLowerCase())), { path: path.join(this.settings.codexHome, 'skills'), group: '用户技能' }];
    const visited = new Set();
    const scan = (dir, group, depth = 0) => {
      if (depth > 10 || visited.size > 3000) { this.issues.push('部分技能目录超过扫描预算'); return; }
      const normalized = path.resolve(dir).toLowerCase();
      if (visited.has(normalized) || installed.has(normalized)) return;
      visited.add(normalized);
      try {
        S.noLinks(dir);
        const skill = path.join(dir, 'SKILL.md');
        if (fs.existsSync(skill)) {
          const content = S.textRead(skill);
          const meta = S.metadata(content, path.basename(dir));
          add({ id: 'discovered-' + S.hash(path.resolve(skill)).slice(0, 24), kind: 'skill', ...meta, group, category: '已发现技能', readonly: true, path: skill, directory: dir, source: skill, content, sha256: S.hash(content), verification: '文件已发现；当前会话加载状态未验证' });
          return;
        }
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
          if (!e.isDirectory() || e.isSymbolicLink() || ['node_modules', '.git', '__pycache__'].includes(e.name)) continue;
          scan(path.join(dir, e.name), group, depth + 1);
        }
      } catch (e) { if (e.code !== 'ENOENT') this.issues.push(dir + '：' + e.message); }
    };
    for (const r of roots) {
      if (!fs.existsSync(r.path)) continue;
      if (r.path.replaceAll('\\', '/').endsWith('/plugins/cache')) {
        try {
          for (const publisher of fs.readdirSync(r.path, { withFileTypes: true }).filter(e => e.isDirectory() && !e.isSymbolicLink())) {
            const pp = path.join(r.path, publisher.name);
            for (const plugin of fs.readdirSync(pp, { withFileTypes: true }).filter(e => e.isDirectory() && !e.isSymbolicLink())) {
              const dir = path.join(pp, plugin.name);
              if (fs.existsSync(path.join(dir, 'skills'))) scan(path.join(dir, 'skills'), r.group);
              for (const version of fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory() && !e.isSymbolicLink())) {
                const skills = path.join(dir, version.name, 'skills');
                if (fs.existsSync(skills)) scan(skills, r.group);
              }
            }
          }
        } catch (e) { this.issues.push(e.message); }
      } else scan(r.path, r.group);
    }
    for (const s of state.skills) {
      try {
        const file = S.owned(this.data, 'skills', s.id, 'SKILL.md');
        const content = S.textRead(file);
        add({ ...s, ...S.metadata(content, s.name), kind: 'skill', group: '我的技能', category: '受管技能', readonly: false, path: file, directory: path.dirname(file), source: file, content, sha256: S.hash(content), verification: s.installedTarget ? '已复制到用户技能目录；会话是否加载未验证' : '仅保存在本工具库中' });
      } catch (e) { this.issues.push(s.name + '：' + e.message); }
    }
    return this.summary();
  }
  summary() {
    const items = [...this.items.values()].map(({ content, ...item }) => ({ ...item, chars: content.length }));
    let config;
    try {
      const snap = C.snapshot(this.settings.codexHome);
      config = { path: snap.file, model: snap.parsed.model || '未指定', instructionFile: snap.parsed.model_instructions_file || null, sha256: snap.sha256, exists: snap.exists };
    } catch (e) { config = { path: path.join(this.settings.codexHome, 'config.toml'), error: e.message }; }
    return { items, counts: { prompts: items.filter(i => i.kind === 'prompt' && !i.archived).length, skills: items.filter(i => i.kind === 'skill').length, ownPrompts: items.filter(i => i.kind === 'prompt' && !i.readonly && !i.archived).length, selected: items.filter(i => i.kind === 'prompt' && i.enabled && !i.archived).length }, config, codexHome: this.settings.codexHome, issues: [...new Set(this.issues)], transactions: this.transactions() };
  }
  get(id) {
    const item = this.items.get(id);
    if (!item) throw new S.AppError('条目不存在，请刷新列表', 404);
    return item;
  }
  revision(item) {
    S.jsonWrite(S.owned(this.data, 'revisions', item.id, S.id() + '.json'), { at: new Date().toISOString(), item });
  }
  savePrompt(input, existingId) {
    const state = this.state();
    const current = existingId ? this.get(existingId) : null;
    if (current?.readonly || current?.kind === 'skill') throw new S.AppError('此来源只读，请先复制到我的库');
    const name = String(input.name ?? current?.name ?? '').trim();
    const content = String(input.content ?? current?.content ?? '');
    if (!name || name.length > 100 || Buffer.byteLength(content) > 2 * 1024 * 1024) throw new S.AppError('标题必填且不超过 100 字，正文不能超过 2 MB');
    const item = { id: current?.id || S.id(), name, content, category: String(input.category ?? current?.category ?? '未分类').slice(0, 60), enabled: input.enabled ?? current?.enabled ?? false, archived: input.archived ?? current?.archived ?? false, updatedAt: new Date().toISOString() };
    if (typeof item.enabled !== 'boolean' || typeof item.archived !== 'boolean') throw new S.AppError('状态格式错误');
    if (item.archived) item.enabled = false;
    if (current) { this.revision(state.prompts.find(p => p.id === current.id)); state.prompts = state.prompts.map(p => p.id === item.id ? item : p); }
    else state.prompts.push(item);
    this.save(state); this.refresh();
    return this.get(item.id);
  }
  clonePrompt(id) {
    const item = this.get(id);
    if (item.kind !== 'prompt') throw new S.AppError('只能复制提示词');
    return this.savePrompt({ name: item.name + ' · 副本', content: item.content, category: item.category });
  }
  writeContentTransaction(item, updates, afterSHA256) {
    const backupId = S.id(), folder = S.owned(this.data, 'content-backups', backupId);
    const editsFile = path.join(this.data, 'direct-edits.json'), edits = S.jsonRead(editsFile, {});
    const files = updates.map((update, index) => {
      S.noLinks(update.file);
      const existed = fs.existsSync(update.file), before = existed ? fs.readFileSync(update.file) : null;
      return { file: path.resolve(update.file), existed, before, beforeSHA256: before ? S.hash(before) : null, after: Buffer.from(update.text, 'utf8'), afterSHA256: S.hash(update.text), backup: 'file-' + index + '.before' };
    });
    fs.mkdirSync(folder, { recursive: true });
    for (const file of files) if (file.before) S.atomic(path.join(folder, file.backup), file.before);
    const meta = { id: backupId, itemId: item.id, createdAt: new Date().toISOString(), status: 'prepared', previousEdit: edits[item.id] || null, files: files.map(({ before, after, ...file }) => file) };
    const manifest = path.join(folder, 'manifest.json'); S.jsonWrite(manifest, meta);
    const written = [];
    try {
      for (const file of files) { S.atomic(file.file, file.after); written.push(file); }
      edits[item.id] = { backupId, afterSHA256 }; S.jsonWrite(editsFile, edits);
      meta.status = 'applied'; S.jsonWrite(manifest, meta);
    } catch (error) {
      const restoreErrors = [];
      for (const file of written.reverse()) try { if (file.before) S.atomic(file.file, file.before); else if (fs.existsSync(file.file)) fs.unlinkSync(file.file); } catch (e) { restoreErrors.push(e.message); }
      meta.status = restoreErrors.length ? 'restore-incomplete' : 'failed-restored'; meta.error = error.message; meta.restoreErrors = restoreErrors; S.jsonWrite(manifest, meta);
      throw new S.AppError('无法覆盖保存目标文件，未另存副本：' + error.message + (restoreErrors.length ? '；部分恢复失败，请保留备份：' + folder : '；已写入部分已恢复'), 409);
    }
    return backupId;
  }
  replaceItem(id, input = {}) {
    const item = this.get(id), content = String(input.content ?? item.content);
    if (Buffer.byteLength(content) > 2 * 1024 * 1024) throw new S.AppError('正文不能超过 2 MB');
    if (input.expectedSourceHash && input.expectedSourceHash !== item.sha256) throw new S.AppError('条目在编辑后发生变化，请重新核对', 409);
    if (item.kind === 'prompt' && !item.readonly) {
      const current = this.state().prompts.find(p => p.id === id);
      if (!current || S.hash(current.content) !== item.sha256) throw new S.AppError('提示词有外部改动，未覆盖', 409);
      return this.savePrompt({ name: input.name ?? item.name, category: input.category ?? item.category, content }, id);
    }
    if (!item.path || S.hash(S.textRead(item.path)) !== item.sha256) throw new S.AppError('来源文件有外部改动，未覆盖', 409);
    let updates;
    if (item.kind === 'prompt') {
      const file = S.owned(path.join(this.root, 'catalog'), item.file);
      if (path.resolve(file) !== path.resolve(item.path)) throw new S.AppError('提取文本路径不匹配');
      const name = String(input.name ?? item.name).trim(), category = String(input.category ?? item.category).slice(0, 60);
      if (!name || name.length > 100) throw new S.AppError('名称必填且不超过100字');
      const catalog = this.catalog.map(p => p.id === id ? { ...p, name, category, userEdited: true, originalSnapshotSHA256: p.originalSnapshotSHA256 || p.snapshotSHA256 || item.sha256, snapshotSHA256: S.hash(content), verification: '本工具提取文本已直接修改；不再等同原始快照', description: category + ' · 本地已修改' } : p);
      updates = [{ file, text: content }, { file: S.owned(this.root, 'catalog/index.json'), text: JSON.stringify(catalog, null, 2) + '\n' }];
      this.writeContentTransaction(item, updates, S.hash(content)); this.catalog = catalog;
    } else if (item.kind === 'skill') {
      const meta = S.metadata(content);
      if (!content.startsWith('---') || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(meta.name)) throw new S.AppError('SKILL.md 需要 frontmatter；name须为小写字母、数字或短横线');
      if (meta.name !== item.name && [...this.items.values()].some(s => s.kind === 'skill' && s.id !== id && s.name === meta.name)) throw new S.AppError('已有同名技能，请修改 name 后保存');
      updates = [{ file: item.path, text: content }];
      const state = this.state(), own = state.skills.find(s => s.id === id);
      if (own) {
        Object.assign(own, meta, { updatedAt: new Date().toISOString() });
        if (item.installedTarget) {
          const target = S.owned(path.join(this.settings.codexHome, 'skills'), path.basename(item.installedTarget));
          const markerFile = path.join(target, '.codex-shelf.json'), marker = S.jsonRead(markerFile, null), tree = S.collectTree(target);
          if (path.resolve(target) !== path.resolve(item.installedTarget) || marker?.owner !== 'codex-shelf' || marker.id !== id || tree.digest !== item.installedHash) throw new S.AppError('已安装文件有外部改动，未覆盖', 409);
          const digest = S.hash(tree.files.map(f => f.relative.replaceAll('\\','/') + '\0' + (f.relative === 'SKILL.md' ? S.hash(content) : f.sha256)).join('\n'));
          own.installedHash = digest;
          updates.push({ file: path.join(target, 'SKILL.md'), text: content }, { file: markerFile, text: JSON.stringify({ ...marker, digest }, null, 2) });
        }
        updates.push({ file: this.stateFile, text: JSON.stringify(state, null, 2) });
      }
      this.writeContentTransaction(item, updates, S.hash(content));
    } else throw new S.AppError('不支持的条目类型');
    this.refresh(); return this.get(id);
  }
  restoreContent(id) {
    const editsFile = path.join(this.data, 'direct-edits.json'), edits = S.jsonRead(editsFile, {}), edit = edits[id];
    if (!edit) throw new S.AppError('该条目没有可还原的覆盖保存');
    const folder = S.owned(this.data, 'content-backups', edit.backupId), manifest = path.join(folder, 'manifest.json'), meta = S.jsonRead(manifest, null);
    if (meta?.status !== 'applied' || meta.itemId !== id) throw new S.AppError('备份状态不允许恢复');
    for (const file of meta.files) { S.noLinks(file.file); if (!fs.existsSync(file.file) || S.hash(fs.readFileSync(file.file)) !== file.afterSHA256) throw new S.AppError('保存后有外部改动，未覆盖恢复', 409); }
    for (const file of meta.files) { if (file.existed) { const bytes = fs.readFileSync(S.owned(folder, file.backup)); if (S.hash(bytes) !== file.beforeSHA256) throw new S.AppError('备份哈希不匹配'); S.atomic(file.file, bytes); } else fs.unlinkSync(file.file); }
    if (meta.previousEdit) edits[id] = meta.previousEdit; else delete edits[id];
    S.jsonWrite(editsFile, edits); meta.status = 'restored'; S.jsonWrite(manifest, meta);
    this.catalog = S.jsonRead(path.join(this.root, 'catalog/index.json'), this.catalog); this.refresh(); return this.get(id);
  }
  forkItem(id, input = {}) {
    const source = this.get(id);
    if (input.expectedSourceHash && input.expectedSourceHash !== source.sha256) throw new S.AppError('来源在编辑后已变化，请刷新后重新核对', 409);
    const content = String(input.content ?? source.content);
    if (Buffer.byteLength(content) > 2 * 1024 * 1024) throw new S.AppError('正文不能超过 2 MB');
    if (source.kind === 'prompt') return this.savePrompt({ name: input.name || source.name + ' · 自定义', category: input.category || source.category, content });
    if (source.kind !== 'skill') throw new S.AppError('不支持的条目类型');
    if (S.hash(S.textRead(source.path)) !== source.sha256) throw new S.AppError('技能原文件在编辑后发生变化，未保存，请刷新核对', 409);
    const meta = S.metadata(content);
    if (!content.startsWith('---') || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(meta.name)) throw new S.AppError('SKILL.md 需要 frontmatter；name 须为小写字母、数字或短横线');
    const existing = new Set([...this.items.values()].filter(x => x.kind === 'skill').map(x => x.name));
    let name = meta.name;
    if (name === source.name) {
      const base = name.slice(0, 52) + '-custom'; name = base;
      for (let n = 2; existing.has(name); n++) name = base + '-' + n;
    } else if (existing.has(name)) throw new S.AppError('已有同名技能，请修改 frontmatter 的 name 后保存');
    const rewritten = content.replace(/^(---\r?\n)([\s\S]*?)(\r?\n---)/, (all, start, header, end) => start + header.replace(/^name:[^\r\n]*$/m, 'name: ' + name) + end);
    if (S.metadata(rewritten).name !== name) throw new S.AppError('无法更新技能 name，请核对 frontmatter');
    // Read and bound the complete resource tree before creating a managed copy.
    const tree = S.collectTree(source.directory);
    const sid = S.id(), target = S.owned(this.data, 'skills', sid);
    if (fs.existsSync(target)) throw new S.AppError('副本目录已存在，未覆盖', 409);
    fs.mkdirSync(target, { recursive: true });
    for (const file of tree.files) S.atomic(S.owned(target, file.relative), file.bytes);
    S.atomic(path.join(target, 'SKILL.md'), rewritten);
    const state = this.state();
    state.skills.push({ id: sid, ...S.metadata(rewritten), updatedAt: new Date().toISOString(), installedTarget: null, copiedFrom: { id: source.id, name: source.name, sha256: source.sha256 } });
    this.save(state); this.refresh(); return this.get(sid);
  }
  history(id) {
    this.get(id);
    const dir = S.owned(this.data, 'revisions', id);
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).filter(n => /^[0-9a-f-]+\.json$/.test(n)).map(n => ({ version: n.slice(0, -5), ...S.jsonRead(path.join(dir, n)), })).sort((a, b) => b.at.localeCompare(a.at)).map(v => ({ version: v.version, at: v.at, name: v.item.name, chars: v.item.content.length }));
  }
  restorePrompt(id, version) {
    if (!/^[0-9a-f-]{36}$/.test(version)) throw new S.AppError('版本编号错误');
    const old = S.jsonRead(S.owned(this.data, 'revisions', id, version + '.json'), null);
    if (!old || old.item.id !== id) throw new S.AppError('版本不存在', 404);
    return this.savePrompt(old.item, id);
  }
  saveSkill(input, existingId) {
    const state = this.state();
    const current = existingId ? this.get(existingId) : null;
    if (current?.readonly || current?.kind === 'prompt') throw new S.AppError('只能编辑我的技能');
    if (current?.installedTarget) throw new S.AppError('请先停用受管副本，再编辑技能');
    const content = String(input.content || '');
    const meta = S.metadata(content);
    if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(meta.name) || !content.startsWith('---')) throw new S.AppError('SKILL.md 需要 frontmatter；name 须为小写字母、数字或短横线');
    if (Buffer.byteLength(content) > 2 * 1024 * 1024) throw new S.AppError('技能正文过大');
    const item = { id: current?.id || S.id(), ...meta, updatedAt: new Date().toISOString(), installedTarget: null };
    S.atomic(S.owned(this.data, 'skills', item.id, 'SKILL.md'), content);
    if (current) state.skills = state.skills.map(s => s.id === item.id ? item : s);
    else state.skills.push(item);
    this.save(state); this.refresh(); return this.get(item.id);
  }
  importSkill(source, preview = false) {
    if (typeof source !== 'string' || !path.isAbsolute(source)) throw new S.AppError('请输入技能目录的绝对路径');
    S.noLinks(source);
    const content = S.textRead(path.join(source, 'SKILL.md'));
    const meta = S.metadata(content);
    if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(meta.name)) throw new S.AppError('技能 name 不符合命名规则');
    const tree = S.collectTree(source);
    if (preview) return { ...meta, files: tree.files.map(f => f.relative), totalBytes: tree.total, digest: tree.digest };
    const state = this.state(); const sid = S.id();
    S.copyTree(source, S.owned(this.data, 'skills', sid));
    state.skills.push({ id: sid, ...meta, updatedAt: new Date().toISOString(), installedTarget: null });
    this.save(state); this.refresh(); return this.get(sid);
  }
  installSkill(id) {
    const item = this.get(id);
    if (item.kind !== 'skill' || item.readonly) throw new S.AppError('仅能安装我的技能；内置和缓存来源只读');
    if (item.installedTarget) throw new S.AppError('该技能已安装');
    if ([...this.items.values()].some(s => s.kind === 'skill' && s.id !== id && s.name === item.name)) throw new S.AppError('已发现同名技能，请先修改我的技能中的 name，避免重复加载');
    const skillsRoot = path.join(this.settings.codexHome, 'skills');
    const target = S.owned(skillsRoot, 'codex-shelf-' + id.slice(0, 8) + '-' + item.name);
    const tree = S.copyTree(item.directory, target);
    S.jsonWrite(path.join(target, '.codex-shelf.json'), { owner: 'codex-shelf', id, digest: tree.digest });
    const state = this.state(); const s = state.skills.find(s => s.id === id);
    s.installedTarget = target; s.installedHash = tree.digest;
    this.save(state); this.refresh(); return this.get(id);
  }
  disableSkill(id) {
    const item = this.get(id);
    if (item.kind !== 'skill' || item.readonly || !item.installedTarget) throw new S.AppError('不是本工具安装的技能');
    const target = S.owned(path.join(this.settings.codexHome, 'skills'), path.basename(item.installedTarget));
    if (path.resolve(target) !== path.resolve(item.installedTarget)) throw new S.AppError('安装路径已改变');
    const marker = S.jsonRead(path.join(target, '.codex-shelf.json'), null);
    if (marker?.owner !== 'codex-shelf' || marker.id !== id || S.collectTree(target).digest !== item.installedHash) throw new S.AppError('安装后的文件有外部改动，未移动；请先手动保留修改', 409);
    const destination = S.owned(this.data, 'disabled-skills', id + '-' + S.id());
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    try { fs.renameSync(target, destination); }
    catch (e) { if (e.code === 'EXDEV') throw new S.AppError('停用备份与技能目录不在同一磁盘，请手动移动受管副本'); throw e; }
    const state = this.state(); const s = state.skills.find(s => s.id === id);
    s.installedTarget = null; s.installedHash = null;
    this.save(state); this.refresh(); return this.get(id);
  }
  preview(mode = 'append') {
    if (!['append', 'replace'].includes(mode)) throw new S.AppError('组合模式错误');
    const selected = this.state().prompts.filter(p => p.enabled && !p.archived);
    if (!selected.length) throw new S.AppError('请先将至少一条自己的提示词选入组合');
    const snap = C.snapshot(this.settings.codexHome);
    const active = S.jsonRead(path.join(this.data, 'active-config.json'), null);
    const base = mode === 'append' ? C.baseText(snap, this.data, active) : { text: '', path: null };
    const managed = selected.map(p => `## ${p.name}\n\n${p.content}`).join('\n\n');
    const content = (base.text ? base.text.replace(/\s*$/, '') + '\n\n' : '') + '<!-- Codex Shelf: managed selection -->\n\n' + managed + '\n';
    const generatedFile = S.owned(this.data, 'generated', 'prompts-' + S.hash(content).slice(0, 20) + '.md');
    const afterText = C.setInstructionFile(snap.text, generatedFile);
    const plan = { planId: S.id(), createdAt: Date.now(), mode, beforeHash: snap.sha256, beforeExists: snap.exists, beforeBytes: snap.bytes, file: snap.file, afterText, afterHash: S.hash(afterText), content, generatedFile, baseText: base.text, basePath: base.path, selectionHash: S.hash(JSON.stringify(selected)), selected: selected.map(p => ({ id: p.id, name: p.name })), oldInstructionFile: snap.parsed.model_instructions_file || null };
    this.plans.set(plan.planId, plan);
    return { planId: plan.planId, mode, target: snap.file, oldInstructionFile: plan.oldInstructionFile, generatedFile, basePath: base.path, content, selected: plan.selected, diff: '- model_instructions_file = ' + JSON.stringify(plan.oldInstructionFile) + '\n+ model_instructions_file = ' + JSON.stringify(generatedFile), note: '只修改本地基础指令入口，不替代系统、租户或服务端规则。现有会话是否重新加载由 Codex 决定。' };
  }
  apply(planId) {
    const plan = this.plans.get(planId);
    if (!plan || Date.now() - plan.createdAt > 5 * 60 * 1000) throw new S.AppError('预览已失效，请重新预览', 409);
    const snap = C.snapshot(this.settings.codexHome);
    const selected = this.state().prompts.filter(p => p.enabled && !p.archived);
    if (snap.sha256 !== plan.beforeHash || snap.exists !== plan.beforeExists || S.hash(JSON.stringify(selected)) !== plan.selectionHash) throw new S.AppError('配置或提示词在预览后已变化，未写入，请重新预览', 409);
    const tid = S.id(); const dir = S.owned(this.data, 'backups', tid);
    fs.mkdirSync(dir, { recursive: true });
    S.atomic(path.join(dir, 'config.before'), plan.beforeBytes);
    const activeFile = path.join(this.data, 'active-config.json');
    if (fs.existsSync(activeFile)) S.atomic(path.join(dir, 'active.before.json'), fs.readFileSync(activeFile));
    const activeNext = { generatedFile: plan.generatedFile, baseText: plan.baseText, basePath: plan.basePath, afterHash: plan.afterHash };
    S.jsonWrite(path.join(dir, 'active.next.json'), activeNext);
    const meta = { id: tid, createdAt: new Date().toISOString(), target: plan.file, beforeHash: plan.beforeHash, afterHash: plan.afterHash, beforeExists: plan.beforeExists, mode: plan.mode, generatedFile: plan.generatedFile, selectedNames: plan.selected.map(p => p.name), restored: false, status: 'prepared' };
    S.jsonWrite(path.join(dir, 'meta.json'), meta);
    S.atomic(plan.generatedFile, plan.content);
    S.atomic(plan.file, plan.afterText);
    meta.status = 'applied'; S.jsonWrite(path.join(dir, 'meta.json'), meta);
    S.jsonWrite(path.join(this.data, 'active-config.json'), activeNext);
    this.plans.delete(planId); this.refresh(); return meta;
  }
  transactions() {
    const root = S.owned(this.data, 'backups');
    if (!fs.existsSync(root)) return [];
    return fs.readdirSync(root).filter(x => /^[0-9a-f-]{36}$/.test(x)).map(x => S.jsonRead(S.owned(root, x, 'meta.json'), null)).filter(Boolean).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  recoverTransactions() {
    for (const tx of this.transactions().filter(t => t.status === 'prepared')) {
      if (tx.target !== path.join(this.settings.codexHome, 'config.toml')) continue;
      const snap = C.snapshot(this.settings.codexHome);
      const dir = S.owned(this.data, 'backups', tx.id);
      if (snap.sha256 === tx.afterHash && fs.existsSync(path.join(dir, 'active.next.json'))) {
        tx.status = 'applied'; tx.recovered = true;
        S.atomic(path.join(this.data, 'active-config.json'), fs.readFileSync(path.join(dir, 'active.next.json')));
      } else tx.status = snap.sha256 === tx.beforeHash ? 'aborted' : 'conflict';
      S.jsonWrite(path.join(dir, 'meta.json'), tx);
    }
  }
  rollback(tid) {
    if (!/^[0-9a-f-]{36}$/.test(tid)) throw new S.AppError('备份编号错误');
    const dir = S.owned(this.data, 'backups', tid); const meta = S.jsonRead(path.join(dir, 'meta.json'), null);
    if (!meta || meta.status !== 'applied' || meta.restored) throw new S.AppError('没有可恢复的已应用事务');
    const snap = C.snapshot(this.settings.codexHome);
    if (snap.file !== meta.target || snap.sha256 !== meta.afterHash) throw new S.AppError('配置已有其他改动，拒绝覆盖；请手动核对备份', 409);
    const before = fs.readFileSync(S.owned(dir, 'config.before'));
    if (S.hash(before) !== meta.beforeHash) throw new S.AppError('备份校验失败');
    if (meta.beforeExists) S.atomic(meta.target, before);
    else { S.noLinks(meta.target); fs.unlinkSync(meta.target); }
    const activeFile = S.owned(this.data, 'active-config.json');
    if (fs.existsSync(path.join(dir, 'active.before.json'))) S.atomic(activeFile, fs.readFileSync(path.join(dir, 'active.before.json')));
    else if (fs.existsSync(activeFile)) fs.unlinkSync(activeFile);
    meta.restored = true; meta.restoredAt = new Date().toISOString();
    S.jsonWrite(path.join(dir, 'meta.json'), meta);
    this.refresh(); return meta;
  }
  updateHome(home) {
    if (typeof home !== 'string' || !path.isAbsolute(home)) throw new S.AppError('需要绝对路径');
    S.noLinks(home);
    if (!fs.existsSync(home) || !fs.statSync(home).isDirectory()) throw new S.AppError('Codex 配置目录不存在');
    this.settings.codexHome = path.resolve(home); S.jsonWrite(this.settingsFile, this.settings); this.plans.clear(); return this.refresh();
  }
}
module.exports = { Store };
