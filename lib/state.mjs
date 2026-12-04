import fs from 'node:fs';
import path from 'node:path';

/**
 * Per-profile baseline state.
 *
 * State exists so repeated runs agree on what counts as "already handled":
 * the bundled catalog (what DSH knows) plus the ids this tool has written into
 * the profile. It is per profile on purpose — a model written into one profile
 * must not make another profile believe it already knows that model.
 */
export function stateDir(dshHome) {
  return path.join(dshHome, 'model-watch');
}

export function stateFile(dshHome, profile) {
  return path.join(stateDir(dshHome), `${profile}.json`);
}

export function loadState(dshHome, profile) {
  const file = stateFile(dshHome, profile);
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return { known: [] }; }
}

export function saveState(dshHome, profile, state) {
  fs.mkdirSync(stateDir(dshHome), { recursive: true });
  fs.writeFileSync(stateFile(dshHome, profile), `${JSON.stringify({ ...state, updatedAt: new Date().toISOString() }, null, 1)}\n`);
}

/** Raw provider payload, kept for debugging and offline re-runs. */
export function saveSnapshot(dshHome, sourceId, payload) {
  fs.mkdirSync(stateDir(dshHome), { recursive: true });
  fs.writeFileSync(
    path.join(stateDir(dshHome), `${sourceId}.remote.json`),
    `${JSON.stringify({ fetchedAt: new Date().toISOString(), payload }, null, 1)}\n`,
  );
}

export function writeReport(dshHome, sourceId, markdown) {
  fs.mkdirSync(stateDir(dshHome), { recursive: true });
  fs.writeFileSync(path.join(stateDir(dshHome), `${sourceId}.report.md`), markdown);
}
