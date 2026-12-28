'use strict';

// Local server that behaves like the Vercel deployment: static files from public/ plus the /api routes.
// Run with: node server/dev.js   (set MONGODB_URI, ADMIN_USERNAME, ADMIN_PASSWORD first)

const http = require('http');
const fs = require('fs');
const path = require('path');
const { handle } = require('./router');

const root = path.join(__dirname, '..', 'public');
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2'
};
const pages = { '/': 'index.html', '/register': 'register.html', '/admin': 'admin.html', '/annual-council': 'annual-council.html', '/snackify': 'snackify.html', '/snackify-admin': 'snackify-admin.html', '/snackify-team': 'snackify-team.html' };

http.createServer((req, res) => {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  if (pathname === '/score' || pathname === '/surprise' || pathname.startsWith('/api/')) { handle(req, res); return; }
  const relative = pages[pathname] || decodeURIComponent(pathname).replace(/^\/+/, '');
  const file = path.join(root, relative);
  if (!file.startsWith(root) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.statusCode = 404;
    res.end('Not found');
    return;
  }
  res.setHeader('Content-Type', types[path.extname(file).toLowerCase()] || 'application/octet-stream');
  fs.createReadStream(file).pipe(res);
}).listen(Number(process.env.PORT) || 3000, () => console.log(`Listening on http://localhost:${process.env.PORT || 3000}`));
