const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
test('UI: blue palette and more readable typography', () => {
  const r = spawnSync(process.execPath, ['scripts/probe-theme.cjs', 'public/style.css'], { cwd: root, encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), {
    accent: '#3568df', bodyFont: '14px', listDescriptionFont: '12.5px',
    listDescriptionLineHeight: '1.65', metadataFont: '12px', editorFont: '13px',
    buttonPadding: '7px 11px'
  });
  const css = fs.readFileSync(path.join(root, 'public/style.css'), 'utf8');
  assert(!/--green|--lime|#315b48|#315c49|#7da988|#dfead8|#e8eee8/i.test(css));
  assert(fs.readFileSync(path.join(root, 'public/favicon.svg'), 'utf8').includes('#3568df'));
  assert(!/(?:^|[;{])\s*zoom\s*:/.test(css));
  assert(!/transform\s*:\s*scale\(/.test(css));
});
