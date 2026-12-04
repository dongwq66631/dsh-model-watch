/**
 * Reading and writing the managed block inside a DSH profile's cordis.patch.yml.
 *
 * DSH routes are configuration, not runtime state: `cordis.patch.yml` is the
 * only source of truth for what a provider serves. So "adding models" always
 * means editing that file, which is why this module is the riskiest part of the
 * package and treats the file defensively — backup, splice, validate, roll back.
 */

import fs from 'node:fs';

export function markers(sourceId) {
  return {
    begin: `# >>> ${sourceId} auto-sync`,
    end: `# <<< ${sourceId} auto-sync`,
  };
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Model ids currently written into the managed block, in file order. */
export function managedIds(text, sourceId) {
  const { begin, end } = markers(sourceId);
  const m = text.match(new RegExp(`${escapeRe(begin)}[\\s\\S]*?${escapeRe(end)}`));
  if (!m) return [];
  const ids = [];
  for (const line of m[0].split('\n')) {
    const hit = line.match(/^\s*-\s*id:\s*([A-Za-z0-9._:-]+)\s*$/);
    if (hit) ids.push(hit[1]);
  }
  return ids;
}

/**
 * Render the managed block at relative indentation (0 = a provider key).
 * @param {Array<{route: string, api: string, baseURL: string, label: string, credentialRef: string, models: object[]}>} routes
 */
export function buildBlock(routes, sourceId, note = null) {
  const { begin, end } = markers(sourceId);
  const lines = [begin];
  if (note) lines.push(`# ${note}`);
  for (const route of routes) {
    lines.push(`${route.route}:`);
    lines.push(`  displayName: ${route.displayName}`);
    if (route.credentialRef) lines.push(`  apiKeyEnv: ${route.credentialRef}`);
    lines.push(`  api: ${route.api}`);
    lines.push(`  baseURL: ${route.baseURL}`);
    lines.push('  models:');
    for (const m of route.models) {
      lines.push(`    - id: ${m.id}`);
      if (m.name && m.name !== m.id) lines.push(`      name: ${JSON.stringify(m.name)}`);
      if (m.contextWindow) lines.push(`      contextWindow: ${m.contextWindow}`);
      if (m.maxTokens) lines.push(`      maxTokens: ${m.maxTokens}`);
      if (m.input?.length) lines.push(`      input: [${m.input.join(', ')}]`);
      if (m.reasoningEfforts && typeof m.reasoningEfforts === 'object') {
        lines.push('      reasoningEfforts:');
        for (const [level, wire] of Object.entries(m.reasoningEfforts)) {
          lines.push(`        ${level}: ${wire === null ? 'null' : wire}`);
        }
      }
    }
  }
  lines.push(end);
  return lines.join('\n');
}

/**
 * Replace (or insert) the managed block under `providers:` of the patch entry
 * that configures the LLM adapter. Existing block is always removed first, so
 * repeated runs converge instead of stacking.
 */
export function splicePatch(text, block, { pluginId = 'llm-pi-ai', sourceId }) {
  const { begin, end } = markers(sourceId);
  // Drop every existing managed block.
  let out = text.replace(
    new RegExp(`\\n?[ \\t]*${escapeRe(begin)}[\\s\\S]*?${escapeRe(end)}[ \\t]*\\n?`, 'g'),
    '\n',
  );

  const lines = out.split('\n');
  const idLine = lines.findIndex((l) =>
    new RegExp(`^\\s*-\\s*id:\\s*['"]?${escapeRe(pluginId)}['"]?\\s*$`).test(l),
  );
  if (idLine < 0) {
    throw new Error(`no \`- id: ${pluginId}\` entry in this profile's cordis.patch.yml`);
  }

  let providersLine = -1;
  for (let i = idLine; i < lines.length && i < idLine + 16; i++) {
    if (/^\s*providers:\s*$/.test(lines[i])) { providersLine = i; break; }
  }
  if (providersLine < 0) {
    throw new Error(`the \`- id: ${pluginId}\` entry has no \`providers:\` mapping to extend`);
  }

  const indent = (lines[providersLine].match(/^\s*/) || [''])[0] + '  ';
  const body = block.split('\n').map((l) => (l ? indent + l : ''));
  lines.splice(providersLine + 1, 0, ...body);
  return lines.join('\n').replace(/\n{3,}/g, '\n\n');
}

/**
 * Write `next` over `file`, keeping a timestamped backup. The validator runs
 * against the written file; on failure the backup is restored and the error
 * rethrown, so a bad block can never survive on disk.
 */
export function writePatchFile(file, next, { validate } = {}) {
  const backup = `${file}.bak-${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12)}`;
  fs.copyFileSync(file, backup);
  fs.writeFileSync(file, next);
  if (!validate) return { backup, validated: null };
  try {
    validate(file);
    return { backup, validated: true };
  } catch (e) {
    fs.copyFileSync(backup, file);
    throw Object.assign(new Error(`generated YAML failed validation, rolled back: ${String(e.stderr || e.message).slice(0, 400)}`), { backup });
  }
}
