// npm.cmd run qa -- scripts/perf-ui-verify.mjs [--soak | --burst] [--release]
// Private headless profile, loopback demo server, synthetic task and no model.
// Measure inside the renderer so the harness polling interval is not counted.
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { verifyNativeDemo } from './goal-ui-verify.mjs';
const burst = process.argv.includes('--burst');
const soak = process.argv.includes('--soak');
assert(!(burst && soak), 'Choose one measurement interval');
function stats(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  return {
    n: values.length,
    median: sorted[Math.floor(sorted.length / 2)],
    min: sorted[0],
    max: sorted.at(-1),
  };
}
const launched = performance.now();
await verifyNativeDemo(async function responsiveness({ url, send, field, evaluate }) {
  const runs = [];
  await send('Performance.enable');
  await send('Emulation.setDeviceMetricsOverride', {
    width: 1440,
    height: 920,
    deviceScaleFactor: 1,
    mobile: false,
  });
  const marker = () => {
    const observer = new MutationObserver(() => {
      if (!document.querySelector('.task-room .om-input textarea')) return;
      observer.disconnect();
      requestAnimationFrame(() => requestAnimationFrame(() => performance.mark('room-ready')));
    });
    observer.observe(document, { subtree: true, childList: true });
  };
  await send('Page.addScriptToEvaluateOnNewDocument', { source: '(' + marker + ')()' });
  for (let i = 0; i < 5; i++) {
    await send('Page.navigate', { url: 'about:blank' });
    await send('Network.clearBrowserCache');
    await send('Page.navigate', { url: url + '?post=b26' });
    await field('.task-room .om-input textarea');
    await delay(200);
    runs.push(
      await evaluate(() => {
        const ms = (name) => Math.round(performance.getEntriesByName(name)[0]?.startTime ?? 0);
        const requests = performance.getEntriesByType('resource');
        return {
          readyMs: ms('room-ready'),
          fcpMs: ms('first-contentful-paint'),
          jsBytes: requests
            .filter((r) => r.name.endsWith('.js'))
            .reduce((s, r) => s + r.decodedBodySize, 0),
          requests: requests.length,
        };
      }),
    );
  }
  assert(runs.every((r) => r.readyMs > 0 && r.jsBytes > 0));
  console.log(
    'Uncached',
    JSON.stringify(
      Object.fromEntries(Object.keys(runs[0]).map((k) => [k, stats(runs.map((r) => r[k]))])),
    ),
  );
  const cycle = () =>
    evaluate(async () => {
      const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
      const show = async (tab, target) => {
        const started = performance.now();
        document.querySelector('#task-tab-' + tab).click();
        while (!document.querySelector(target)) {
          if (performance.now() - started > 4000) throw new Error('missing ' + target);
          await frame();
        }
        await frame();
        return Math.round(performance.now() - started);
      };
      return [
        await show('flow', '.flow-canvas .flow-task'),
        await show('chat', '.om-input textarea'),
      ];
    });
  const cold = await cycle();
  async function sample() {
    await send('HeapProfiler.collectGarbage');
    const { metrics } = await send('Performance.getMetrics');
    const wanted = ['JSHeapUsedSize', 'Documents', 'Nodes', 'JSEventListeners', 'TaskDuration'];
    return Object.fromEntries(
      metrics.filter((m) => wanted.includes(m.name)).map((m) => [m.name, m.value]),
    );
  }
  for (let i = 0; i < 5; i++) await cycle();
  await delay(750);
  const first = await sample();
  const times = [],
    start = performance.now();
  const history = [];
  const count = burst ? 1200 : soak ? 600 : 21;
  for (let i = 0; i < count; i++) {
    times.push(await cycle());
    if (burst || soak) {
      await delay(burst ? 120 : 900);
      if ((i + 1) % 100 === 0) {
        history.push(await sample());
        console.log('cycle', i + 1, history.at(-1));
      }
    }
  }
  await delay(1000);
  const last = await sample();
  console.log(
    'Switch',
    JSON.stringify({
      cold,
      flowMs: stats(times.map((t) => t[0])),
      chatMs: stats(times.map((t) => t[1])),
      first,
      last,
      elapsedMs: Math.round(performance.now() - start),
      includingBootMs: Math.round(performance.now() - launched),
    }),
  );
  assert(last.Documents <= first.Documents + 2, 'retained documents');
  assert(last.JSHeapUsedSize < first.JSHeapUsedSize + 8 * 1024 * 1024, 'unexpected heap growth');
  assert(last.Nodes < first.Nodes + 3000, 'unexpected DOM growth');
  assert(last.JSEventListeners < first.JSEventListeners + 100, 'unexpected listener growth');
});
