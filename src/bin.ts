#!/usr/bin/env node
import { createReadStream, readFileSync } from 'node:fs';
import { run } from './command.ts';
import { LIMITS } from './core/xml.ts';
import { readBytes } from './read.ts';

// A reader that stops early, such as `head`, is not an error.
process.stdout.on('error', (error: NodeJS.ErrnoException) => {
  process.exit(error.code === 'EPIPE' ? 0 : 2);
});

const { version } = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
) as { version: string };

process.exitCode = await run(process.argv.slice(2), {
  version,
  read: (path) => readBytes(path === '-' ? process.stdin : createReadStream(path), LIMITS.size),
  page: () => readFileSync(new URL('../dist-page/index.html', import.meta.url), 'utf8'),
  out: (text) => process.stdout.write(text),
  err: (text) => process.stderr.write(text),
});
