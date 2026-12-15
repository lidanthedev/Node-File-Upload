import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { getBoundary, parseContentDisposition, parseMultipart, MultipartError } from '../lib/multipart.js';

const BOUNDARY = '----TestBoundary7MA4YWxkTrZu0gW';

function body(parts) {
  const chunks = [Buffer.from('preamble to ignore\r\n')];
  for (const p of parts) {
    chunks.push(Buffer.from(`--${BOUNDARY}\r\n`));
    const disp = p.filename !== undefined
      ? `form-data; name="${p.name}"; filename="${p.filename}"`
      : `form-data; name="${p.name}"`;
    chunks.push(Buffer.from(`Content-Disposition: ${disp}\r\nContent-Type: application/octet-stream\r\n\r\n`));
    chunks.push(Buffer.from(p.data));
    chunks.push(Buffer.from('\r\n'));
  }
  chunks.push(Buffer.from(`--${BOUNDARY}--\r\nepilogue`));
  return Buffer.concat(chunks);
}

async function* inChunks(buf, size) {
  for (let i = 0; i < buf.length; i += size) yield buf.subarray(i, i + size);
}

async function collect(stream) {
  const parts = [];
  for await (const ev of parseMultipart(stream, BOUNDARY)) {
    if (ev.type === 'part') parts.push({ name: ev.name, filename: ev.filename, data: [] });
    else if (ev.type === 'data') parts.at(-1).data.push(ev.chunk);
  }
  return parts.map((p) => ({ ...p, data: Buffer.concat(p.data) }));
}

test('getBoundary reads plain and quoted boundaries', () => {
  assert.equal(getBoundary('multipart/form-data; boundary=abc'), 'abc');
  assert.equal(getBoundary('Multipart/Form-Data; charset=utf-8; boundary="a b"'), 'a b');
  assert.equal(getBoundary('application/json'), null);
  assert.equal(getBoundary(undefined), null);
});

test('parseContentDisposition handles quotes, escapes and filename*', () => {
  assert.deepEqual(parseContentDisposition('form-data; name="files"; filename="a \\"b\\".txt"'), {
    name: 'files',
    filename: 'a "b".txt',
  });
  assert.deepEqual(parseContentDisposition("form-data; name=files; filename*=UTF-8''%E2%82%AC.txt"), {
    name: 'files',
    filename: '€.txt',
  });
  assert.deepEqual(parseContentDisposition('form-data; name="note"'), { name: 'note' });
});

test('binary data survives any chunk size, including boundary-like bytes', async () => {
  const tricky = Buffer.concat([
    randomBytes(5000),
    Buffer.from(`\r\n--${BOUNDARY.slice(0, -1)}`), // almost a delimiter
    Buffer.from('\r\n\r\n--\r\n'),
    randomBytes(3000),
  ]);
  const input = body([
    { name: 'note', data: 'hello' },
    { name: 'files', filename: 'a.bin', data: tricky },
    { name: 'files', filename: 'empty.txt', data: '' },
  ]);
  for (const size of [1, 2, 7, 64, 1000, input.length]) {
    const parts = await collect(inChunks(input, size));
    assert.equal(parts.length, 3, `chunk size ${size}`);
    assert.equal(parts[0].data.toString(), 'hello');
    assert.equal(parts[1].filename, 'a.bin');
    assert.ok(parts[1].data.equals(tricky), `chunk size ${size}`);
    assert.equal(parts[2].data.length, 0);
  }
});

test('a truncated body is rejected', async () => {
  const input = body([{ name: 'files', filename: 'a.txt', data: 'abc' }]);
  const cut = input.subarray(0, input.length - 20);
  await assert.rejects(collect(inChunks(cut, 10)), MultipartError);
});
