// A static file server that mounts a directory under a URL prefix, the way
// GitHub Pages serves a project site at https://<user>.github.io/<repo>/.
// Used to prove that the production build makes no assumption about being
// hosted at the root: anything requested outside the prefix is a 404 and is
// remembered in `misses`.
import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

/**
 * @param {string} dir directory to serve
 * @param {{ prefix?: string, port?: number }} [options]
 * @returns {Promise<{ url: string, misses: string[], close: () => Promise<void> }>}
 */
export function serveStatic(dir, { prefix = '/handshake/', port = 0 } = {}) {
  const root = resolve(dir);
  if (!existsSync(join(root, 'index.html'))) {
    return Promise.reject(new Error(`${root} has no index.html — run \`npm run build\` first`));
  }
  if (!prefix.startsWith('/') || !prefix.endsWith('/')) throw new Error('prefix must start and end with "/"');
  const misses = [];
  const server = createServer((req, res) => {
    const path = decodeURIComponent((req.url ?? '/').split('?')[0]);
    const miss = () => {
      misses.push(path);
      res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
    };
    if (path + '/' === prefix) return void res.writeHead(301, { location: prefix }).end();
    if (!path.startsWith(prefix)) return miss();
    let file = normalize(join(root, path.slice(prefix.length)));
    if (file !== root && !file.startsWith(root + sep)) return miss();
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
    if (!existsSync(file)) return miss();
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(readFileSync(file));
  });
  return new Promise((ok, fail) => {
    server.once('error', fail);
    server.listen(port, '127.0.0.1', () => {
      const address = server.address();
      ok({
        url: `http://127.0.0.1:${address.port}${prefix}`,
        misses,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}

/**
 * Resolve where the tools should point: an explicit URL (a dev server, the
 * deployed site) or, by default, the production build in dist/ served under
 * /handshake/.
 * @param {string | undefined} url
 */
export async function target(url) {
  if (url) return { url: url.endsWith('/') || url.includes('?') ? url : url + '/', misses: [], served: false, close: async () => {} };
  const served = await serveStatic(new URL('../../dist', import.meta.url).pathname);
  return { ...served, served: true };
}
