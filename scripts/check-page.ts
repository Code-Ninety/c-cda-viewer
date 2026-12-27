// Opens the built page in the installed Chrome, reads records with it, and proves that it sends nothing.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const SAMPLES = 'test/official/samples';
const HOSTILE = `<ClinicalDocument xmlns="urn:hl7-org:v3"><title>&lt;img src=x onerror=alert(1)&gt;</title>
<component><structuredBody><component><section><title>&lt;b&gt;Bold&lt;/b&gt;</title><text>
<linkHtml href="javascript:alert(1)">press</linkHtml> <img src="https://example.com/x.png" onerror="alert(1)"/>
<iframe src="https://example.com/"/> <script>alert(1)</script> <content styleCode="x&quot; onclick=&quot;alert(1)">y</content>
</text></section></component></structuredBody></component></ClinicalDocument>`;
const ENTITY = `<!DOCTYPE d [<!ENTITY x SYSTEM "file:///etc/passwd">]><ClinicalDocument xmlns="urn:hl7-org:v3"><title>&x;</title></ClinicalDocument>`;

function table(inside: string): string {
  return `<ClinicalDocument xmlns="urn:hl7-org:v3"><component><structuredBody><component><section><title>T</title><text><table>${inside}</table></text></section></component></structuredBody></component></ClinicalDocument>`;
}

const address = pathToFileURL(resolve('dist-page/index.html')).href;
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(10_000);
  const requests: string[] = [];
  const problems: string[] = [];
  page.on('request', (request) => requests.push(request.url()));
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('dialog', (dialog) => {
    problems.push(`dialog: ${dialog.message()}`);
    void dialog.dismiss();
  });
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(message.text());
  });

  await page.goto(address);
  const file = page.getByLabel('Open a health record');
  const record = page.getByRole('article', { name: 'Health record' });
  const status = page.getByRole('status');
  const open = (name: string, buffer: Buffer) =>
    file.setInputFiles({ name, mimeType: 'text/xml', buffer });

  // A whole official record.
  await open('r.xml', readFileSync(`${SAMPLES}/documents-referral-note-referral-note-e56d.xml`));
  await record.getByText('Eve Betterhalf').first().waitFor();
  assert.match((await status.textContent()) ?? '', /^Referral Note: 19 sections/);
  assert.equal(await record.locator('section').count(), 19);
  assert(await record.getByRole('table').count());
  assert.equal(
    await page.getByRole('navigation', { name: 'Sections' }).getByRole('link').count(),
    19,
  );
  assert(
    (await page.getByRole('region', { name: 'Check' }).textContent())?.includes(
      'not a certification',
    ),
  );

  // Nothing of the record before stays, and what is missing is marked.
  await open('n.xml', readFileSync(`${SAMPLES}/onc-nt-missing-patientname-r11-v2.xml`));
  await record.getByText('does not name the patient').waitFor();
  assert.equal(await record.getByText('Betterhalf').count(), 0);

  // A hostile record: words only.
  await open('h.xml', Buffer.from(HOSTILE));
  await record.getByRole('heading', { name: '<b>Bold</b>' }).waitFor();
  assert.equal(
    await record.locator('img, iframe, script, a[href], [onclick], [onerror], [style]').count(),
    0,
  );

  // Tables made to crash a browser: too many rows for one call, cells over a billion places.
  const rows = '<tr><td>a</td></tr>'.repeat(130_000);
  await open('t.xml', Buffer.from(table(rows)));
  await record.getByRole('heading', { name: 'T', exact: true }).waitFor();
  const wide = `<tr>${'<td colspan="1000" rowspan="1000">x</td>'.repeat(20)}</tr>`.repeat(1000);
  await open('w.xml', Buffer.from(table(`<tr>${'<td>b</td>'.repeat(12_000)}</tr>${wide}`)));
  await record.getByText('b', { exact: true }).first().waitFor();
  assert.equal(await record.locator('td').count(), 32_000);

  // A file dropped on the page.
  await page.evaluate(`(() => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File([${JSON.stringify(table('<tr><td>dropped</td></tr>'))}], 'd.xml'));
    for (const type of ['dragover', 'drop']) {
      document.body.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }));
    }
  })()`);
  await record.getByText('dropped').waitFor();

  // An entity: refused, and the record before is gone.
  await open('e.xml', Buffer.from(ENTITY));
  await page.getByText('This file cannot be read').waitFor();
  assert.equal(await record.count(), 0);

  // The example, and closing it.
  await page.getByRole('button', { name: 'Show an example' }).click();
  await record.waitFor();
  await page.getByRole('button', { name: 'Close the record' }).click();
  assert.equal(await record.count(), 0);
  assert.equal(
    await page.evaluate('document.cookie + localStorage.length + sessionStorage.length'),
    '00',
  );

  assert.deepEqual(problems, []);
  assert.deepEqual(
    requests.filter((url) => url !== address && !url.startsWith('data:')),
    [],
  );

  // Usable on a phone: nothing but wide tables scrolls sideways.
  await page.setViewportSize({ width: 360, height: 740 });
  await open('r.xml', readFileSync(`${SAMPLES}/documents-referral-note-referral-note-e56d.xml`));
  await record.waitFor();
  assert(await page.evaluate('document.documentElement.scrollWidth <= innerWidth'));

  // The policy, not only the good will of the script: a request made on purpose is refused.
  const refused = await page.evaluate(`new Promise((done) => {
    document.addEventListener('securitypolicyviolation', (event) => done(event.effectiveDirective));
    setTimeout(done, 5000, 'not refused');
    fetch('https://example.com/').catch(() => {});
  })`);
  assert.equal(refused, 'connect-src');
  console.log(
    'page: reads official and hostile records, sent nothing, and its policy refuses a request',
  );
} finally {
  await browser.close();
}
