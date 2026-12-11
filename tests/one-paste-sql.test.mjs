import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const dir = new URL('../database/', import.meta.url);
const combined = readFileSync(new URL('abatement-link-v2-37-ONE-PASTE-P1-P2.sql', dir), 'utf8');
const p1 = readFileSync(new URL('abatement-link-v2-37-p1-safety.sql', dir), 'utf8');
const p2 = readFileSync(new URL('abatement-link-v2-37-p2-subscriptions.sql', dir), 'utf8');
const unwrap = text => text.split('\n').filter(line => !['BEGIN;','COMMIT;'].includes(line.trim())).filter(line => !/^\s*--/.test(line)).join('\n').trim();
const stripComments = text => text.split('\n').filter(line => !/^\s*--/.test(line)).join('\n').trim();
test('One-paste SQL includes complete original P1 then P2 in order', () => {
  assert.ok(stripComments(combined).includes(unwrap(p1).replace(/^\s+/,'')));
  assert.ok(stripComments(combined).includes(unwrap(p2).replace(/^\s+/,'')));
  assert.ok(combined.indexOf('block_device_delete_with_history') < combined.indexOf('project_notification_subscriptions'));
});
test('One-paste SQL has one top-level transaction and required schema preflight', () => {
  assert.equal(combined.split('\n').filter(l => l.trim() === 'BEGIN;').length,1);
  assert.equal(combined.split('\n').filter(l => l.trim() === 'COMMIT;').length,1);
  assert.match(combined, /to_regclass\('public\.project_closeouts'\)/);
  assert.match(combined, /to_regprocedure\('public\.can_access_project\(uuid\)'\)/);
  assert.match(combined, /NOTIFY pgrst, 'reload schema'/);
});
