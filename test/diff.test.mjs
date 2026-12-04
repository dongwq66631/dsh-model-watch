import test from 'node:test';
import assert from 'node:assert/strict';

import { diffCatalog, groupRoutes, renderNotification } from '../lib/diff.mjs';

// A minimal stand-in for a real provider adapter.
const source = {
  id: 'demo',
  title: 'Demo',
  credentialRef: 'DEMO_KEY',
  classify(model) {
    const keys = Object.keys(model.api || {});
    if (keys.includes('messages')) return { api: 'anthropic-messages', route: 'demo-anthropic', baseURL: 'https://demo', label: 'Anthropic' };
    if (keys.includes('chat-completions')) return { api: 'openai-completions', route: 'demo-cc', baseURL: 'https://demo/v1', label: 'Chat Completions' };
    return null;
  },
  skipReason(model) {
    if (model.type && model.type !== 'chat') return model.type;
    if (!this.classify(model)) return 'unsupported protocol';
    return null;
  },
  toModel(model) {
    return {
      id: model.id,
      name: model.name || model.id,
      contextWindow: model.limit?.context ?? null,
      maxTokens: model.limit?.output ?? null,
      input: ['text'],
    };
  },
  releaseDate: (m) => m.release_date ?? null,
};

const remote = [
  { id: 'known-cc', type: 'chat', api: { 'chat-completions': {} }, limit: { context: 1, output: 1 } },
  { id: 'new-cc', type: 'chat', api: { 'chat-completions': {} }, name: 'New CC', limit: { context: 8, output: 2 }, release_date: '2026-01-01' },
  { id: 'new-anthropic', type: 'chat', api: { messages: {} }, limit: { context: 4, output: 1 } },
  { id: 'google-only', type: 'chat', api: { 'generate-content': {} } },
  { id: 'an-embedding', type: 'embedding', api: {} },
];

test('splits known, new, unsupported and non-chat', () => {
  const { fresh, unsupported, nonChat } = diffCatalog({ remote, source, knownIds: ['known-cc'] });
  assert.deepEqual(fresh.map((m) => m.id).sort(), ['new-anthropic', 'new-cc']);
  assert.deepEqual(unsupported.map((m) => m.id), ['google-only']);
  assert.deepEqual(nonChat.map((m) => m.id), ['an-embedding']);
});

test('carries protocol, route and release metadata onto fresh models', () => {
  const { fresh } = diffCatalog({ remote, source, knownIds: ['known-cc'] });
  const cc = fresh.find((m) => m.id === 'new-cc');
  assert.equal(cc.protocol, 'openai-completions');
  assert.equal(cc.route, 'demo-cc');
  assert.equal(cc.release, '2026-01-01');
  assert.equal(cc.contextWindow, 8);
});

test('groupRoutes produces one route per protocol, sorted', () => {
  const groups = groupRoutes(remote.filter((m) => m.type === 'chat' && source.classify(m)), source);
  assert.deepEqual(groups.map((g) => g.route), ['demo-anthropic', 'demo-cc']);
  assert.equal(groups[1].displayName, 'Demo (Chat Completions)');
  assert.equal(groups[1].credentialRef, 'DEMO_KEY');
  assert.deepEqual(groups[1].models.map((m) => m.id), ['known-cc', 'new-cc']);
});

test('notification text names the models and the next step', () => {
  const { fresh } = diffCatalog({ remote, source, knownIds: ['known-cc'] });
  const applied = renderNotification({ source, fresh, applied: false });
  assert.match(applied, /2 model\(s\)/);
  assert.match(applied, /--apply/);
  assert.match(renderNotification({ source, fresh, applied: true }), /restart DSH/);
});
