#!/usr/bin/env node
import { run } from '../lib/cli.mjs';

try {
  const code = await run(process.argv.slice(2));
  process.exit(code);
} catch (e) {
  process.stderr.write(`dsh-model-watch: ${e.message}\n`);
  process.exit(1);
}
