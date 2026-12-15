// A small streaming multipart/form-data parser built on Node's own Buffer API.
// It replaces multer/busboy for this app: file bodies are streamed straight to
// the caller, never held in memory whole.

const CRLF = Buffer.from('\r\n');
const HEADER_END = Buffer.from('\r\n\r\n');
const MAX_HEADER_BYTES = 16 * 1024;

export class MultipartError extends Error {}

/**
 * Reads the boundary out of a Content-Type header value.
 * Returns null when the request is not multipart/form-data.
 */
export function getBoundary(contentType = '') {
  const [type, ...params] = contentType.split(';');
  if (type.trim().toLowerCase() !== 'multipart/form-data') return null;
  for (const param of params) {
    const eq = param.indexOf('=');
    if (eq === -1) continue;
    if (param.slice(0, eq).trim().toLowerCase() !== 'boundary') continue;
    let value = param.slice(eq + 1).trim();
    if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
    return value.length > 0 && value.length <= 70 ? value : null;
  }
  return null;
}

/**
 * Parses a Content-Disposition header into { name, filename }.
 * filename is undefined for plain (non-file) fields.
 */
export function parseContentDisposition(value = '') {
  const result = {};
  const re = /;\s*([^\s=;]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;]*))/g;
  let match;
  while ((match = re.exec(value)) !== null) {
    const key = match[1].toLowerCase();
    const raw = match[2] !== undefined ? match[2].replace(/\\(.)/g, '$1') : match[3].trim();
    if (key === 'name') result.name = raw;
    else if (key === 'filename') result.filename ??= raw;
    else if (key === 'filename*') {
      // RFC 5987: charset'lang'percent-encoded
      const m = /^([^']*)'[^']*'(.*)$/.exec(raw);
      if (m) {
        try {
          result.filename = decodeURIComponent(m[2]);
        } catch {
          // keep the plain filename if the encoded one is malformed
        }
      }
    }
  }
  return result;
}

function parseHeaders(block) {
  const headers = {};
  for (const line of block.toString('utf8').split('\r\n')) {
    const colon = line.indexOf(':');
    if (colon === -1) continue;
    headers[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim();
  }
  return headers;
}

/**
 * Async generator over a multipart body stream. Yields, in order:
 *   { type: 'part', headers, name, filename }
 *   { type: 'data', chunk }   (zero or more, for the part above)
 *   { type: 'end' }           (end of that part)
 */
export async function* parseMultipart(stream, boundary) {
  // Prefixing CRLF lets the first boundary be found like every other one.
  const delimiter = Buffer.from(`\r\n--${boundary}`);
  let buffer = CRLF;
  let state = 'preamble';
  let done = false;

  for await (const chunk of stream) {
    if (done) continue; // drain any epilogue
    buffer = buffer.length ? Buffer.concat([buffer, chunk]) : chunk;

    let progress = true;
    while (progress && !done) {
      progress = false;

      if (state === 'preamble') {
        const idx = buffer.indexOf(delimiter);
        if (idx === -1) {
          buffer = buffer.subarray(Math.max(0, buffer.length - delimiter.length + 1));
        } else {
          buffer = buffer.subarray(idx + delimiter.length);
          state = 'after-delimiter';
          progress = true;
        }
      } else if (state === 'after-delimiter') {
        if (buffer.length < 2) break;
        if (buffer[0] === 0x2d && buffer[1] === 0x2d) {
          done = true; // "--" closes the body
          break;
        }
        // Skip optional transport padding, then expect CRLF.
        const eol = buffer.indexOf(CRLF);
        if (eol === -1) {
          if (buffer.length > 1024) throw new MultipartError('Malformed multipart boundary');
          break;
        }
        if (buffer.subarray(0, eol).toString('latin1').trim() !== '') {
          throw new MultipartError('Malformed multipart boundary');
        }
        buffer = buffer.subarray(eol + 2);
        state = 'headers';
        progress = true;
      } else if (state === 'headers') {
        // A part with no headers starts with a bare CRLF.
        let end = buffer.subarray(0, 2).equals(CRLF) ? 0 : buffer.indexOf(HEADER_END);
        let skip = end === 0 ? 2 : 4;
        if (end === -1) {
          if (buffer.length > MAX_HEADER_BYTES) throw new MultipartError('Multipart headers too large');
          break;
        }
        const headers = parseHeaders(buffer.subarray(0, end));
        const { name, filename } = parseContentDisposition(headers['content-disposition']);
        buffer = buffer.subarray(end + skip);
        state = 'body';
        progress = true;
        yield { type: 'part', headers, name, filename };
      } else if (state === 'body') {
        const idx = buffer.indexOf(delimiter);
        if (idx === -1) {
          // Keep enough bytes back to catch a delimiter split across chunks.
          const safe = buffer.length - delimiter.length + 1;
          if (safe > 0) {
            yield { type: 'data', chunk: buffer.subarray(0, safe) };
            buffer = buffer.subarray(safe);
          }
        } else {
          if (idx > 0) yield { type: 'data', chunk: buffer.subarray(0, idx) };
          yield { type: 'end' };
          buffer = buffer.subarray(idx + delimiter.length);
          state = 'after-delimiter';
          progress = true;
        }
      }
    }
  }

  if (!done) throw new MultipartError('Unexpected end of multipart body');
}
