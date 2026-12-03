import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium } from 'playwright';
import { artifactDirectory } from '../scripts/safe-files.mjs';

const url = process.env.SUSPENSION_TEST_URL || 'http://127.0.0.1:5173';
const release = process.env.SUSPENSION_TEST_OFFLINE === '1';
const output = artifactDirectory(process.cwd(), release ? 'output/rig-timeline-release' : 'output/rig-timeline-dev');
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
const page = await context.newPage();
page.setDefaultTimeout(60_000);
const errors = [];
const modelResponses = new Map();
page.on('response', response => {
  if (new URL(response.url()).pathname.endsWith('.glb')) modelResponses.set(response.url(), response);
});
page.on('pageerror', error => errors.push(error.message));
page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
const inspect = () => page.evaluate(() => {
  const app = window.suspensionLab;
  const diagnostics = app.getSceneDiagnostics();
  return { pose: app.displayedState(), live: app.snapshot(), asset: diagnostics.asset,
    tire: diagnostics.tire, damper: diagnostics.mechanical.damper,
    travelHud: document.getElementById('travel-value').textContent,
    timeHud: document.getElementById('viewport-time').textContent };
});

try {
  await page.clock.install();
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.suspensionLab?.getSceneDiagnostics().asset);
  const assetURL = new URL((await inspect()).asset.url, url).href;
  const response = modelResponses.get(assetURL);
  assert.ok(response?.ok(), 'The page loaded the displayed GLB');
  const model = await response.body();
  assert.equal(model.subarray(0, 4).toString(), 'glTF');
  assert.equal(model.readUInt32LE(8), model.length);
  const schema = JSON.parse(model.toString('utf8', 20, 20 + model.readUInt32LE(12)));
  for (const name of ['BeltFrame', 'RollerLeft', 'HolderFrame', 'WheelRim', 'BrakeRotor', 'BrakeCaliper', 'TireCarcass', 'DamperShell', 'StrutShell', 'ForgedArm']) {
    assert.ok(schema.nodes.some(node => node.name === name), name);
  }
  assert.ok(model.length < 3_000_000);
  assert.equal((await inspect()).damper.modelNode, 'DamperShell');
  await page.locator('#viewport').screenshot({ path: path.join(output, 'rig.png') });
  await page.selectOption('#render-quality', 'standard');

  await page.evaluate(() => {
    const app = window.suspensionLab;
    app.setConfig({ holderMode: 'sprung', road: 'step', speed: 36, roadSpacing: 4, roadHeight: .14, roadRepeatCount: 1, travelBump: .03 });
    app.advance(2.7);
  });
  const initial = await inspect();
  const slider = page.locator('#timeline-scrubber');
  assert.ok(Number(await slider.getAttribute('max')) > 300);
  const peak = page.getByRole('button', { name: /최대 이동량/ });
  await peak.click();
  const historical = await inspect();
  assert.ok(historical.pose.time < initial.live.time);
  assert.equal(historical.pose.time, historical.asset.time);
  assert.deepEqual(historical.live, initial.live);
  assert.equal(historical.asset.wheelRotation, -historical.pose.wheelRotation);
  assert.equal(historical.asset.rotorRotation, historical.asset.wheelRotation);
  assert.equal(historical.asset.caliperRotation, initial.asset.caliperRotation);
  assert.equal(historical.asset.rollerRotation, historical.pose.distance / .116);
  assert.equal(historical.tire.contactForceN, historical.pose.contactForce);
  assert.ok(Math.abs(historical.asset.wheelY - initial.asset.wheelY) > .005);
  assert.ok(Math.abs(historical.asset.holderY - initial.asset.holderY) > .001);
  assert.ok(Math.abs(historical.damper.bodyLengthM - initial.damper.bodyLengthM) > .001);
  assert.equal(historical.asset.damperDissipationWatts, Math.max(0, historical.pose.damperForce * (historical.pose.wheelVelocity - historical.pose.bodyVelocity)));
  assert.equal(historical.travelHud, (historical.pose.travel * 1000).toFixed(1));
  assert.equal(historical.timeHud, `t ${historical.pose.time.toFixed(3)} s`);
  await page.locator('#session-timeline').screenshot({ path: path.join(output, 'timeline.png') });

  await page.locator('.workspace-nav a[href="#analysis-section"]').click();
  const playhead = page.locator('#motion-chart [data-chart-layer=playhead]');
  assert.equal(Number(await playhead.getAttribute('data-time')), historical.pose.time);
  await page.locator('.workspace-nav a[href="#test-bench"]').click();
  await slider.focus();
  await slider.press('Home');
  assert.equal((await inspect()).pose.time, 0);
  // Deliver real animation frames for a known interval, independent of GPU and input latency.
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 60_000));
  try {
    const play = page.locator('#timeline-play');
    await play.click({ force: true });
    assert.equal(await play.getAttribute('aria-pressed'), 'true');
    await page.clock.runFor(300);
    await play.click({ force: true });
    assert.equal(await play.getAttribute('aria-pressed'), 'false');
    const paused = await inspect();
    assert.ok(paused.pose.time > .04 && paused.pose.time < initial.live.time);
    assert.equal(paused.live.time, initial.live.time);
    assert.equal(paused.asset.time, paused.pose.time);
    assert.equal(paused.timeHud, `t ${paused.pose.time.toFixed(3)} s`);
    assert.equal(Number(await playhead.getAttribute('data-time')), paused.pose.time);
  } finally {
    await page.clock.resume();
  }
  await page.locator('#timeline-now').click();
  assert.equal((await inspect()).pose.time, initial.live.time);

  await page.selectOption('#structure', 'macpherson');
  assert.equal((await inspect()).damper.modelNode, 'StrutShell');
  assert.ok(await slider.isDisabled());
  await page.locator('#detail-disclosure > summary').click();
  await page.locator('#inspect-damper').click();
  await page.waitForFunction(() => window.suspensionLab.getSceneDiagnostics().mechanical.cutaway);
  await page.locator('#viewport canvas').screenshot({ path: path.join(output, 'cutaway.png') });
  await page.locator('#inspection-banner-exit').click();
  await page.setViewportSize({ width: 390, height: 844 });
  const mobile = await page.locator('#session-timeline').evaluate(element => ({
    panel: element.getBoundingClientRect().width, page: document.documentElement.scrollWidth, screen: innerWidth,
  }));
  assert.ok(mobile.panel > 250 && mobile.page <= mobile.screen + 1);

  if (release) {
    const ready = await page.evaluate(() => window.suspensionLab.offlineReady);
    assert.ok(ready.available);
    await page.waitForFunction(() => navigator.serviceWorker.controller);
    await context.setOffline(true);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.suspensionLab?.getSceneDiagnostics().asset);
    assert.equal((await inspect()).damper.modelNode, 'StrutShell');
  }
  assert.deepEqual(errors, []);
  console.log(`Verified GLB (${model.length} bytes), node motion, chart/HUD/seek, replay, cutaway and mobile${release ? ', including offline reload' : ''}.`);
} catch (error) {
  if (errors.length) console.error(errors.join('\n'));
  throw error;
} finally {
  await context.close();
  await browser.close();
}
