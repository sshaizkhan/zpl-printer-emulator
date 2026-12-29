// Tests the server with a password.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { createStore } = require('../config-store');
const { createWebServer } = require('../server');

const PASSWORD = 'sésame: 1';
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let folder;

before(() => (folder = fs.mkdtempSync(path.join(os.tmpdir(), 'zpl-login-'))));
after(() => fs.rmSync(folder, { recursive: true, force: true }));

/** Starts a server. Resolves to a function that sends it a request, with any headers, unlike fetch. */
async function start(t, options) {
  const { server } = createWebServer({ store: createStore({ file: path.join(folder, 'config.json') }), ...options });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections?.();
    server.close();
  });
  const { port } = server.address();

  return (method, url, { body, ...headers } = {}) =>
    new Promise((resolve, reject) => {
      const answer = (res, text) => {
        const json = res.headers['content-type']?.includes('application/json');
        resolve({ status: res.statusCode, headers: res.headers, body: json ? JSON.parse(text) : text });
      };
      const type = typeof body === 'string' ? 'text/plain' : 'application/json';
      const req = http.request({ port, host: '127.0.0.1', method, path: url, agent: false });
      for (const [name, value] of Object.entries({ 'Content-Type': type, ...headers })) req.setHeader(name, value);
      req.on('upgrade', (res, socket) => {
        socket.destroy();
        answer(res, '');
      });
      req.on('response', (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (data) => (text += data));
        res.on('end', () => answer(res, text));
      });
      req.on('error', reject);
      req.end(typeof body === 'string' ? body : JSON.stringify(body));
    });
}

const bearer = (password) => ({ Authorization: `Bearer ${Buffer.from(password).toString('latin1')}` });
const basic = (credentials) => ({ Authorization: `Basic ${Buffer.from(credentials).toString('base64')}` });

async function logIn(send, headers) {
  const res = await send('POST', '/api/login', { body: { password: PASSWORD }, ...headers });
  assert.equal(res.status, 200);
  const [setCookie] = res.headers['set-cookie'];
  return { setCookie, Cookie: setCookie.split(';')[0] };
}

const POLLING = '/socket.io/?EIO=4&transport=polling';

/** Connects a socket over HTTP requests. Resolves to a function that waits for its next messages. */
async function connectSocket(send, headers) {
  const { status, body } = await send('GET', POLLING, headers);
  assert.equal(status, 200);
  const url = `${POLLING}&sid=${JSON.parse(body.slice(1)).sid}`;
  await send('POST', url, { ...headers, body: '40' });
  return () => send('GET', url, headers);
}

// The server says goodbye first, in one or two messages
async function assertClosed(receive) {
  const messages = [];
  for (let i = 0; i < 4; i++) {
    const { status, body } = await receive();
    if (status === 400) return assert.ok(messages.includes('41'), messages.join(', '));
    messages.push(...body.split('\x1e'));
  }
  assert.fail(`The socket is still open: ${messages.join(', ')}`);
}

test('without a password, nothing is protected', async (t) => {
  const send = await start(t);
  const { status, headers } = await send('GET', '/api/config', { Origin: 'http://other.example' });
  assert.deepEqual([status, headers['access-control-allow-origin']], [200, '*']);
  assert.equal((await send('GET', POLLING, { Origin: 'http://other.example' })).status, 200);
  assert.deepEqual((await send('GET', '/api/login')).body, { required: false, loggedIn: true });
  assert.equal((await send('POST', '/api/login', { body: { password: 'x' } })).status, 400);
});

test('programs send the password with each request', async (t) => {
  const send = await start(t, { password: PASSWORD });
  for (const headers of [bearer(PASSWORD), basic(`anyone:${PASSWORD}`), basic(`:${PASSWORD}`)]) {
    assert.equal((await send('GET', '/api/config', headers)).status, 200);
    assert.equal((await send('GET', POLLING, headers)).status, 200);
  }
  for (const headers of [{}, bearer('wrong'), basic('anyone:wrong'), { Authorization: `Digest ${PASSWORD}` }]) {
    const { status, body } = await send('GET', '/api/config', headers);
    assert.equal(status, 401);
    assert.match(body.error, /password/);
  }
});

test('labels, settings, unknown paths and sockets are protected, but not the health', async (t) => {
  const send = await start(t, { password: PASSWORD });
  for (const url of ['/api/printers', '/api/labels', '/api/labels/latest/image.png', '/api/nothing']) {
    assert.equal((await send('GET', url)).status, 401, url);
  }
  assert.equal((await send('POST', '/api/print', { body: '~HS' })).status, 401);
  assert.equal((await send('GET', POLLING)).status, 403);
  const upgrade = {
    Connection: 'Upgrade',
    Upgrade: 'websocket',
    'Sec-WebSocket-Version': '13',
    'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
  };
  const websocket = '/socket.io/?EIO=4&transport=websocket';
  assert.equal((await send('GET', websocket, upgrade)).status, 400);
  assert.equal((await send('GET', websocket, { ...upgrade, ...bearer(PASSWORD) })).status, 101);

  assert.deepEqual((await send('GET', '/api/health')).body, { status: 'ok' });
  assert.deepEqual((await send('GET', '/api/login')).body, { required: true, loggedIn: false });
  assert.equal((await send('GET', '/licenses/THIRD_PARTY.txt')).status, 200);
});

test('a browser gets a session until it logs out', async (t) => {
  const send = await start(t, { password: PASSWORD });
  const wrong = await send('POST', '/api/login', { body: { password: 'wrong' } });
  assert.deepEqual([wrong.status, wrong.headers['set-cookie']], [401, undefined]);
  assert.equal((await send('POST', '/api/login', { body: {} })).status, 400);

  const { setCookie, Cookie } = await logIn(send);
  assert.match(
    setCookie,
    /^zpl-session-\w+=[\w-]{43}; Max-Age=86400; Path=\/; Expires=[^;]+; HttpOnly; SameSite=Strict$/
  );
  assert.equal((await send('GET', '/api/config', { Cookie: `theme=dark; ${Cookie}` })).status, 200);
  assert.deepEqual((await send('GET', '/api/login', { Cookie })).body, { required: true, loggedIn: true });
  const receive = await connectSocket(send, { Cookie });
  assert.match((await receive()).body, /printers-state/);

  const { headers } = await send('POST', '/api/logout', { Cookie });
  assert.match(headers['set-cookie'][0], /^zpl-session-\w+=; .*Expires=Thu, 01 Jan 1970/);
  assert.equal((await send('GET', '/api/config', { Cookie })).status, 401);
  assert.equal((await send('GET', POLLING, { Cookie })).status, 403);
  await assertClosed(receive);
});

test('tabs that log in one after the other share a session, and end it together', async (t) => {
  const send = await start(t, { password: PASSWORD });
  const first = await logIn(send);
  const receive = await connectSocket(send, first);
  assert.match((await receive()).body, /printers-state/);
  const second = await logIn(send, { Cookie: first.Cookie });
  assert.equal((await send('GET', '/api/config', { Cookie: first.Cookie })).status, 200);
  await send('POST', '/api/logout', { Cookie: second.Cookie });
  for (const { Cookie } of [first, second]) assert.equal((await send('GET', '/api/config', { Cookie })).status, 401);
  await assertClosed(receive);
});

test('a session lasts from the last login', async (t) => {
  const send = await start(t, { password: PASSWORD, sessionMs: 1500 });
  const { Cookie } = await logIn(send);
  await wait(800);
  await logIn(send, { Cookie });
  await wait(800);
  assert.equal((await send('GET', '/api/config', { Cookie })).status, 200);
});

test('an unknown or expired session is refused, and its sockets are closed', async (t) => {
  const send = await start(t, { password: PASSWORD, sessionMs: 300 });
  const { Cookie } = await logIn(send);
  const unknown = Cookie.replace(/=.*/, `=${'A'.repeat(43)}`);
  assert.equal((await send('GET', '/api/config', { Cookie: unknown })).status, 401);
  const receive = await connectSocket(send, { Cookie });
  assert.match((await receive()).body, /printers-state/);
  await wait(400);
  assert.equal((await send('GET', '/api/config', { Cookie })).status, 401);
  await assertClosed(receive);
});

test('a browser stays logged in to several servers of one host', async (t) => {
  const servers = [await start(t, { password: PASSWORD }), await start(t, { password: PASSWORD })];
  const cookies = new Map(); // of the browser, by name
  for (const send of servers) {
    // Also behind a reverse proxy with the same address for both
    const { Cookie } = await logIn(send, { Host: 'printer.example', Cookie: [...cookies.values()].join('; ') });
    cookies.set(Cookie.split('=')[0], Cookie);
  }
  const Cookie = [...cookies.values()].join('; ');
  const areLoggedIn = async () =>
    Promise.all(servers.map(async (send) => (await send('GET', '/api/login', { Cookie })).body.loggedIn));
  assert.deepEqual(await areLoggedIn(), [true, true]);
  await servers[0]('POST', '/api/logout', { Cookie });
  assert.deepEqual(await areLoggedIn(), [false, true]);
});

test('the cookie is only sent over HTTPS when the page is', async (t) => {
  const send = await start(t, { password: PASSWORD });
  const secure = await logIn(send, { Host: 'printer.example', Origin: 'https://printer.example' });
  assert.match(secure.setCookie, /; Secure/);
  const behindProxy = { 'X-Forwarded-Host': 'printer.example', Origin: 'https://printer.example' };
  assert.match((await logIn(send, behindProxy)).setCookie, /; Secure/);
});

test('other websites cannot use the session of a browser', async (t) => {
  const send = await start(t, { password: PASSWORD });
  const Host = 'localhost:4000';
  const { Cookie } = await logIn(send, { Host, Origin: 'http://localhost:4000' });
  const own = await send('POST', '/api/print', { Host, Cookie, Origin: 'http://localhost:4000', body: '~HS' });
  assert.equal(own.status, 200);
  for (const Origin of ['http://localhost:3000', 'http://other.example', 'null']) {
    const headers = { Host, Cookie, Origin };
    const print = await send('POST', '/api/print', { ...headers, body: '~HS' });
    assert.deepEqual([print.status, print.headers['access-control-allow-origin']], [403, undefined], Origin);
    assert.equal((await send('OPTIONS', '/api/config', headers)).headers['access-control-allow-origin'], undefined);
    assert.equal((await send('GET', POLLING, headers)).status, 403);
    assert.equal((await send('POST', '/api/login', { ...headers, body: { password: PASSWORD } })).status, 403);
    assert.equal((await send('POST', '/api/logout', headers)).status, 403);
  }
  assert.equal((await send('GET', '/api/config', { Host, Cookie })).status, 200);
});

test('guessing is limited, but does not log anybody out', async (t) => {
  const send = await start(t, { password: PASSWORD });
  const { Cookie } = await logIn(send);
  const guess = () => send('POST', '/api/login', { body: { password: 'wrong' } });
  const statuses = (await Promise.all(Array.from({ length: 12 }, guess))).map(({ status }) => status);
  assert.deepEqual(statuses.sort(), [...Array(10).fill(401), 429, 429]);
  const { status, body } = await send('GET', '/api/config', bearer(PASSWORD));
  assert.equal(status, 429);
  assert.match(body.error, /Try again in a minute/);
  assert.equal((await send('GET', '/api/config', { Cookie })).status, 200);
});

test('the key of the desktop app is enough without a password', async (t) => {
  const send = await start(t, { key: 'secret' });
  assert.equal((await send('GET', '/api/config')).status, 403);
  assert.equal((await send('GET', POLLING)).status, 403);
  const { status, headers } = await send('GET', '/api/config', { 'X-App-Key': 'secret' });
  assert.deepEqual([status, headers['access-control-allow-origin']], [200, undefined]);
  assert.equal((await send('GET', POLLING, { 'X-App-Key': 'secret' })).status, 200);
});
