import { createServer } from 'node:http';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import path from 'node:path';
import { getBoundary, parseMultipart, MultipartError } from './multipart.js';
import { renderIndex } from './views.js';

export const MAX_FILES = 12;
const FIELD_NAME = 'files';
const INCOMING_DIR = '.incoming';

const MIME_TYPES = {
  '.txt': 'text/plain; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.zip': 'application/zip',
};

/** Strips any path from a client-supplied filename. Returns null if nothing usable is left. */
export function safeFileName(name) {
  if (typeof name !== 'string') return null;
  const base = path.basename(name.replaceAll('\\', '/')).replaceAll('\0', '');
  if (!base || base === '.' || base === '..') return null;
  return base;
}

async function listFiles(uploadDir) {
  const entries = await readdir(uploadDir, { withFileTypes: true });
  const files = await Promise.all(
    entries
      .filter((entry) => entry.isFile())
      .map(async (entry) => ({
        name: entry.name,
        size: (await stat(path.join(uploadDir, entry.name))).size,
      })),
  );
  return files.sort((a, b) => b.size - a.size);
}

async function handleUpload(req, res, uploadDir) {
  const boundary = getBoundary(req.headers['content-type']);
  if (!boundary) throw new MultipartError('Expected multipart/form-data');

  const incomingDir = path.join(uploadDir, INCOMING_DIR);
  await mkdir(incomingDir, { recursive: true });

  const saved = []; // { tmp, final }
  let current = null; // { out, tmp, final } or { skip: true }

  try {
    for await (const event of parseMultipart(req, boundary)) {
      if (event.type === 'part') {
        if (event.filename === undefined) {
          current = { skip: true }; // plain text field: ignore it
          continue;
        }
        if (event.name !== FIELD_NAME) throw new MultipartError(`Unexpected file field "${event.name}"`);
        const final = safeFileName(event.filename);
        if (!final) {
          current = { skip: true }; // e.g. the form was sent with no file chosen
          continue;
        }
        if (saved.length >= MAX_FILES) throw new MultipartError(`Too many files (max ${MAX_FILES})`);
        const tmp = path.join(incomingDir, randomUUID());
        current = { out: createWriteStream(tmp), tmp, final };
        saved.push(current);
      } else if (event.type === 'data') {
        if (current.skip) continue;
        if (!current.out.write(event.chunk)) await once(current.out, 'drain');
      } else if (event.type === 'end') {
        if (!current.skip) {
          current.out.end();
          await once(current.out, 'finish');
        }
        current = null;
      }
    }

    // Only move files into place once the whole request was read cleanly.
    for (const file of saved) {
      await rename(file.tmp, path.join(uploadDir, file.final));
    }
    console.log('upload success!');
    res.writeHead(302, { Location: '/' }).end();
  } catch (err) {
    for (const file of saved) {
      file.out.destroy();
      await rm(file.tmp, { force: true });
    }
    throw err;
  }
}

async function serveFile(req, res, uploadDir, pathname) {
  let name;
  try {
    name = decodeURIComponent(pathname.slice(1));
  } catch {
    return notFound(res);
  }
  if (safeFileName(name) !== name) return notFound(res);

  const filePath = path.join(uploadDir, name);
  let info;
  try {
    info = await stat(filePath);
  } catch {
    return notFound(res);
  }
  if (!info.isFile()) return notFound(res);

  res.writeHead(200, {
    'Content-Type': MIME_TYPES[path.extname(name).toLowerCase()] ?? 'application/octet-stream',
    'Content-Length': info.size,
    'Last-Modified': info.mtime.toUTCString(),
  });
  if (req.method === 'HEAD') return res.end();
  createReadStream(filePath)
    .on('error', () => res.destroy())
    .pipe(res);
}

function notFound(res) {
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found');
}

/**
 * Builds the HTTP server.
 * @param {{ uploadDir: string, user?: string }} options
 */
export async function createApp({ uploadDir, user = 'lidan' }) {
  await mkdir(uploadDir, { recursive: true });

  return createServer(async (req, res) => {
    const { pathname } = new URL(req.url, 'http://localhost');
    try {
      if (req.method === 'POST' && pathname === '/upload') {
        await handleUpload(req, res, uploadDir);
      } else if ((req.method === 'GET' || req.method === 'HEAD') && pathname === '/') {
        const html = renderIndex({ user, files: await listFiles(uploadDir) });
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(req.method === 'HEAD' ? undefined : html);
      } else if (req.method === 'GET' || req.method === 'HEAD') {
        await serveFile(req, res, uploadDir, pathname);
      } else {
        res.writeHead(405, { Allow: 'GET, HEAD, POST' }).end();
      }
    } catch (err) {
      console.error(err);
      if (!res.headersSent) {
        const status = err instanceof MultipartError ? 400 : 500;
        res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', Connection: 'close' });
        res.end('Something went wrong :(');
      } else {
        res.destroy();
      }
    }
  });
}
