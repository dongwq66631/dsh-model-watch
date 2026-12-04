/**
 * Pure comparison logic — no I/O, so it is the part worth testing hard.
 */

/**
 * Split the provider's catalog into "DSH already knows", "DSH should now be
 * told about", and "cannot be routed through pi-ai at all".
 *
 * @param {object} input
 * @param {object[]} input.remote      provider payload entries
 * @param {object}   input.source      source adapter
 * @param {Iterable<string>} input.knownIds  ids DSH already knows (bundled + managed + state)
 */
export function diffCatalog({ remote, source, knownIds }) {
  const known = new Set(knownIds);
  const routable = [];
  const unsupported = [];
  const nonChat = [];

  for (const model of remote) {
    const skip = source.skipReason(model);
    if (skip) {
      if (model.type && model.type !== 'chat') nonChat.push({ id: model.id, type: model.type });
      else unsupported.push({ id: model.id, reason: skip });
      continue;
    }
    routable.push(model);
  }

  const fresh = routable
    .filter((m) => !known.has(m.id))
    .map((m) => {
      const shape = source.classify(m);
      return {
        ...source.toModel(m),
        protocol: shape.api,
        route: shape.route,
        release: source.releaseDate(m),
      };
    });

  return { fresh, routable, unsupported, nonChat };
}

/** Group models into the route definitions the patch block needs. */
export function groupRoutes(models, source, { reasoning = false } = {}) {
  const groups = new Map();
  for (const model of models) {
    const shape = source.classify(model);
    if (!groups.has(shape.route)) {
      groups.set(shape.route, {
        route: shape.route,
        api: shape.api,
        baseURL: shape.baseURL,
        displayName: `${source.title} (${shape.label})`,
        credentialRef: source.credentialRef,
        models: [],
      });
    }
    groups.get(shape.route).models.push(source.toModel(model, { reasoning }));
  }
  return [...groups.values()].sort((a, b) => a.route.localeCompare(b.route));
}

export function renderMarkdown({ source, remoteCount, bundledCount, fresh, unsupported, nonChat, applied, profile }) {
  const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
  const out = [
    `# ${source.title} new-model check — ${stamp}`,
    '',
    `provider ${remoteCount} models · DSH bundled catalog ${bundledCount} · routable new ${fresh.length}`,
  ];
  if (fresh.length) {
    out.push('', '| model | name | protocol | context | output | released |', '|---|---|---|---|---|---|');
    for (const m of fresh) {
      out.push(`| ${m.id} | ${m.name} | ${m.protocol} | ${m.contextWindow ?? '-'} | ${m.maxTokens ?? '-'} | ${m.release ?? '-'} |`);
    }
  }
  if (unsupported.length) out.push('', `not routable by pi-ai: ${unsupported.map((m) => `${m.id} (${m.reason})`).join(', ')}`);
  if (nonChat.length) out.push('', `non-chat models: ${nonChat.map((m) => `${m.id} (${m.type})`).join(', ')}`);
  if (applied) out.push('', `written to profile \`${profile}\` — restart DSH to see them.`);
  return `${out.join('\n')}\n`;
}

export function renderNotification({ source, fresh, applied }) {
  const lines = [`[${source.title}] ${fresh.length} model(s) DSH does not know about:`];
  for (const m of fresh) lines.push(`· ${m.id} — ${m.name} (${m.protocol}, ctx ${m.contextWindow ?? '?'})`);
  lines.push('');
  lines.push(applied
    ? 'Written to cordis.patch.yml — restart DSH to pick them up.'
    : 'Run `dsh-model-watch --apply` to add them to DSH, then restart it.');
  return lines.join('\n');
}
