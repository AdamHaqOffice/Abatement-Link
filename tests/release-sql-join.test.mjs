import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readdirSync } from 'node:fs';

// Regression guard: v2.28 originally used an incomplete JOIN before ON CONFLICT.
test('SQL migrations never use a bare JOIN (VALUES ...) without an ON clause', () => {
  const files = readdirSync(new URL('../database/', import.meta.url)).filter(name => name.endsWith('.sql'));
  for (const name of files) {
    const sql = readFileSync(new URL('../database/' + name, import.meta.url), 'utf8');
    assert.doesNotMatch(sql, /(^|\n)\s*join\s*\(values\b/i, name);
  }
});
