import { artifactDirectory } from '../scripts/safe-files.mjs';
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { once } from 'node:events';
import path from 'node:path';
import { build } from 'vite';

const url=process.env.SUSPENSION_TEST_URL || 'http://127.0.0.1:5175';
const suffix=process.env.SUSPENSION_TEST_OUTPUT_SUFFIX||'';
if(suffix&&!/^[a-z0-9-]+$/.test(suffix))throw new Error('Invalid test output suffix');
const output = artifactDirectory(process.cwd(), 'output/offline-release'+(suffix?'-'+suffix:''));
const results=[];
const browser=await chromium.launch({ headless:true });
const context=await browser.newContext({ viewport:{width:1440,height:1000} });
const page=await context.newPage();
const errors=[],external=[];
page.on('pageerror',error=>errors.push(error.message));
page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
page.on('request',request=>{const address=request.url();if(address.startsWith('http')&&new URL(address).origin!==new URL(url).origin)external.push(address);});
function rawRequest(pathname, method = 'GET') {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const request = http.request({ hostname: parsed.hostname, port: parsed.port, path: pathname, method, agent: false }, response => {
      let text = '';
      response.on('data', chunk => text += chunk);
      response.on('end', () => resolve({ status: response.statusCode, text, headers: response.headers }));
    });
    request.on('error', reject);
    request.end();
  });
}

async function verifyInterruptedUpdate() {
  const update = await build({
    logLevel: 'error', build: { write: false },
    plugins: [{
      name: 'offline-update-fixture',
      transformIndexHtml: html => html.replace('<html lang="ko">', '<html lang="ko" data-update-fixture="new">'),
      transform(source, id) {
        if (id.endsWith('/src/main.js')) return source + '\nwindow.offlineUpdateFixture = true;';
      },
    }],
  });
  const files = new Map(update.output.map(item => ['/' + item.fileName, item.code ?? item.source]));
  const entry = files.get('/index.html').match(/<script type="module"[^>]+src="([^"]+)"/)[1];
  const stable = new Map(fs.readdirSync('dist', { recursive: true, withFileTypes: true })
    .filter(file => file.isFile()).map(file => {
      const filename = path.join(file.parentPath, file.name);
      return ['/' + path.relative('dist', filename).split(path.sep).join('/'), fs.readFileSync(filename)];
    }));
  const types = { html: 'text/html', js: 'text/javascript', css: 'text/css', json: 'application/json', glb: 'model/gltf-binary',
    webmanifest: 'application/manifest+json', svg: 'image/svg+xml', png: 'image/png', txt: 'text/plain' };
  let stage = 'original';
  const failedDownload = Promise.withResolvers();
  let missedDownloads = 0;
  const updateRequests = [];
  const server = http.createServer((request, response) => {
    const pathname = request.url === '/' ? '/index.html' : request.url;
    if (stage !== 'original') updateRequests.push(`${stage} ${pathname}`);
    if (stage === 'interrupted' && pathname === entry) {
      missedDownloads++;
      // Let the test observe the installing worker before its first response fails.
      failedDownload.promise.then(() => response.writeHead(503).end());
    } else if (pathname === '/test-control') {
      response.writeHead(200, { 'Content-Type': 'text/html' }).end('<!doctype html><title>Update control</title>');
    } else {
      const file = (stage === 'original' ? undefined : files.get(pathname)) ?? stable.get(pathname);
      if (file === undefined) return response.writeHead(404).end();
      response.writeHead(200, { 'Content-Type': types[pathname.split('.').at(-1)] ?? 'application/octet-stream',
        'Cache-Control': 'no-store' }).end(file);
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  const disconnect = async () => {
    const closed = once(server, 'close');
    server.close();
    server.closeAllConnections();
    await closed;
  };
  const updateContext = await browser.newContext();
  updateContext.setDefaultTimeout(60_000);
  try {
    const address = `http://127.0.0.1:${port}/`;
    const original = await updateContext.newPage();
    await original.goto(address + 'test-control');
    await original.evaluate(async () => { await navigator.serviceWorker.register('/sw.js'); });
    await original.waitForFunction(() => navigator.serviceWorker.controller, null, { polling: 100 });
    await original.evaluate(() => { window.originalWorker = navigator.serviceWorker.controller; });
    assert.equal(stable.has(entry), false);

    stage = 'interrupted';
    await original.evaluate(async () => {
      const registration = await navigator.serviceWorker.ready;
      registration.addEventListener('updatefound', () => { window.failedWorker = registration.installing; }, { once: true });
      await registration.update();
    });
    await original.waitForFunction(() => window.failedWorker, null, { polling: 100 });
    failedDownload.resolve();
    await original.waitForFunction(() => window.failedWorker?.state === 'redundant', null, { polling: 100 });
    const next = await updateContext.newPage();
    await next.goto(address, { waitUntil: 'domcontentloaded' });
    assert.equal(await next.locator('html').getAttribute('data-update-fixture'), 'new');
    assert.equal(await next.evaluate(() => !!window.suspensionLab), false);
    assert.ok(missedDownloads >= 2, `Both the page and worker must request the missing bundle: ${updateRequests.join(', ')}`);
    assert.equal(await original.evaluate(() => navigator.serviceWorker.controller === window.originalWorker), true);

    await disconnect();
    await next.reload({ waitUntil: 'domcontentloaded' });
    assert.equal(await next.locator('html').getAttribute('data-update-fixture'), null);
    await next.waitForFunction(() => window.suspensionLab);
    await next.evaluate(() => { window.recoveredWorker = navigator.serviceWorker.controller; });

    stage = 'complete';
    server.listen(port, '127.0.0.1');
    await once(server, 'listening');
    await original.evaluate(async () => (await navigator.serviceWorker.ready).update().then(() => {}));
    await original.waitForFunction(() => navigator.serviceWorker.controller !== window.originalWorker, null, { polling: 100, timeout: 60000 }).catch(error => {
      throw new Error(`Update did not activate. Requests: ${updateRequests.join(', ')}`, { cause: error });
    });
    await next.waitForFunction(() => navigator.serviceWorker.controller && navigator.serviceWorker.controller !== window.recoveredWorker, null, { polling: 100 });
    await disconnect();
    await next.reload({ waitUntil: 'domcontentloaded' });
    assert.equal(await next.locator('html').getAttribute('data-update-fixture'), 'new');
    await next.waitForFunction(() => window.suspensionLab && window.offlineUpdateFixture);
  } finally {
    failedDownload.resolve();
    await updateContext.close();
    if (server.listening) await disconnect();
  }
}

try {
  await verifyInterruptedUpdate();
  results.push('중단된 업데이트 후 이전 버전 복구 · 재시도 후 새 버전 오프라인 실행');
  await page.goto(url,{waitUntil:'networkidle'});
  await page.waitForFunction(()=>window.suspensionLab);
  const manifest=JSON.parse((await rawRequest('/manifest.webmanifest')).text);
  assert.equal(manifest.display,'standalone');assert.equal(manifest.start_url,'/');
  for(const icon of manifest.icons)assert.equal((await rawRequest('/'+icon.src.replace(/^\//,''))).status,200);
  assert.match((await rawRequest('/THREE-LICENSE.txt')).text,/MIT License/);
  results.push('배포 매니페스트 · 아이콘 · Three.js 라이선스');

  const ready=await page.evaluate(()=>window.suspensionLab.offlineReady);
  assert.equal(ready.available,true);
  await page.waitForFunction(()=>navigator.serviceWorker.controller);
  const assets=JSON.parse((await rawRequest('/asset-manifest.json')).text);
  const cached=await page.evaluate(async()=>{const keys=await caches.keys();const cache=await caches.open(keys.find(key=>key.startsWith('suspension-lab-')));return (await cache.keys()).map(request=>new URL(request.url).pathname);});
  for(const asset of ['/', '/manifest.webmanifest','/app-icon-192.png','/app-icon-512.png',...assets])assert.ok(cached.includes(asset),asset+' must be precached');
  results.push('서비스 워커 활성화 · 전체 정적 에셋 사전 캐시');

  const nonShell = await context.newPage();
  await nonShell.goto(url + '/manifest.webmanifest');
  await nonShell.close();
  await context.setOffline(true);
  await page.reload({waitUntil:'networkidle'});
  await page.waitForFunction(()=>window.suspensionLab);
  await page.evaluate(()=>window.suspensionLab.productReady);
  await page.locator('.workspace-nav a[href="#experiment-workspace"]').click();
  await page.locator('#experiment-duration').fill('1');
  await page.locator('#experiment-name').fill('오프라인 배포 검증');
  await page.locator('#record-experiment-btn').click();
  await page.waitForFunction(()=>window.suspensionLab.getExperiments().some(run=>run.name==='오프라인 배포 검증'));
  assert.ok(await page.evaluate(()=>window.suspensionLab.getProductState().recordCount>=1));
  await page.locator('#experiment-overlay-chart').scrollIntoViewIfNeeded();
  const plot=await page.locator('#experiment-overlay-chart').boundingBox();
  await page.mouse.move(plot.x+plot.width/2,plot.y+plot.height/2);
  assert.match(await page.locator('#experiment-overlay-readout').textContent(),/오프라인 배포 검증/);
  await page.mouse.move(1,1);
  assert.match(await page.locator('#experiment-overlay-readout').textContent(),/^포인터를 올려/);
  results.push('네트워크 차단 후 새로고침 · 계산 · IndexedDB 시험 기록');
  fs.mkdirSync(output,{recursive:true});
  await page.screenshot({path:output+'/offline.png',fullPage:true});
  await context.setOffline(false);
  await page.setViewportSize({width:390,height:844});
  await page.locator('.workspace-nav a[href="#engineering-validation"]').click();
  await page.locator('#component-profile-clear-btn').click();
  await page.waitForTimeout(120);
  const textBounds=await page.locator('#component-profile-chart').evaluate(svg=>{
    const text=svg.querySelector('text'),a=svg.getBoundingClientRect(),b=text.getBoundingClientRect();
    return {text:text.textContent,inside:b.left>=a.left&&b.right<=a.right&&b.top>=a.top&&b.bottom<=a.bottom};
  });
  assert.equal(textBounds.text,'부품 특성표를 가져오세요.');assert.ok(textBounds.inside);
  await page.locator('#component-profile-chart').screenshot({path:output+'/empty-mobile.png'});

  assert.equal(errors.length,0,errors.join('\n'));assert.equal(external.length,0,external.join('\n'));
  results.push('배포 CSP에서 콘솔 오류 0 · 외부 네트워크 요청 0');
  const head=await rawRequest('/','HEAD');assert.equal(head.status,200);assert.equal(head.text,'');assert.ok(head.headers['content-security-policy']);
  assert.equal((await rawRequest('/','POST')).status,405);
  results.push('배포 서버 HEAD · 허용 메서드 · 보안 헤더');
  for(const target of ['/..%2Fpackage.json','/%2e%2e%5cpackage.json'])assert.equal((await rawRequest(target)).status,403);
  assert.equal((await rawRequest('/%ZZ')).status,400);
  assert.equal((await rawRequest('/package.json')).status,404);
  results.push('서버 외부 경로 · 잘못된 인코딩 접근 차단');
  const entryScripts=await page.locator('script[type="module"][src]').evaluateAll(nodes=>nodes.map(node=>new URL(node.src).pathname));
  fs.writeFileSync(output+'/report.json',JSON.stringify({baseURL:url,entryScripts,passed:results.length,checks:results,errors,external},null,2));
  console.log(JSON.stringify({passed:results.length,checks:results},null,2));
} finally {await context.close();await browser.close();}
