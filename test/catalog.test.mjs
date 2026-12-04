import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { catalogIds, readAsarFile, readBundledCatalog } from '../lib/catalog.mjs';
import { resolveCredential } from '../lib/credentials.mjs';
import source from '../lib/sources/opencode-go.mjs';

test('catalogIds flattens the per-protocol layout', () => {
  const { ids, apiById } = catalogIds({
    'openai-completions': { 'chat:a': { id: 'a' }, 'chat:b': { id: 'b' } },
    'anthropic-messages': { 'chat:c': { id: 'c' } },
  });
  assert.deepEqual(ids.sort(), ['a', 'b', 'c']);
  assert.equal(apiById.get('c'), 'anthropic-messages');
});

test('readBundledCatalog reports "not found" instead of throwing', () => {
  const out = readBundledCatalog('does/not/exist.json', { roots: ['/nonexistent-root'] });
  assert.deepEqual(out.ids, []);
  assert.equal(out.source, null);
});

test('readAsarFile reads a synthetic archive', () => {
  // Build the smallest valid asar: header pickle (json) + payload.
  const payload = Buffer.from('{"hello":"world"}', 'utf8');
  const json = Buffer.from(JSON.stringify({
    files: { 'x.json': { size: payload.length, offset: '0' } },
  }), 'utf8');
  const jsonRegion = Buffer.alloc(8 + json.length);
  jsonRegion.writeUInt32LE(json.length + 4, 0); // payload size (json + size field)
  jsonRegion.writeUInt32LE(json.length, 4);     // json length
  json.copy(jsonRegion, 8);

  // headerPickleSize counts the pickle's own 8-byte prefix, matching real archives.
  const headerPickleSize = jsonRegion.length;
  const sizeBuf = Buffer.alloc(8);
  sizeBuf.writeUInt32LE(4, 0);
  sizeBuf.writeUInt32LE(headerPickleSize, 4);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dmw-asar-'));
  const file = path.join(dir, 'app.asar');
  fs.writeFileSync(file, Buffer.concat([sizeBuf, jsonRegion, payload]));

  assert.equal(readAsarFile(file, 'x.json'), '{"hello":"world"}');
  assert.equal(readAsarFile(file, 'missing.json'), null);
});

test('opencode-go maps each published protocol onto a route', () => {
  const chat = source.classify({ api: { 'chat-completions': {} }, recommended_api: 'chat-completions' });
  assert.deepEqual([chat.api, chat.route], ['openai-completions', 'opencode-go-cc']);

  const anthropic = source.classify({ api: { messages: {} } });
  assert.deepEqual([anthropic.api, anthropic.route], ['anthropic-messages', 'opencode-go-anthropic']);

  const responses = source.classify({ api: { responses: {} } });
  assert.deepEqual([responses.api, responses.route], ['openai-responses', 'opencode-go-responses']);

  assert.equal(source.classify({ api: { 'generate-content': {} } }), null);
});

test('opencode-go skips embeddings and classifiers, and keeps image input', () => {
  assert.equal(source.skipReason({ type: 'embedding', api: {} }), 'embedding');
  assert.match(source.skipReason({ type: 'chat', api: { 'generate-content': {} } }), /unsupported protocol/);

  const model = source.toModel({
    id: 'm',
    limit: { context: 10, output: 5 },
    modalities: { input: ['text', 'image/png'] },
    capabilities: { reasoning: { effort: ['low', 'high', 'weird'] } },
  }, { reasoning: true });
  assert.deepEqual(model.input, ['text', 'image']);
  assert.deepEqual(model.reasoningEfforts, { low: 'low', high: 'high' });
});

test('resolveCredential prefers the environment, then refs in .credentials.yaml', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dmw-cred-'));
  fs.writeFileSync(path.join(dir, '.credentials.yaml'), [
    'version: 1',
    'refs:',
    '  DEMO_KEY: from-file-token',
    '  OTHER: x',
    'tables: {}',
  ].join('\n'));

  assert.equal(resolveCredential('DEMO_KEY', { env: {}, home: dir }).value, 'from-file-token');
  assert.equal(resolveCredential('DEMO_KEY', { env: { DEMO_KEY: 'from_env' }, home: dir }).value, 'from_env');
  assert.equal(resolveCredential('NOPE', { env: {}, home: dir }).value, null);
});
