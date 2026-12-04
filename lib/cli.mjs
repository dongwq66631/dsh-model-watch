import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

import { readBundledCatalog } from './catalog.mjs';
import { resolveCredential, dshHome as defaultDshHome } from './credentials.mjs';
import { getJson } from './http.mjs';
import { diffCatalog, groupRoutes, renderMarkdown, renderNotification } from './diff.mjs';
import { buildBlock, splicePatch, managedIds, writePatchFile } from './patch.mjs';
import { loadState, saveState, saveSnapshot, writeReport } from './state.mjs';
import { notifyFeishu, notifyWebhook } from './notify.mjs';

export const VERSION = '0.1.0';

const HELP = `dsh-model-watch ${VERSION}

Find models a provider serves but DSH's bundled catalog does not know about,
optionally write them into a DSH profile, and notify you.

  dsh-model-watch                       report only (exit 2 when new models exist)
  dsh-model-watch --apply               write them into the profile's cordis.patch.yml
  dsh-model-watch --notify              also send a notification
  dsh-model-watch --json                machine-readable report

Options
  --profile <name>     DSH profile to read/write        (default: desktop)
  --dsh-home <dir>     DSH home                        (default: $DSH_HOME or ~/.dsh)
  --source <id>        provider source                 (default: opencode-go)
  --reasoning          also emit reasoningEfforts from the provider's capabilities
  --to <open-id>       Feishu recipient open_id        (default: $LARK_NOTIFY_TO)
  --webhook <url>      POST the report as JSON instead
  --reset              forget state-side knowledge before comparing
  -h, --help
  -v, --version

Exit codes: 0 nothing new · 2 new models found · 1 error · 3 write rolled back
`;

function parseArgs(argv) {
  const opts = {
    apply: false, notify: false, json: false, reasoning: false, reset: false,
    profile: 'desktop', dshHome: null, source: 'opencode-go', to: null, webhook: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    switch (a) {
      case '--apply': opts.apply = true; break;
      case '--notify': opts.notify = true; break;
      case '--json': opts.json = true; break;
      case '--reasoning': opts.reasoning = true; break;
      case '--reset': opts.reset = true; break;
      case '--help': case '-h': opts.help = true; break;
      case '--version': case '-v': opts.version = true; break;
      case '--profile': opts.profile = argv[++i]; break;
      case '--dsh-home': opts.dshHome = argv[++i]; break;
      case '--source': opts.source = argv[++i]; break;
      case '--to': opts.to = argv[++i]; break;
      case '--webhook': opts.webhook = argv[++i]; break;
      default:
        if (a.startsWith('-')) throw new Error(`unknown option ${a}`);
    }
  }
  return opts;
}

const SOURCES = {
  'opencode-go': () => import('./sources/opencode-go.mjs').then((m) => m.default),
};

/** PyYAML when available — the check that keeps a bad block off disk. */
function yamlValidator() {
  const candidates = [
    process.env.PYTHON,
    path.join(os.homedir(), '.workbuddy/binaries/python/envs/default/Scripts/python.exe'),
    'python', 'python3',
  ].filter(Boolean);
  return (file) => {
    for (const py of candidates) {
      try {
        execFileSync(py, ['-c', 'import sys,yaml;yaml.safe_load(open(sys.argv[1],encoding="utf-8"))', file], { stdio: 'pipe' });
        return;
      } catch (e) {
        if (/no module named|not recognized|cannot find/i.test(String(e.stderr || e.message))) continue;
        throw e;
      }
    }
  };
}

export async function run(argv = process.argv.slice(2)) {
  const opts = parseArgs(argv);
  if (opts.help) { process.stdout.write(HELP); return 0; }
  if (opts.version) { process.stdout.write(`${VERSION}\n`); return 0; }

  const home = opts.dshHome || defaultDshHome();
  const load = SOURCES[opts.source];
  if (!load) throw new Error(`unknown source "${opts.source}" (known: ${Object.keys(SOURCES).join(', ')})`);
  const source = await load();

  const cred = resolveCredential(source.credentialRef, { home });
  if (!cred.value) {
    throw new Error(`missing credential ${source.credentialRef} (env var, or refs: in ${path.join(home, '.credentials.yaml')})`);
  }

  const patchFile = path.join(home, 'profiles', opts.profile, 'cordis.patch.yml');
  if (!fs.existsSync(patchFile)) throw new Error(`profile "${opts.profile}" not found: ${patchFile}`);
  const patchText = fs.readFileSync(patchFile, 'utf8');

  const bundled = readBundledCatalog(source.catalogEntry);
  const written = managedIds(patchText, source.id);
  const state = loadState(home, opts.profile);
  const knownIds = [
    ...bundled.ids,
    ...written,
    ...(opts.reset ? [] : (state.known || [])),
  ];

  const payload = await getJson(source.modelsUrl, source.headers(cred.value));
  const remote = Array.isArray(payload.data) ? payload.data : [];
  saveSnapshot(home, source.id, payload);

  const { fresh, routable, unsupported, nonChat } = diffCatalog({ remote, source, knownIds });

  let applied = null;
  if (opts.apply && fresh.length) {
    const block = buildBlock(
      groupRoutes(routable.filter((m) => !bundled.ids.includes(m.id)), source, { reasoning: opts.reasoning }),
      source.id,
      `generated by dsh-model-watch — edits here are overwritten on the next --apply`,
    );
    const next = splicePatch(patchText, block, { pluginId: 'llm-pi-ai', sourceId: source.id });
    applied = writePatchFile(patchFile, next, { validate: yamlValidator() });
  }

  // Remember the profiles' own view only: bundled ids plus what this tool wrote.
  saveState(home, opts.profile, { known: [...new Set([...bundled.ids, ...managedIds(
    opts.apply ? fs.readFileSync(patchFile, 'utf8') : patchText, source.id)])] });

  const markdown = renderMarkdown({
    source, remoteCount: remote.length, bundledCount: bundled.ids.length,
    fresh, unsupported, nonChat, applied: Boolean(applied), profile: opts.profile,
  });
  writeReport(home, source.id, markdown);

  if (opts.notify && fresh.length) {
    const text = renderNotification({ source, fresh, applied: Boolean(applied) });
    const to = opts.to || process.env.LARK_NOTIFY_TO;
    try {
      if (opts.webhook) await notifyWebhook(opts.webhook, text);
      else if (to) notifyFeishu({ to, text });
      else process.stderr.write('--notify needs --to <open_id>, $LARK_NOTIFY_TO, or --webhook <url>\n');
    } catch (e) {
      process.stderr.write(`notification failed: ${String(e.stderr || e.message).slice(0, 300)}\n`);
    }
  }

  if (opts.json) {
    process.stdout.write(`${JSON.stringify({
      source: source.id, profile: opts.profile, catalogSource: bundled.source,
      bundled: bundled.ids.length, remote: remote.length,
      fresh, unsupported, nonChat, applied,
    }, null, 2)}\n`);
  } else {
    process.stdout.write(markdown);
    if (applied) process.stdout.write(`\nbackup: ${applied.backup}\nrestart DSH to pick the new models up.\n`);
    if (!fresh.length) process.stdout.write('\nnothing new.\n');
    else if (!applied) process.stdout.write('\nrun with --apply to write these into DSH.\n');
  }

  return fresh.length ? 2 : 0;
}
