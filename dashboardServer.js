const fs = require('fs');
const path = require('path');
const http = require('http');
const { URL } = require('url');

const INDEX_HTML_PATH = path.join(__dirname, 'index.html');

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(JSON.stringify(payload));
}

function sendHtml(res, html) {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(html);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk.toString();
    });
    req.on('end', () => {
      if (!body) {
        resolve({});
        return;
      }

      try {
        resolve(JSON.parse(body));
      } catch (error) {
        reject(new Error('Invalid JSON body.'));
      }
    });
    req.on('error', reject);
  });
}

function createDashboardServer({ port, getSnapshot, actions }) {
  const server = http.createServer(async (req, res) => {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      });
      res.end();
      return;
    }

    const url = new URL(req.url, `http://${req.headers.host}`);

    try {
      if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
        sendHtml(res, fs.readFileSync(INDEX_HTML_PATH, 'utf8'));
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/dashboard') {
        sendJson(res, 200, { ok: true, data: await Promise.resolve(getSnapshot()) });
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/search') {
        const q = url.searchParams.get('q') || '';
        const data = await actions.search(q);
        sendJson(res, 200, { ok: true, data });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/test') {
        const data = await actions.test();
        sendJson(res, 200, { ok: true, data });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/trade') {
        const body = await readBody(req);
        const data = await actions.trade(body);
        sendJson(res, 200, { ok: true, data });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/redeem') {
        const data = await actions.redeem();
        sendJson(res, 200, { ok: true, data });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/autobet') {
        const body = await readBody(req);
        const data = await actions.autobet(body.enabled);
        sendJson(res, 200, { ok: true, data });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/strategies/toggle') {
        const body = await readBody(req);
        const data = await actions.toggleStrategy(body.id, body.enabled);
        sendJson(res, 200, { ok: true, data });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/wallets') {
        const body = await readBody(req);
        const data = await actions.addWallet(body.address);
        sendJson(res, 200, { ok: true, data });
        return;
      }

      if (req.method === 'DELETE' && url.pathname === '/api/wallets') {
        const data = await actions.removeWallet(url.searchParams.get('address'));
        sendJson(res, 200, { ok: true, data });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/categories') {
        const body = await readBody(req);
        const data = await actions.addCategory(body.category, body.minAmountUsd);
        sendJson(res, 200, { ok: true, data });
        return;
      }

      if (req.method === 'DELETE' && url.pathname === '/api/categories') {
        const data = await actions.removeCategory(url.searchParams.get('category'));
        sendJson(res, 200, { ok: true, data });
        return;
      }

      sendJson(res, 404, { ok: false, error: 'Not found' });
    } catch (error) {
      sendJson(res, 500, { ok: false, error: error.message });
    }
  });

  server.listen(port, () => {
    console.log(`[Dashboard] Running at http://localhost:${port}`);
  });

  return server;
}

module.exports = { createDashboardServer };
