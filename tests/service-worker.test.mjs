import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';

const worker = fs.readFileSync(new URL('../src/service-worker.js', import.meta.url), 'utf8');

test('online navigation never replaces the installed offline shell', async () => {
  const listeners = {}, writes = [], origin = 'https://app.invalid';
  let response, pending, background = [];
  const cache = { put: async (...args) => writes.push(args), match: async () => 'offline shell' };
  const context = {
    CACHE: 'suspension-lab-current',
    self: { location: { origin }, addEventListener: (name, listener) => { listeners[name] = listener; } },
    URL, Response, console,
    caches: { open: async () => cache, match: async () => 'offline shell' },
    fetch: async () => { if (response instanceof Error) throw response; return response; }
  };
  vm.runInNewContext(worker, context);
  async function navigate(path, type = 'text/html', overrides = {}) {
    response = { ok: true, type: 'basic', url: origin + path, redirected: false,
      headers: new Headers({ 'content-type': type }), clone() { return this; }, ...overrides };
    listeners.fetch({ request: { method: 'GET', mode: 'navigate', url: origin + path },
      respondWith(value) { pending = value; }, waitUntil(value) { background.push(value); } });
    assert.equal(await pending, response); await Promise.all(background); background = [];
  }
  await navigate('/'); assert.equal(writes.length, 0, 'An online navigation must not replace the last fully installed shell');
  await navigate('/sw.js', 'text/javascript');
  await navigate('/manifest.webmanifest', 'application/manifest+json');
  await navigate('/', 'application/json');
  await navigate('/?resource=other');
  await navigate('/', 'text/html', { redirected: true, url: origin + '/other' });
  await navigate('/', 'text/html', { url: 'https://other.invalid/' });
  assert.equal(writes.length, 0);
  response = new Error('offline');
  listeners.fetch({ request: { method: 'GET', mode: 'navigate', url: origin + '/' }, respondWith(value) { pending = value; } });
  assert.equal(await pending, 'offline shell');
});

for (const interrupted of [false, true]) {
  test(interrupted ? 'failed install preserves the previous cache' : 'complete install verifies the shell before retiring the previous cache', async () => {
    const listeners = {};
    const previous = 'suspension-lab-previous';
    const current = 'suspension-lab-current';
    const keys = new Set([previous, 'unrelated-cache']);
    const failure = new Error('missing asset');
    let ready = false;
    let claimed = false;
    let requests;
    vm.runInNewContext(worker, {
      CACHE: current,
      SHELL: [['/', 'sha256-shell'], ['/assets/app.js', 'sha256-script']],
      Request: class extends Request {
        constructor(url, options) { super(new URL(url, 'https://app.invalid'), options); }
      },
      self: {
        addEventListener(name, listener) { listeners[name] = listener; },
        async skipWaiting() { ready = true; },
        clients: { async claim() { claimed = true; } },
      },
      caches: {
        async open(key) {
          assert.equal(key, current);
          keys.add(key);
          return { async addAll(list) { requests = list; if (interrupted) throw failure; } };
        },
        async delete(key) { return keys.delete(key); },
        async keys() { return [...keys]; },
      },
    });
    let pending;
    const event = { waitUntil(value) { pending = value; } };
    listeners.install(event);
    if (interrupted) {
      await assert.rejects(pending, failure);
      assert.deepEqual([...keys], [previous, 'unrelated-cache']);
      assert.equal(ready, false);
      return;
    }
    await pending;
    assert.deepEqual(Array.from(requests, request => [new URL(request.url).pathname, request.cache, request.integrity]), [
      ['/', 'reload', 'sha256-shell'], ['/assets/app.js', 'reload', 'sha256-script'],
    ]);
    assert.equal(ready, true);
    assert.ok(keys.has(previous));
    listeners.activate(event);
    await pending;
    assert.deepEqual([...keys], ['unrelated-cache', current]);
    assert.equal(claimed, true);
  });
}
