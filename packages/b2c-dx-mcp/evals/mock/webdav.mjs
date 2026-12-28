/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

/**
 * A read-only WebDAV file tree for the mock instance, served under `Sites/`. Folders come from file
 * paths plus any listed explicitly. PROPFIND bodies, ranged GETs, ETags and the HTML 404 page follow
 * recordings of a real instance; methods that change files are not modeled.
 */
import {createHash} from 'node:crypto';
import process from 'node:process';
import {MOCK_HOSTNAME} from './identity.mjs';

const WEBDAV_SITES = '/on/demandware.servlet/webdav/Sites';

// Recorded for listings; other extensions are listed without a content type, like `.version`.
const CONTENT_TYPES = {
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.log': 'text/plain',
  '.xml': 'text/xml',
};

const NO_CACHE = {'cache-control': 'no-cache, no-store, must-revalidate', pragma: 'no-cache'};

function contentType(name) {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? CONTENT_TYPES[name.slice(dot)] : undefined;
}

function notFound() {
  // Recorded: the instance answers with its HTML error page.
  const page =
    '<!DOCTYPE HTML PUBLIC "-//W3C//DTD HTML 4.01 Transitional//EN">\n<html>\n<head>\n\t<title>404 - URL Error</title>\n</head>\n<body>\n<h1>404 - URL Error</h1>\n</body>\n</html>\n';
  return new Response(page, {
    status: 404,
    headers: {'content-type': 'text/html;charset=UTF-8', 'x-error': '1', ...NO_CACHE},
  });
}

function davResponse(href, name, {collection, size, modified, type}) {
  return (
    `<response><href>${href}</href>\n<propstat><prop><displayname>${name}</displayname>\n` +
    `${collection ? '<resourcetype><collection/></resourcetype>\n' : '<resourcetype/>'}` +
    `<getcontentlength>${size}</getcontentlength>\n<getlastmodified>${new Date(modified).toUTCString()}</getlastmodified>\n` +
    `${type ? `<getcontenttype>${type}</getcontenttype>\n` : ''}</prop>\n<status>HTTP/1.1 200 OK</status>\n</propstat>\n</response>\n`
  );
}

function readFile(request, file) {
  const size = file.content.length;
  const headers = {
    'accept-ranges': 'bytes',
    etag: createHash('md5').update(file.content).digest('hex'),
    'last-modified': new Date(file.lastModified).toUTCString(),
    ...NO_CACHE,
  };
  const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.get('range') ?? '');
  if (!range) return new Response(request.method === 'HEAD' ? null : file.content, {status: 200, headers});
  const start = Number(range[1]);
  if (start >= size) return new Response(null, {status: 416, headers: {'content-range': `bytes */${size}`}});
  const end = Math.min(range[2] ? Number(range[2]) : size - 1, size - 1);
  return new Response(request.method === 'HEAD' ? null : file.content.subarray(start, end + 1), {
    status: 206,
    headers: {...headers, 'content-range': `bytes ${start}-${end}/${size}`},
  });
}

/**
 * @param {Map<string, {content: Buffer, lastModified: number}>} files - paths relative to `Sites/`,
 *   e.g. `Logs/error-blade1-20261221.log`
 * @param {Map<string, number>} folders - folders to list even when empty, with their last-modified time
 * @param {number} now - last-modified time of folders without one
 */
export function createWebDav(files, folders, now) {
  const dirs = new Map(folders);
  for (const [name, file] of files) {
    const parts = name.split('/');
    for (let i = 1; i < parts.length; i++) {
      const dir = parts.slice(0, i).join('/');
      dirs.set(dir, Math.max(dirs.get(dir) ?? 0, file.lastModified));
    }
  }
  dirs.set('', now);

  function children(dir) {
    const prefix = dir ? `${dir}/` : '';
    const direct = (name) => name.startsWith(prefix) && name !== dir && !name.slice(prefix.length).includes('/');
    return [...[...dirs.keys()].filter((name) => direct(name)), ...[...files.keys()].filter((name) => direct(name))];
  }

  function describe(name) {
    const href = name ? `${WEBDAV_SITES}/${name}` : WEBDAV_SITES;
    const display = name.split('/').at(-1);
    if (dirs.has(name)) return davResponse(`${href}/`, display, {collection: true, size: 0, modified: dirs.get(name)});
    const file = files.get(name);
    return davResponse(href, display, {
      size: file.content.length,
      modified: file.lastModified,
      type: contentType(display),
    });
  }

  /** Answers WebDAV requests on the mock instance host; undefined for other requests. */
  return (request, url) => {
    if (url.host !== MOCK_HOSTNAME || !url.pathname.startsWith(WEBDAV_SITES)) return;
    if (!request.headers.get('authorization')) return new Response('Unauthorized', {status: 401});
    const name = decodeURIComponent(url.pathname.slice(WEBDAV_SITES.length)).replaceAll(/^\/+|\/+$/g, '');
    const exists = dirs.has(name) || files.has(name);

    if (request.method === 'PROPFIND') {
      if (!exists) return notFound();
      const depth = request.headers.get('depth') ?? '1';
      const listed = depth !== '0' && dirs.has(name) ? [name, ...children(name)] : [name];
      const body = `<?xml version="1.0" encoding="utf-8" ?>\n<multistatus xmlns="DAV:">${listed.map((entry) => describe(entry)).join('')}</multistatus>`;
      return new Response(body, {status: 207, headers: {'content-type': 'text/xml;charset=UTF-8'}});
    }
    if (request.method === 'GET' || request.method === 'HEAD') {
      const file = files.get(name);
      // Extrapolated: GET on a folder is not recorded.
      if (!file) return dirs.has(name) ? new Response('Method Not Allowed', {status: 405}) : notFound();
      return readFile(request, file);
    }
    process.stderr.write(`[eval mock] WebDAV ${request.method} ${url.pathname} is not modeled\n`);
    return new Response('Method Not Allowed', {status: 405});
  };
}
