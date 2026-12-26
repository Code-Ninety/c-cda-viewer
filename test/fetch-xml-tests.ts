// Fetches the W3C XML conformance tests once, at a fixed hash. Their licence does not let us copy them.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, normalize, sep } from 'node:path';
import { gunzipSync } from 'node:zlib';

const FOLDER = '.official';
const BLOCK = 512;

export default async function setup(): Promise<void> {
  if (existsSync(join(FOLDER, 'xmlconf'))) return;
  const { url, sha256 } = JSON.parse(
    readFileSync(join('test', 'official', 'xml-tests.json'), 'utf8'),
  ) as { url: string; sha256: string };
  const answer = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!answer.ok) throw new Error(`${url} answered ${answer.status}.`);
  const archive = Buffer.from(await answer.arrayBuffer());
  const hash = createHash('sha256').update(archive).digest('hex');
  if (hash !== sha256) throw new Error(`${url} has changed: sha256 ${hash}.`);
  const unfinished = `${FOLDER}-unfinished`;
  rmSync(unfinished, { recursive: true, force: true });
  for (const [name, data] of files(gunzipSync(archive))) {
    const path = normalize(join(unfinished, name));
    if (!path.startsWith(unfinished + sep)) throw new Error(`The archive wants to write ${name}.`);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, data);
  }
  rmSync(FOLDER, { recursive: true, force: true });
  renameSync(unfinished, FOLDER);
}

/** The plain files of a tar archive. */
function* files(tar: Buffer): Generator<[string, Buffer]> {
  for (let at = 0; at + BLOCK <= tar.length; ) {
    const field = (from: number, length: number) =>
      tar.toString('latin1', at + from, at + from + length).split('\0', 1)[0] ?? '';
    const name = field(0, 100);
    if (name === '') return;
    const size = Number.parseInt(field(124, 12), 8);
    const type = field(156, 1);
    const folder = field(257, 5) === 'ustar' ? field(345, 155) : '';
    const start = at + BLOCK;
    if (type === '0' || type === '') {
      yield [folder === '' ? name : `${folder}/${name}`, tar.subarray(start, start + size)];
    }
    at = start + Math.ceil(size / BLOCK) * BLOCK;
  }
}
