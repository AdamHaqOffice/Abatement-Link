import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
function jsxFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((item) => {
    const filename = path.join(dir, item.name);
    return item.isDirectory() ? jsxFiles(filename) : filename.endsWith('.jsx') ? [filename] : [];
  });
}

test('Vite uses the React JSX plugin with automatic runtime', () => {
  const config = fs.readFileSync(path.join(root, 'vite.config.mjs'), 'utf8');
  assert.match(config, /from ['"]@vitejs\/plugin-react['"]/);
  assert.match(config, /plugins:\s*\[react\(\)\]/);
});

test('All JSX entrypoints retain an explicit React import for classic-runtime compatibility', () => {
  const jsx = jsxFiles(path.join(root, 'src'));
  assert.ok(jsx.length >= 8, 'Expected all app JSX modules to be present');
  for (const filename of jsx) {
    const contents = fs.readFileSync(filename, 'utf8');
    assert.match(contents, /import\s+React(?:\s*,|\s+from)\s*.*?['"]react['"]/, `Missing React namespace in ${path.relative(root, filename)}`);
  }
});
