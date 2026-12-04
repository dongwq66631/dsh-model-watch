import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** `~/.dsh`, honouring DSH_HOME. */
export function dshHome(env = process.env) {
  return env.DSH_HOME || path.join(os.homedir(), '.dsh');
}

/**
 * Resolve a credential the way DSH does: an environment variable of the same
 * name wins, then the `refs:` map in `~/.dsh/.credentials.yaml`.
 *
 * Deliberately read-only — this tool never writes credentials.
 */
export function resolveCredential(ref, { env = process.env, home = dshHome(env) } = {}) {
  if (env[ref]) return { value: env[ref], source: `env:${ref}` };

  const file = path.join(home, '.credentials.yaml');
  if (!fs.existsSync(file)) return { value: null, source: null };

  const lines = fs.readFileSync(file, 'utf8').split('\n');
  let inRefs = false;
  for (const line of lines) {
    if (/^refs:\s*$/.test(line)) { inRefs = true; continue; }
    if (inRefs && /^\S/.test(line)) break;               // left the refs block
    if (!inRefs) continue;
    const hit = line.match(new RegExp(`^\\s+${ref}:\\s*(.+?)\\s*$`));
    if (hit) return { value: hit[1].replace(/^["']|["']$/g, ''), source: file };
  }
  return { value: null, source: null };
}
