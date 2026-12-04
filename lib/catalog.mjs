/**
 * Reading DSH's bundled pi-ai model catalog.
 *
 * DSH ships every provider catalog as a static JSON inside the app archive
 * (`app.asar` on Windows/Linux, inside the .app bundle on macOS). That file is
 * what the model picker knows about, and it only changes when DSH is updated.
 * Comparing it against what the provider serves today is the whole point of
 * this package.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Candidate DSH install roots per platform, most specific first. */
export function defaultDshRoots({ home = os.homedir(), env = process.env } = {}) {
  const roots = [];
  if (env.DSH_APP_ROOT) roots.push(env.DSH_APP_ROOT);
  if (process.platform === 'win32') {
    roots.push(path.join(home, 'AppData/Local/Programs/DeepSeek Harness'));
    roots.push(path.join(env.LOCALAPPDATA || '', 'Programs/DeepSeek Harness'));
    roots.push(path.join(env.PROGRAMFILES || '', 'DeepSeek Harness'));
  } else if (process.platform === 'darwin') {
    roots.push('/Applications/DeepSeek Harness.app/Contents');
    roots.push(path.join(home, 'Applications/DeepSeek Harness.app/Contents'));
  } else {
    roots.push('/opt/DeepSeek Harness');
    roots.push(path.join(home, '.local/share/DeepSeek Harness'));
  }
  return [...new Set(roots.filter(Boolean).filter((r) => fs.existsSync(r)))];
}

/**
 * Read one file out of an Electron asar archive.
 * The format: [u32 4][u32 headerPickleSize][header pickle: u32 jsonSize][json][data...]
 * Offsets in the header are relative to the end of the header pickle.
 */
export function readAsarFile(asarPath, entryPath) {
  const fd = fs.openSync(asarPath, 'r');
  try {
    const sizeBuf = Buffer.alloc(8);
    fs.readSync(fd, sizeBuf, 0, 8, 0);
    const headerPickleSize = sizeBuf.readUInt32LE(4);
    const headerBuf = Buffer.alloc(headerPickleSize);
    fs.readSync(fd, headerBuf, 0, headerPickleSize, 8);

    // Older/newer asar writers disagree by one leading uint32; try both.
    let header = null;
    for (const [jsonStart, sizeAt] of [[8, 4], [4, 0]]) {
      try {
        const jsonSize = headerBuf.readUInt32LE(sizeAt);
        header = JSON.parse(headerBuf.toString('utf8', jsonStart, jsonStart + jsonSize));
        break;
      } catch { /* try next layout */ }
    }
    if (!header) throw new Error(`${asarPath}: unrecognised asar header`);

    let node = header;
    for (const part of entryPath.split('/')) {
      node = node.files?.[part];
      if (!node) return null;
    }
    if (node.files || node.size === undefined) return null;
    const buf = Buffer.alloc(Number(node.size));
    fs.readSync(fd, buf, 0, buf.length, 8 + headerPickleSize + Number(node.offset || 0));
    return buf.toString('utf8');
  } finally {
    fs.closeSync(fd);
  }
}

/** Flatten a pi-ai catalog JSON (`{ apiName: { 'chat:model-id': entry } }`) to ids. */
export function catalogIds(catalogJson) {
  const data = typeof catalogJson === 'string' ? JSON.parse(catalogJson) : catalogJson;
  const ids = new Set();
  const apiById = new Map();
  for (const [api, block] of Object.entries(data)) {
    for (const entry of Object.values(block || {})) {
      if (entry && entry.id) {
        ids.add(entry.id);
        apiById.set(entry.id, api);
      }
    }
  }
  return { ids: [...ids], apiById };
}

/**
 * Locate and read the bundled catalog for one provider.
 * @returns {{ids: string[], apiById: Map<string,string>, source: string}}
 */
export function readBundledCatalog(entryPath, { roots = defaultDshRoots() } = {}) {
  for (const root of roots) {
    const unpacked = path.join(root, 'resources/app.asar.unpacked', entryPath);
    if (fs.existsSync(unpacked)) {
      return { ...catalogIds(fs.readFileSync(unpacked, 'utf8')), source: unpacked };
    }
  }
  for (const root of roots) {
    const asar = path.join(root, 'resources/app.asar');
    if (fs.existsSync(asar)) {
      const text = readAsarFile(asar, entryPath);
      if (text) return { ...catalogIds(text), source: `${asar} :: ${entryPath}` };
    }
  }
  return { ids: [], apiById: new Map(), source: null };
}
