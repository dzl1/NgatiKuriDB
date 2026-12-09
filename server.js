// Harbour web server: serves public/ and the /api used by the app.
// In Azure, App Service Authentication (Microsoft Entra ID) signs people in and passes
// their identity in the X-MS-CLIENT-PRINCIPAL header; the app roles decide what they can do.
// Locally, set DEV_ROLES (e.g. "Harbour.Admin") and DEV_USER to simulate a signed-in user.
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const api = require('./api');

const PUBLIC = path.join(__dirname, 'public');
const PORT = Number(process.env.PORT) || 8765;
const IN_AZURE = Boolean(process.env.WEBSITE_SITE_NAME);
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'Strict-Transport-Security': 'max-age=31536000',
};
const ROLE_LEVEL = { 'Harbour.Viewer': 1, 'Harbour.Editor': 2, 'Harbour.Admin': 3 };
const ROLE_NAME = { 1: 'Viewer', 2: 'Editor', 3: 'Admin' };

function currentUser(req) {
  let name; let email; let oid; let roles = [];
  if (IN_AZURE) {
    const header = req.headers['x-ms-client-principal'];
    if (!header) return null;
    const p = JSON.parse(Buffer.from(header, 'base64').toString('utf8'));
    const claims = p.claims || [];
    const get = (...types) => claims.filter((c) => types.includes(c.typ)).map((c) => c.val);
    roles = get(p.role_typ, 'roles', 'http://schemas.microsoft.com/ws/2008/06/identity/claims/role');
    name = get('name')[0];
    oid = get('http://schemas.microsoft.com/identity/claims/objectidentifier', 'oid')[0];
    email = get('preferred_username', p.name_typ)[0] || req.headers['x-ms-client-principal-name'];
  } else {
    if (!process.env.DEV_ROLES) return null;
    roles = process.env.DEV_ROLES.split(',');
    email = process.env.DEV_USER || 'dev@localhost';
    name = 'Local developer';
  }
  const level = Math.max(0, ...roles.map((r) => ROLE_LEVEL[r] || 0));
  return { name: name || email, email, oid, level, role: ROLE_NAME[level] || null };
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, { ...SECURITY_HEADERS, ...headers });
  res.end(body);
}

function serveFile(res, file) {
  fs.readFile(file, (err, data) => {
    if (err) return send(res, 404, 'Not found', { 'Content-Type': 'text/plain' });
    send(res, 200, data, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const user = currentUser(req);
  try {
    if (url.pathname.startsWith('/api/')) return await api.handle(req, res, url, user, send);

    if (url.pathname === '/' || url.pathname === '/index.html') return serveFile(res, path.join(PUBLIC, 'index.html'));
    if (url.pathname === '/people') {
      if (!user) return send(res, 302, '', { Location: '/' });
      if (!user.level) return serveFile(res, path.join(PUBLIC, 'no-access.html'));
      return serveFile(res, path.join(PUBLIC, 'app.html'));
    }
    if (url.pathname === '/admin') {
      if (!user) return send(res, 302, '', { Location: '/' });
      if (!user.level) return serveFile(res, path.join(PUBLIC, 'no-access.html'));
      if (user.level < 3) return send(res, 302, '', { Location: '/people' });
      return serveFile(res, path.join(PUBLIC, 'admin.html'));
    }
    if (/^\/assets\/[\w.-]+$/.test(url.pathname)) return serveFile(res, path.join(PUBLIC, url.pathname));
    send(res, 404, 'Not found', { 'Content-Type': 'text/plain' });
  } catch (err) {
    console.error('[harbour]', req.method, url.pathname, err);
    if (!res.headersSent) send(res, 500, JSON.stringify({ error: 'Something went wrong. Please try again.' }), { 'Content-Type': 'application/json' });
  }
});

server.listen(PORT, () => console.log(`Harbour listening on http://localhost:${PORT}${IN_AZURE ? '' : ' (local mode)'}`));
