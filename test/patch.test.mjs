import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { buildBlock, splicePatch, managedIds, writePatchFile, markers } from '../lib/patch.mjs';

const PROFILE = `# comment kept\n- id: llm-pi-ai\n  name: "@deepseek-ai/dsh-llm-pi-ai"\n  config:\n    providers:\n      opencode-go:\n        apiKeyEnv: OPENCODE_GO_API_KEY\n- id: other\n  name: x\n`;

const routes = [
  {
    route: 'opencode-go-cc', api: 'openai-completions', baseURL: 'https://example/v1',
    displayName: 'Example (Chat Completions)', credentialRef: 'EXAMPLE_KEY',
    models: [
      { id: 'a', name: 'A', contextWindow: 1000, maxTokens: 100, input: ['text', 'image'] },
      { id: 'b', name: 'b', contextWindow: 2000, maxTokens: 200, input: ['text'] },
    ],
  },
];

test('buildBlock renders only the fields DSH accepts', () => {
  const block = buildBlock(routes, 'example', 'generated');
  assert.match(block, /^# >>> example auto-sync$/m);
  assert.match(block, /^opencode-go-cc:$/m);
  assert.match(block, /^    - id: a$/m);
  assert.match(block, /^      input: \[text, image\]$/m);
  assert.doesNotMatch(block, /name: "b"/, 'name equal to id is omitted');
});

test('splicePatch inserts under providers and is idempotent', () => {
  const block = buildBlock(routes, 'example');
  const once = splicePatch(PROFILE, block, { sourceId: 'example' });
  assert.match(once, /providers:\n {6}# >>> example auto-sync/);
  assert.match(once, /opencode-go:\n/, 'existing provider untouched');
  assert.deepEqual(managedIds(once, 'example'), ['a', 'b']);

  const twice = splicePatch(once, block, { sourceId: 'example' });
  assert.equal(twice, once);
});

test('splicePatch replaces a previous block instead of stacking', () => {
  const first = splicePatch(PROFILE, buildBlock(routes, 'example'), { sourceId: 'example' });
  const smaller = buildBlock([{ ...routes[0], models: [routes[0].models[0]] }], 'example');
  const next = splicePatch(first, smaller, { sourceId: 'example' });
  assert.deepEqual(managedIds(next, 'example'), ['a']);
  assert.equal(next.match(/auto-sync/g).length, 2, 'exactly one begin and one end marker');
});

test('keeps unrelated comments and entries', () => {
  const out = splicePatch(PROFILE, buildBlock(routes, 'example'), { sourceId: 'example' });
  assert.match(out, /^# comment kept$/m);
  assert.match(out, /^- id: other$/m);
});

test('refuses a profile without the adapter entry', () => {
  assert.throws(
    () => splicePatch('- id: other\n  name: x\n', buildBlock(routes, 'example'), { sourceId: 'example' }),
    /no `- id: llm-pi-ai` entry/,
  );
});

test('refuses when providers: is missing', () => {
  const text = '- id: llm-pi-ai\n  name: x\n  config:\n    other: 1\n';
  assert.throws(() => splicePatch(text, buildBlock(routes, 'example'), { sourceId: 'example' }), /no `providers:`/);
});

test('markers are source-scoped', () => {
  assert.deepEqual(markers('a'), { begin: '# >>> a auto-sync', end: '# <<< a auto-sync' });
});

test('writePatchFile restores the backup when validation fails', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dmw-'));
  const file = path.join(dir, 'cordis.patch.yml');
  fs.writeFileSync(file, 'original\n');
  assert.throws(
    () => writePatchFile(file, 'broken\n', { validate: () => { throw new Error('bad yaml'); } }),
    /rolled back/,
  );
  assert.equal(fs.readFileSync(file, 'utf8'), 'original\n');
  assert.ok(fs.readdirSync(dir).some((f) => f.includes('.bak-')), 'backup kept');
});
