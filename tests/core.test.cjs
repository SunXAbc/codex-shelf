const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Store } = require('../lib/store.cjs');
const C = require('../lib/config.cjs');
const S = require('../lib/safe.cjs');

function fixture(t) {
  const parent = path.resolve(__dirname, '../work/tests');
  const root = path.join(parent, S.id()); fs.mkdirSync(root, { recursive: true });
  const home = path.join(root, 'codex'); fs.mkdirSync(home);
  const config = '# keep comment\nmodel = "fixture-model"\nmodel_instructions_file = "./original.md"\n\n[profiles.safe]\nmodel = "other-model"\n';
  fs.writeFileSync(path.join(home, 'config.toml'), config);
  fs.writeFileSync(path.join(home, 'original.md'), 'Original baseline\n');
  const app = new Store(root, { codexHome: home, catalog: [], discovery: { roots: [] } });
  t.after(() => { assert(S.inside(parent, root)); S.noLinks(root); fs.rmSync(root, { recursive: true }); });
  return { root, home, config, app };
}
test('TOML: only the requested top-level field changes', () => {
  const before = '# header\nmodel="m"\nmodel_instructions_file="old.md" # previous\n[x]\nmodel_instructions_file="nested.md"\n';
  const after = C.setInstructionFile(before, 'C:\\folder with spaces\\新文件.md');
  const toml = require('../vendor/smol-toml/index.cjs');
  assert.deepEqual(JSON.parse(JSON.stringify(toml.parse(after))), { model: 'm', model_instructions_file: 'C:\\folder with spaces\\新文件.md', x: { model_instructions_file: 'nested.md' } });
  assert(after.includes('# header'));
});
test('TOML: inserts missing field before tables and retains CRLF', () => {
  const next = C.setInstructionFile('model="m"\r\n[x]\r\na=1\r\n', './new.md');
  assert(next.startsWith('model_instructions_file = "./new.md"\r\n'));
  assert(!next.replaceAll('\r\n', '').includes('\n'));
});
test('TOML: misleading key text in a multiline string is not edited', () => {
  const text = 'other="""\nmodel_instructions_file="fake"\n"""\nmodel_instructions_file="real"\n';
  const next = C.setInstructionFile(text, 'new'); assert(next.includes('model_instructions_file="fake"'));
  assert(next.includes('model_instructions_file = "new"'));
});
test('TOML: malformed data is refused without modifying it', () => assert.throws(() => C.setInstructionFile('model=[', 'new')));
test('Prompt: create/edit/select/archive and restore revision', t => {
  const { app } = fixture(t);
  const p = app.savePrompt({ name: '<script>not executed</script>', content: 'original', category: '测试' });
  app.savePrompt({ content: 'modified', enabled: true }, p.id);
  assert.equal(app.get(p.id).enabled, true);
  const history = app.history(p.id); assert.equal(history.length, 1);
  app.restorePrompt(p.id, history[0].version); assert.equal(app.get(p.id).content, 'original');
  app.savePrompt({ archived: true }, p.id); assert.equal(app.get(p.id).enabled, false);
  assert.equal(app.get(p.id).archived, true);
});
test('Prompt: native reference remains read-only, clone is independent', t => {
  const { root, app } = fixture(t); fs.mkdirSync(path.join(root, 'catalog'));
  fs.writeFileSync(path.join(root, 'catalog', 'native.txt'), 'native');
  app.catalog = [{ id: 'native', kind: 'prompt', file: 'native.txt', name: '参考', group: '内置参考' }]; app.refresh();
  assert.throws(() => app.savePrompt({ content: 'changed' }, 'native'), /只读/);
  const copy = app.clonePrompt('native'); app.savePrompt({ content: 'own' }, copy.id);
  assert.equal(app.get('native').content, 'native');
});
test('Config: preview is read-only; apply and rollback preserve original bytes', t => {
  const { app, home, config } = fixture(t); const p = app.savePrompt({ name: 'test', content: 'Managed instruction', enabled: true });
  const plan = app.preview('append'); assert(plan.content.startsWith('Original baseline'));
  assert.equal(fs.readFileSync(path.join(home, 'config.toml'), 'utf8'), config);
  const tx = app.apply(plan.planId);
  assert.equal(fs.readFileSync(tx.generatedFile, 'utf8'), plan.content);
  assert.equal(C.snapshot(home).parsed.profiles.safe.model, 'other-model');
  app.rollback(tx.id); assert.equal(fs.readFileSync(path.join(home, 'config.toml'), 'utf8'), config);
  assert.equal(app.get(p.id).enabled, true);
});
test('Config: repeated append does not duplicate previously managed instructions', t => {
  const { app } = fixture(t); app.savePrompt({ name: 'one', content: 'UNIQUE CONTENT', enabled: true });
  app.apply(app.preview('append').planId);
  const second = app.preview('append'); assert.equal(second.content.split('UNIQUE CONTENT').length, 2);
});
test('Config: replace leaves the original instruction file untouched', t => {
  const { app, home } = fixture(t); app.savePrompt({ name: 'one', content: 'replacement', enabled: true });
  const plan = app.preview('replace'); assert(!plan.content.includes('Original baseline'));
  app.apply(plan.planId); assert.equal(fs.readFileSync(path.join(home, 'original.md'), 'utf8'), 'Original baseline\n');
});
test('Config: detects edit after preview and refuses apply', t => {
  const { app, home } = fixture(t); app.savePrompt({ name: 'one', content: 'text', enabled: true });
  const plan = app.preview(); fs.appendFileSync(path.join(home, 'config.toml'), '# external\n');
  assert.throws(() => app.apply(plan.planId), /变化/);
});
test('Config: detects selection edit after preview', t => {
  const { app } = fixture(t); const p = app.savePrompt({ name: 'one', content: 'text', enabled: true });
  const plan = app.preview(); app.savePrompt({ content: 'new' }, p.id);
  assert.throws(() => app.apply(plan.planId), /变化/);
});
test('Config: refuses rollback over later manual changes', t => {
  const { app, home } = fixture(t); app.savePrompt({ name: 'one', content: 'text', enabled: true });
  const tx = app.apply(app.preview().planId); fs.appendFileSync(path.join(home, 'config.toml'), '# manual\n');
  assert.throws(() => app.rollback(tx.id), /拒绝覆盖/);
});
test('Config: rollback stack restores append baseline metadata', t => {
  const { app, home, config } = fixture(t); const p = app.savePrompt({ name: 'one', content: 'old', enabled: true });
  const first = app.apply(app.preview().planId); app.savePrompt({ content: 'new' }, p.id);
  const second = app.apply(app.preview().planId); app.rollback(second.id);
  assert.equal(app.preview().content.split('Original baseline').length, 2);
  app.rollback(first.id); assert.equal(fs.readFileSync(path.join(home, 'config.toml'), 'utf8'), config);
});
test('Config: no selected prompt is rejected', t => { const { app } = fixture(t); assert.throws(() => app.preview(), /至少一条/); });
test('Skill: create/install/disable changes only an owned copy', t => {
  const { app, home } = fixture(t);
  const s = app.saveSkill({ content: '---\nname: fixture-skill\ndescription: test\n---\n\nBody\n' });
  const installed = app.installSkill(s.id); assert(fs.existsSync(path.join(installed.installedTarget, 'SKILL.md')));
  assert(S.inside(path.join(home, 'skills'), installed.installedTarget));
  assert.throws(() => app.saveSkill({ content: installed.content }, s.id), /停用/);
  app.disableSkill(s.id); assert(!fs.existsSync(installed.installedTarget)); assert(fs.existsSync(s.path));
});
test('Skill: external edits to installed copy prevent disable', t => {
  const { app } = fixture(t); const s = app.saveSkill({ content: '---\nname: modified-skill\n---\nbody' });
  const installed = app.installSkill(s.id); fs.appendFileSync(path.join(installed.installedTarget, 'SKILL.md'), 'changed');
  assert.throws(() => app.disableSkill(s.id), /外部改动/);
});
test('Skill: bundled reference cannot be installed/disabled through mutable API', t => {
  const { app, root } = fixture(t); const skill = path.join(root, 'readonly', 'sample'); fs.mkdirSync(skill, { recursive: true });
  fs.writeFileSync(path.join(skill, 'SKILL.md'), '---\nname: sample\n---\nbody');
  app.discovery.roots = [{ path: path.dirname(skill), group: '插件缓存' }]; app.refresh();
  const item = app.summary().items.find(i => i.kind === 'skill');
  assert.throws(() => app.installSkill(item.id), /仅能安装/); assert.throws(() => app.disableSkill(item.id), /不是本工具/);
});
test('Skill: folder import preserves supporting files without running them', t => {
  const { app, root } = fixture(t); const src = path.join(root, 'import'); fs.mkdirSync(src);
  fs.writeFileSync(path.join(src, 'SKILL.md'), '---\nname: import-skill\n---\nbody');
  fs.writeFileSync(path.join(src, 'danger.cjs'), 'throw Error("MUST NOT EXECUTE")');
  const plan = app.importSkill(src, true); assert.equal(plan.files.length, 2);
  const s = app.importSkill(src); assert(fs.existsSync(path.join(s.directory, 'danger.cjs')));
});
test('Skill: duplicate discovered name cannot be installed', t => {
  const { app, root } = fixture(t); const src = path.join(root, 'existing'); fs.mkdirSync(src);
  fs.writeFileSync(path.join(src, 'SKILL.md'), '---\nname: duplicate\n---\nbody');
  app.discovery.roots = [{ path: src, group: '只读' }]; app.refresh();
  const s = app.saveSkill({ content: '---\nname: duplicate\n---\nnew' });
  assert.throws(() => app.installSkill(s.id), /同名/);
});
test('Skill: invalid metadata and path escape refused', t => {
  const { app } = fixture(t); assert.throws(() => app.saveSkill({ content: '---\nname: ../../escape\n---\nbody' }), /name/);
  assert.throws(() => S.owned(app.data, '..', 'outside'), /超出/);
  assert.throws(() => app.restorePrompt('no-such-id', '../../escape'), /编号/);
});
test('Recovery: prepared transaction after configuration commit is recognized', t => {
  const { app, root, home } = fixture(t); app.savePrompt({ name: 'recover', content: 'text', enabled: true });
  const tx = app.apply(app.preview().planId); const file = path.join(app.data, 'backups', tx.id, 'meta.json');
  const meta = JSON.parse(fs.readFileSync(file)); meta.status = 'prepared'; fs.writeFileSync(file, JSON.stringify(meta));
  fs.unlinkSync(path.join(app.data, 'active-config.json'));
  const reopened = new Store(root, { codexHome: home, catalog: [], discovery: { roots: [] } });
  assert.equal(reopened.transactions()[0].status, 'applied');
  assert.equal(reopened.transactions()[0].recovered, true);
  assert(reopened.preview().content.includes('Original baseline'));
});
test('Paths: directory junctions are rejected', t => {
  const { root, app } = fixture(t); const src = path.join(root, 'src'); fs.mkdirSync(src);
  const link = path.join(app.data, 'junction'); fs.symlinkSync(src, link, process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(() => S.owned(app.data, 'junction', 'anything'), /符号链接/);
  fs.unlinkSync(link);
});
