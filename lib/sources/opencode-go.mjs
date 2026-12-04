/**
 * OpenCode Go (`https://opencode.ai/zen/go`) — the first supported source.
 *
 * A source describes four things and nothing else: how to ask the provider for
 * its catalog, how to map a provider model onto a pi-ai protocol, which DSH
 * route each protocol gets, and how to authenticate the discovery request.
 * Adding another provider means adding one file like this.
 */

const BASE_BY_API = {
  'anthropic-messages': 'https://opencode.ai/zen/go',
  'openai-completions': 'https://opencode.ai/zen/go/v1',
  'openai-responses': 'https://opencode.ai/zen/go/v1',
};

const ROUTE_BY_API = {
  'anthropic-messages': 'opencode-go-anthropic',
  'openai-completions': 'opencode-go-cc',
  'openai-responses': 'opencode-go-responses',
};

const LABEL_BY_API = {
  'anthropic-messages': 'Anthropic',
  'openai-completions': 'Chat Completions',
  'openai-responses': 'Responses',
};

// Wire names the provider publishes under `api`.
const API_KEY_TO_API = {
  messages: 'anthropic-messages',
  'chat-completions': 'openai-completions',
  responses: 'openai-responses',
};

const THINKING_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];

export default {
  id: 'opencode-go',
  title: 'OpenCode Go',
  credentialRef: 'OPENCODE_GO_API_KEY',
  modelsUrl: 'https://opencode.ai/zen/go/v1/models',
  catalogEntry:
    'dsh/node_modules/@earendil-works/pi-ai/dist/providers/data/opencode-go.json',

  headers: (key) => ({ Authorization: `Bearer ${key}`, accept: 'application/json' }),

  /** @returns {{api: string, route: string, baseURL: string, label: string}|null} */
  classify(model) {
    const named = Object.keys(model.api || {});
    const preferred = model.recommended_api;
    const order = preferred ? [preferred, ...named] : named;
    for (const key of order) {
      const api = API_KEY_TO_API[key];
      if (api) {
        return { api, route: ROUTE_BY_API[api], baseURL: BASE_BY_API[api], label: LABEL_BY_API[api] };
      }
    }
    return null; // google generate-content / interactions, embeddings, classifiers
  },

  /** Models that never belong in a chat picker, reported separately. */
  skipReason(model) {
    if (model.type && model.type !== 'chat') return model.type;
    if (!this.classify(model)) {
      const apis = Object.keys(model.api || {});
      return `unsupported protocol (${apis.join(', ') || 'none'})`;
    }
    return null;
  },

  /** Provider payload → the fields DSH's model schema accepts. */
  toModel(model, { reasoning = false } = {}) {
    const input = (model.modalities?.input || []).some((m) => String(m).startsWith('image'))
      ? ['text', 'image']
      : ['text'];
    const out = {
      id: model.id,
      name: model.name || model.id,
      contextWindow: model.limit?.context ?? null,
      maxTokens: model.limit?.output ?? null,
      input,
    };
    if (reasoning) {
      const levels = model.capabilities?.reasoning?.effort;
      if (Array.isArray(levels) && levels.length) {
        const valid = levels.filter((l) => THINKING_LEVELS.includes(l));
        if (valid.length) out.reasoningEfforts = Object.fromEntries(valid.map((l) => [l, l]));
      }
    }
    return out;
  },

  releaseDate: (model) => model.release_date || null,
};
