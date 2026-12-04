import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { after, test } from 'node:test';
import { chromium, firefox, webkit } from 'playwright';

const engines = { chromium, firefox, webkit };
const selected = process.argv.slice(2);
if (selected.some((name) => !Object.hasOwn(engines, name))) {
  throw new Error('Expected browser names: chromium, firefox, webkit');
}
const source = await readFile(new URL('../../dist/index.js', import.meta.url), 'utf8');
const html = `<!doctype html><html><head><style>
body { margin: 0; } article { margin: 0; } img { display: block; }
.responsive { width: 100% !important; grid-template-columns: repeat(3, minmax(0, 1fr)) !important; }
@media (max-width: 500px) { .responsive { grid-template-columns: repeat(2, minmax(0, 1fr)) !important; } }
@media (max-width: 320px) { .responsive { grid-template-columns: minmax(0, 1fr) !important; } }
</style></head><body></body></html>`;
const server = createServer((request, response) => {
  if (request.url === '/') {
    response.writeHead(200, { 'Content-Type': 'text/html' }).end(html);
  } else if (request.url === '/index.js') {
    response.writeHead(200, { 'Content-Type': 'text/javascript' }).end(source);
  } else if (request.url === '/short.svg' || request.url === '/tall.svg') {
    const height = request.url === '/short.svg' ? 80 : 240;
    response.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store' });
    response.end(
      `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="${height}"><rect width="100" height="${height}" fill="navy"/></svg>`,
    );
  } else {
    response.writeHead(404).end();
  }
});
await new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(0, '127.0.0.1', resolve);
});
after(async () => {
  server.closeAllConnections();
  await new Promise((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
});
const origin = `http://127.0.0.1:${server.address().port}`;

function installFixture({ withoutRO = false, withoutMO = false }) {
  const NativeMutationObserver = window.MutationObserver;
  const nativeFrame = window.requestAnimationFrame.bind(window);
  let frames = 0;
  let mutations = 0;
  const errors = [];
  window.requestAnimationFrame = (callback) =>
    nativeFrame((time) => {
      frames++;
      callback(time);
    });
  new NativeMutationObserver(() => mutations++).observe(document, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['style', 'class', 'hidden', 'src'],
  });
  window.addEventListener('error', (event) => {
    if (event.message) errors.push(event.message);
  });
  window.addEventListener('unhandledrejection', (event) => errors.push(String(event.reason)));
  if (withoutRO) window.ResizeObserver = undefined;
  if (withoutMO) window.MutationObserver = undefined;
  const frame = () => new Promise(nativeFrame);
  const check = (condition, message) => {
    if (!condition) throw new Error(message);
  };
  const grid = (heights = [80, 60, 40]) => {
    const element = document.createElement('div');
    element.style.cssText =
      'display:grid;width:220px;grid-template-columns:minmax(0,1fr);gap:4px;align-content:start;';
    for (const height of heights) {
      const item = document.createElement('article');
      item.style.height = `${height}px`;
      element.append(item);
    }
    document.body.append(element);
    return element;
  };
  const snapshot = (element, properties) =>
    properties.map((name) => [
      name,
      element.style.getPropertyValue(name),
      element.style.getPropertyPriority(name),
    ]);
  const geometry = (element) => {
    const bounds = element.getBoundingClientRect();
    const items = [...element.children];
    const rects = items.map((item) => item.getBoundingClientRect());
    check(getComputedStyle(element).gridAutoRows === '1px', 'Expected managed 1px Grid rows');
    for (let i = 0; i < items.length; i++) {
      check(
        /^span [1-9]\d*$/.test(items[i].style.gridRowEnd),
        `Missing positive span for card ${i}`,
      );
      check(
        rects[i].left >= bounds.left && rects[i].right <= bounds.right,
        `Card ${i} exceeds grid width`,
      );
      // Stretch the box briefly to measure its allocated Grid area, preserving the authored styles.
      const inline = items[i].getAttribute('style');
      items[i].style.cssText +=
        ';height:auto!important;min-height:0!important;max-height:none!important;padding:0!important;border-width:0!important;align-self:stretch!important;';
      const allocatedHeight = items[i].getBoundingClientRect().height;
      items[i].setAttribute('style', inline);
      check(allocatedHeight >= rects[i].height, `Grid area clips card ${i}`);
      const span = Number(items[i].style.gridRowEnd.slice(5));
      const usedGap =
        span > 1
          ? (allocatedHeight - span) / (span - 1)
          : Number.parseFloat(getComputedStyle(element).rowGap) || 0;
      check(
        rects[i].height === 0 || allocatedHeight - rects[i].height < 1 + usedGap,
        `Grid area reserves an unnecessary row for card ${i}`,
      );
      for (let j = i + 1; j < items.length; j++) {
        const horizontal =
          Math.min(rects[i].right, rects[j].right) > Math.max(rects[i].left, rects[j].left);
        const vertical =
          Math.min(rects[i].bottom, rects[j].bottom) > Math.max(rects[i].top, rects[j].top);
        check(!(horizontal && vertical), `Cards ${i} and ${j} overlap`);
      }
    }
    return rects;
  };
  const signature = (grids) =>
    JSON.stringify([
      frames,
      mutations,
      ...grids.map((element) =>
        [element, ...element.children].map((item) => {
          const rect = item.getBoundingClientRect();
          return [rect.x, rect.y, rect.width, rect.height, item.style.gridRowEnd];
        }),
      ),
    ]);
  const settle = async (...grids) => {
    let previous;
    let stable = 0;
    for (let i = 0; i < 180 && stable < 5; i++) {
      await frame();
      const current = signature(grids);
      stable = current === previous ? stable + 1 : 0;
      previous = current;
    }
    check(stable === 5, 'Layout did not stabilize within 180 animation frames');
    for (let i = 0; i < 8; i++) await frame();
    check(signature(grids) === previous, 'Layout continued after stabilization');
    check(errors.length === 0, `Browser errors: ${errors.join('; ')}`);
  };
  const load = async (image, url, expected = 'load') => {
    let outcome;
    const loaded = () => {
      outcome = 'load';
    };
    const failed = () => {
      outcome = 'error';
    };
    image.addEventListener('load', loaded);
    image.addEventListener('error', failed);
    try {
      image.src = url;
      for (let i = 0; i < 180 && !outcome; i++) await frame();
      check(outcome === expected, `Image ${url}: expected ${expected}, received ${outcome}`);
    } finally {
      image.removeEventListener('load', loaded);
      image.removeEventListener('error', failed);
    }
  };
  window.fixture = { check, grid, snapshot, geometry, settle, load, errors };
}

await test('browser regressions', { timeout: 540_000 }, async (suite) => {
  for (const name of selected.length ? selected : Object.keys(engines)) {
    await suite.test(name, { timeout: 180_000 }, async (t) => {
      const browser = await engines[name].launch({ headless: true });
      t.after(() => browser.close());
      const runCase = async (title, run, disabled = {}) =>
        t.test(title, { timeout: 30_000 }, async (caseTest) => {
          const context = await browser.newContext({ viewport: { width: 780, height: 700 } });
          caseTest.after(() => context.close());
          await context.addInitScript(installFixture, disabled);
          const page = await context.newPage();
          const errors = [];
          page.on('pageerror', (error) => errors.push(error.message));
          page.setDefaultTimeout(5_000);
          await page.goto(origin);
          await page.evaluate(async () => {
            window.MasonrySimple = (await import('/index.js')).default;
            window.fixture.check(
              typeof window.MasonrySimple === 'function',
              'Missing constructor export',
            );
          });
          await run(page);
          assert.deepEqual(errors, []);
          assert.deepEqual(await page.evaluate(() => window.fixture.errors), []);
        });

      await runCase(
        'lifecycle restores priorities and transfers ownership safely',
        async (page) => {
          await page.evaluate(async () => {
            const { grid, check, snapshot, settle, geometry } = window.fixture;
            const first = grid([63, 91]);
            const second = grid([45]);
            const card = first.firstElementChild;
            const properties = ['grid-auto-rows', 'contain', 'align-items'];
            for (const [property, value] of [
              ['grid-auto-rows', '7px'],
              ['contain', 'paint'],
              ['align-items', 'end'],
            ]) {
              first.style.setProperty(property, value, 'important');
            }
            first.style.backgroundColor = 'red';
            card.style.setProperty('grid-row-end', 'span 2', 'important');
            const originalGrid = snapshot(first, properties);
            const originalCard = snapshot(card, ['grid-row-end']);
            const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
            const owner = new window.MasonrySimple({ container: first });
            const competitor = new window.MasonrySimple({ container: first });
            const other = new window.MasonrySimple({ container: second });
            owner.init();
            owner.init();
            other.init();
            await settle(first, second);
            const active = snapshot(first, properties);
            let rejected = false;
            try {
              competitor.init();
            } catch {
              rejected = true;
            }
            check(
              rejected && same(active, snapshot(first, properties)),
              'Second owner changed active container',
            );
            card.remove();
            await settle(first, second);
            check(
              same(originalCard, snapshot(card, ['grid-row-end'])),
              'Removal did not restore card priority/value',
            );
            first.append(card);
            await settle(first, second);
            geometry(first);
            second.append(card);
            await settle(first, second);
            geometry(second);
            const transferred = snapshot(card, ['grid-row-end']);
            owner.destroy();
            owner.destroy();
            await settle(second);
            check(
              same(transferred, snapshot(card, ['grid-row-end'])),
              'Old owner overwrote transferred card',
            );
            check(
              same(originalGrid, snapshot(first, properties)),
              'Container did not restore values/priorities',
            );
            check(first.style.backgroundColor === 'red', 'Unrelated style changed');
            other.destroy();
            other.destroy();
            check(
              same(originalCard, snapshot(card, ['grid-row-end'])),
              'New owner did not restore original card',
            );
            competitor.init();
            await settle(first);
            geometry(first);
            competitor.destroy();
            for (let i = 0; i < 3; i++) {
              owner.init();
              await settle(first);
              geometry(first);
              owner.destroy();
              check(
                same(originalGrid, snapshot(first, properties)),
                'Reinit changed original styles',
              );
            }
          });
        },
      );

      await runCase('responsive columns preserve geometry in both box models', async (page) => {
        await page.evaluate(async () => {
          const grid = window.fixture.grid([60, 96, 41, 112, 30, 75]);
          grid.className = 'responsive';
          grid.style.cssText += 'box-sizing:border-box;padding:7px;border:2px solid;gap:10px';
          [...grid.children].forEach((item, i) => {
            item.style.cssText += `box-sizing:${i % 2 ? 'border-box' : 'content-box'};padding:3px;border:2px solid;`;
          });
          window.responsiveGrid = grid;
          window.controller = new window.MasonrySimple({ container: grid });
          window.controller.init();
        });
        for (const [width, columns] of [
          [780, 3],
          [450, 2],
          [280, 1],
          [780, 3],
        ]) {
          await page.setViewportSize({ width, height: 700 });
          const actual = await page.evaluate(async () => {
            await window.fixture.settle(window.responsiveGrid);
            window.fixture.geometry(window.responsiveGrid);
            return getComputedStyle(window.responsiveGrid).gridTemplateColumns.split(' ').length;
          });
          assert.equal(actual, columns);
        }
        await page.evaluate(() => window.controller.destroy());
      });

      await runCase('fractional gaps never overlap tall ordinary grid areas', async (page) => {
        await page.evaluate(async () => {
          const { grid, settle, geometry } = window.fixture;
          // Total height stays below 6000 rows even with zero gap.
          for (const gap of [0.2, 0.5, 0, 4]) {
            const element = grid([5000, 40.5, 71.25]);
            element.style.rowGap = `${gap}px`;
            const controller = new window.MasonrySimple({ container: element });
            controller.init();
            await settle(element);
            geometry(element);
            controller.destroy();
            element.remove();
          }
        });
      });

      await runCase(
        'text, card border-box and repeated image changes update a fixed container',
        async (page) => {
          await page.evaluate(async () => {
            const { grid, settle, geometry, check, load } = window.fixture;
            const element = grid([40, 60]);
            element.style.height = '1600px';
            const card = element.firstElementChild;
            card.style.cssText = 'line-height:20px;font-family:monospace;';
            card.textContent = 'Short';
            const controller = new window.MasonrySimple({ container: element });
            controller.init();
            await settle(element);
            let previous = card.style.gridRowEnd;
            card.textContent = 'A longer sentence that wraps into more lines. '.repeat(15);
            await settle(element);
            check(previous !== card.style.gridRowEnd, 'Text resize did not update span');
            geometry(element);
            previous = card.style.gridRowEnd;
            card.style.padding = '17px';
            card.style.border = '5px solid';
            await settle(element);
            check(previous !== card.style.gridRowEnd, 'Border-box resize did not update span');
            geometry(element);
            const image = new Image();
            image.style.width = '100px';
            card.replaceChildren(image);
            for (const url of ['/short.svg', '/tall.svg', '/short.svg']) {
              previous = card.style.gridRowEnd;
              await load(image, url);
              await settle(element);
              check(previous !== card.style.gridRowEnd, `Image resize did not update span: ${url}`);
              geometry(element);
            }
            await load(image, '/broken.svg', 'error');
            await settle(element);
            geometry(element);
            check(
              element.getBoundingClientRect().height === 1600,
              'Container fixture unexpectedly resized',
            );
            controller.destroy();
          });
        },
      );

      await runCase(
        'nested grids and hidden-to-visible settle without manual refresh',
        async (page) => {
          await page.evaluate(async () => {
            const { grid, settle, geometry, check } = window.fixture;
            const outer = grid([50]);
            const inner = grid([70, 80]);
            inner.style.width = '100%';
            outer.append(inner);
            const nested = new window.MasonrySimple({ container: inner });
            const parent = new window.MasonrySimple({ container: outer });
            nested.init();
            parent.init();
            await settle(inner, outer);
            const span = inner.style.gridRowEnd;
            inner.firstElementChild.style.height = '300px';
            await settle(inner, outer);
            check(inner.style.gridRowEnd !== span, 'Nested resize did not propagate');
            geometry(inner);
            geometry(outer);
            outer.style.display = 'none';
            await settle(inner, outer);
            outer.style.display = 'grid';
            await settle(inner, outer);
            geometry(inner);
            geometry(outer);
            parent.destroy();
            nested.destroy();
          });
        },
      );

      await runCase(
        'image fallback handles repeated load/error and explicit content refresh',
        async (page) => {
          await page.evaluate(async () => {
            const { grid, settle, geometry, check, load } = window.fixture;
            const element = grid([40, 60]);
            const card = element.firstElementChild;
            card.style.height = 'auto';
            const image = new Image();
            image.style.width = '100px';
            card.append(image);
            const controller = new window.MasonrySimple({ container: element });
            controller.init();
            await settle(element);
            for (const url of ['/short.svg', '/tall.svg', '/short.svg']) {
              const span = card.style.gridRowEnd;
              await load(image, url);
              await settle(element);
              check(card.style.gridRowEnd !== span, 'Fallback did not update after image load');
              geometry(element);
            }
            await load(image, '/broken.svg', 'error');
            await settle(element);
            geometry(element);
            card.textContent = 'Text needs an explicit refresh without ResizeObserver. '.repeat(10);
            controller.refresh();
            await settle(element);
            geometry(element);
            controller.destroy();
            const restored = card.style.gridRowEnd;
            card.append(image);
            await load(image, '/tall.svg');
            await settle(element);
            check(card.style.gridRowEnd === restored, 'Destroyed fallback still writes styles');
          });
        },
        { withoutRO: true },
      );

      await runCase(
        'refresh reconciles additions and removals without observers',
        async (page) => {
          await page.evaluate(async () => {
            const { grid, settle, geometry, check } = window.fixture;
            const element = grid([40, 60]);
            const controller = new window.MasonrySimple({ container: element });
            controller.init();
            await settle(element);
            const added = document.createElement('article');
            added.style.height = '120px';
            added.style.setProperty('grid-row-end', 'span 3', 'important');
            element.append(added);
            controller.refresh();
            await settle(element);
            geometry(element);
            added.remove();
            controller.refresh();
            await settle(element);
            check(added.style.gridRowEnd === 'span 3', 'Removed fallback card was not restored');
            check(
              added.style.getPropertyPriority('grid-row-end') === 'important',
              'Removed fallback priority lost',
            );
            element.firstElementChild.style.height = '250px';
            controller.refresh();
            await settle(element);
            geometry(element);
            controller.destroy();
          });
        },
        { withoutRO: true, withoutMO: true },
      );

      await runCase('CSS visual reordering preserves DOM and Tab order', async (page) => {
        const order = await page.evaluate(async () => {
          const { grid, settle, geometry } = window.fixture;
          const element = grid([]);
          element.style.gridTemplateColumns = 'repeat(2,minmax(0,1fr))';
          for (let i = 0; i < 4; i++) {
            const button = document.createElement('button');
            button.id = `card-${i}`;
            button.textContent = `Card ${i}`;
            button.tabIndex = 0;
            button.style.height = '40px';
            element.append(button);
          }
          window.controller = new window.MasonrySimple({ container: element });
          window.controller.init();
          await settle(element);
          element.firstElementChild.style.order = '2';
          element.style.gridAutoFlow = 'row dense';
          window.controller.refresh();
          await settle(element);
          geometry(element);
          document.body.tabIndex = -1;
          document.body.focus();
          return {
            dom: [...element.children].map((item) => item.id),
            visual: [...element.children]
              .sort((a, b) => {
                const first = a.getBoundingClientRect();
                const second = b.getBoundingClientRect();
                return first.top - second.top || first.left - second.left;
              })
              .map((item) => item.id),
            flow: getComputedStyle(element).gridAutoFlow,
          };
        });
        const expected = ['card-0', 'card-1', 'card-2', 'card-3'];
        assert.deepEqual(order.dom, expected);
        assert.notDeepEqual(order.visual, expected);
        assert.equal(order.flow, 'dense');
        const focused = [];
        for (let i = 0; i < 4; i++) {
          await page.keyboard.press('Tab');
          focused.push(await page.evaluate(() => document.activeElement.id));
        }
        assert.deepEqual(focused, expected);
        await page.evaluate(() => window.controller.destroy());
      });
    });
  }
});
