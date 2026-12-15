import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp, MAX_FILES, safeFileName } from '../lib/app.js';

let server;
let baseUrl;
let uploadDir;

before(async () => {
  uploadDir = await mkdtemp(path.join(tmpdir(), 'nfu-test-'));
  server = await createApp({ uploadDir });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  await rm(uploadDir, { recursive: true, force: true });
});

function upload(files, field = 'files') {
  const form = new FormData();
  for (const [name, content] of files) form.append(field, new Blob([content]), name);
  return fetch(`${baseUrl}/upload`, { method: 'POST', body: form, redirect: 'manual' });
}

test('safeFileName strips paths', () => {
  assert.equal(safeFileName('../../etc/passwd'), 'passwd');
  assert.equal(safeFileName('C:\\Users\\me\\photo.png'), 'photo.png');
  assert.equal(safeFileName('..'), null);
  assert.equal(safeFileName(''), null);
});

test('index page loads with an empty upload folder', async () => {
  const res = await fetch(baseUrl);
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /Node\.js Simple File Upload by lidan/);
  assert.match(html, /enctype="multipart\/form-data"/);
});

test('uploads several files, lists them and serves them back', async () => {
  const big = randomBytes(3 * 1024 * 1024);
  const res = await upload([
    ['hello.txt', 'hello world'],
    ['big.bin', big],
    ['../sneaky name <b>.txt', 'x'],
  ]);
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), '/');

  assert.deepEqual((await readdir(uploadDir)).filter((f) => !f.startsWith('.')).sort(), [
    'big.bin',
    'hello.txt',
    'sneaky name <b>.txt',
  ]);
  assert.ok((await readFile(path.join(uploadDir, 'big.bin'))).equals(big));

  const html = await (await fetch(baseUrl)).text();
  assert.ok(html.indexOf('big.bin') < html.indexOf('hello.txt'), 'largest file listed first');
  assert.match(html, /3\.00 MB/);
  assert.match(html, /sneaky name &lt;b&gt;\.txt/);
  assert.match(html, /href="\/sneaky%20name%20%3Cb%3E\.txt"/);

  const file = await fetch(`${baseUrl}/hello.txt`);
  assert.equal(file.status, 200);
  assert.equal(file.headers.get('content-type'), 'text/plain; charset=utf-8');
  assert.equal(await file.text(), 'hello world');

  const odd = await fetch(`${baseUrl}/sneaky%20name%20%3Cb%3E.txt`);
  assert.equal(await odd.text(), 'x');
});

test('does not serve anything outside the upload folder', async () => {
  for (const p of ['/..%2Foutside.txt', '/%2e%2e/outside.txt', '/.incoming', '/missing.txt']) {
    const res = await fetch(baseUrl + p);
    assert.equal(res.status, 404, p);
  }
});

test('rejects more than the allowed number of files and keeps none of them', async () => {
  const files = Array.from({ length: MAX_FILES + 1 }, (_, i) => [`many-${i}.txt`, 'x']);
  const res = await upload(files);
  assert.equal(res.status, 400);
  assert.equal(await res.text(), 'Something went wrong :(');
  const left = (await readdir(uploadDir)).filter((f) => f.startsWith('many-'));
  assert.deepEqual(left, []);
  assert.deepEqual(await readdir(path.join(uploadDir, '.incoming')), []);
});

test('rejects files sent under another field name', async () => {
  const res = await upload([['other.txt', 'x']], 'notfiles');
  assert.equal(res.status, 400);
});

test('submitting the form with no file chosen just goes back to the page', async () => {
  const form = new FormData();
  form.append('files', new Blob([]), '');
  const res = await fetch(`${baseUrl}/upload`, { method: 'POST', body: form, redirect: 'manual' });
  assert.equal(res.status, 302);
});
