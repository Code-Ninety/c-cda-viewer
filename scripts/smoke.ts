// Installs the packed package in an empty folder and uses it the ways a stranger would.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { npm } from './npm.ts';

const { name, version } = JSON.parse(readFileSync('package.json', 'utf8')) as {
  name: string;
  version: string;
};
const tsc = resolve('node_modules/typescript/bin/tsc');
const folder = mkdtempSync(join(tmpdir(), 'smoke-'));
try {
  const [packed] = JSON.parse(
    npm(['pack', '--json', '--ignore-scripts', '--loglevel=error', '--pack-destination', folder]),
  ) as { filename: string }[];
  assert(packed);
  writeFileSync(join(folder, 'package.json'), '{ "private": true, "type": "module" }');
  npm(['install', '--ignore-scripts', '--no-audit', '--no-fund', `./${packed.filename}`], folder);

  // Library, and its types as a strict user sees them.
  const record = `<ClinicalDocument xmlns="urn:hl7-org:v3"><templateId root="2.16.840.1.113883.10.20.22.1.1" extension="2015-08-01"/><title>Note</title></ClinicalDocument>`;
  writeFileSync(
    join(folder, 'use.ts'),
    `import { checkDocument, readDocument, toText } from '${name}';
const document = readDocument('${record}');
const title: string | null = document.title;
const rule: string | undefined = checkDocument(document).findings[0]?.rule;
if (title !== 'Note' || rule === undefined || !toText(document).includes('Note')) throw new Error('wrong answer');
`,
  );
  const strict = ['--strict', '--module', 'nodenext', '--target', 'es2023', '--types', ''];
  execFileSync(process.execPath, [tsc, ...strict, 'use.ts'], { cwd: folder, stdio: 'inherit' });
  execFileSync(process.execPath, ['use.js'], { cwd: folder, stdio: 'inherit' });

  // Command: exit codes, output, standard input.
  const [view, check] = [command(['-'], record), command(['--check', '-'], record)];
  assert.equal(view.status, 0);
  assert.match(view.stdout, /^Note$/m);
  assert.equal(check.status, 1);
  assert.match(check.stdout, /^-:1:1: ClinicalDocument must have .+ \[1198-\d+\]$/m);
  assert.equal(command(['--version']).stdout, `${version}\n`);
  assert.equal(command(['no-such-file']).status, 2);
  assert.equal(command(['--page']).stdout, readFileSync('dist-page/index.html', 'utf8'));

  console.log(`${packed.filename}: library, types, command and page work`);
} finally {
  rmSync(folder, { recursive: true, force: true });
}

function command(args: string[], input = '') {
  const cli = process.env['npm_execpath'] ?? '';
  const all = [cli, 'exec', '--offline', '--no', '--', name, ...args];
  return spawnSync(process.execPath, all, {
    cwd: folder,
    input,
    encoding: 'utf8',
    timeout: 30_000,
  });
}
