const fs = require('node:fs');
const css = fs.readFileSync(process.argv[2], 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
function property(selector, name) {
  const values = [];
  for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!match[1].split(',').map(x => x.trim()).includes(selector)) continue;
    const rule = new RegExp('(?:^|;)\\s*' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*:\\s*([^;]+)').exec(match[2]);
    if (rule) values.push(rule[1].trim());
  }
  return values.at(-1) || null;
}
console.log(JSON.stringify({
  accent: property(':root', '--accent') || property(':root', '--green'),
  bodyFont: property('body', 'font-size') || property(':root', 'font-size'),
  listDescriptionFont: property('.item p', 'font-size'),
  listDescriptionLineHeight: property('.item p', 'line-height'),
  metadataFont: property('.detail-meta', 'font-size'),
  editorFont: property('.field textarea.code', 'font-size'),
  buttonPadding: property('button', 'padding')
}, null, 2));
