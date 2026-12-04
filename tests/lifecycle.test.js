import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import MasonrySimple from '../dist/index.js';

function setup(t) {
  const dom = installDomMocks();
  t.after(dom.restore);
  const container = new MockContainer();
  const item = new MockItem(180);
  container.children = [item];
  const masonry = new MasonrySimple({ container });
  t.after(() => masonry.destroy());
  return { ...dom, container, item, masonry };
}

function snapshot(element) {
  return ['grid-row-end', 'grid-auto-rows', 'contain', 'align-items'].map((name) => [
    name,
    element.style.getPropertyValue(name),
    element.style.getPropertyPriority(name),
  ]);
}

test('all public methods are safe in SSR for ESM and CJS', async (t) => {
  const old = globalThis.document;
  globalThis.document = undefined;
  t.after(() => {
    globalThis.document = old;
  });
  const CjsMasonry = (await import('../dist/index.cjs')).default;
  for (const Class of [MasonrySimple, CjsMasonry]) {
    for (const options of [undefined, { container: '.missing' }]) {
      const m = new Class(options);
      assert.doesNotThrow(() => {
        m.init();
        m.refresh();
        m.destroy();
        m.init();
        m.destroy();
      });
    }
  }
});

test('missing container is a no-op and can be found by a later init', (t) => {
  const { container, flushRaf } = setup(t);
  const m = new MasonrySimple({ container: '.late' });
  t.after(() => m.destroy());
  m.init();
  m.refresh();
  m.destroy();
  assert.equal(MockResizeObserver.instances.length, 0);
  globalThis.document.querySelector = () => container;
  m.init();
  flushRaf();
  assert.equal(container.style.gridAutoRows, '1px');
});

test('repeated lifecycle restores values and priorities and preserves unrelated styles', (t) => {
  const { container, item, masonry, flushRaf } = setup(t);
  container.style.setProperty('grid-auto-rows', '5px', 'important');
  container.style.setProperty('contain', 'paint');
  container.style.setProperty('align-items', 'center', 'important');
  item.style.setProperty('grid-row-end', 'span 27', 'important');
  const beforeContainer = snapshot(container),
    beforeItem = snapshot(item);
  for (let i = 0; i < 3; i++) {
    masonry.init();
    flushRaf();
    container.style.color = 'blue';
    item.style.color = 'red';
    masonry.destroy();
    masonry.destroy();
    assert.deepEqual(snapshot(container), beforeContainer);
    assert.deepEqual(snapshot(item), beforeItem);
    assert.equal(container.style.color, 'blue');
    assert.equal(item.style.color, 'red');
  }
});

test('removal restores CSS and releases observation and retained cards', (t) => {
  const { container, item, masonry, flushRaf } = setup(t);
  item.style.setProperty('grid-row-end', 'span 7', 'important');
  masonry.init();
  flushRaf();
  const observer = masonry.resizeObserver;
  container.children = [];
  masonry.mutationObserver.callback();
  flushRaf();
  assert.equal(item.style.gridRowEnd, 'span 7');
  assert.equal(item.style.getPropertyPriority('grid-row-end'), 'important');
  assert.equal(masonry.gridItems.size, 0);
  assert.deepEqual(observer.unobserved, [item]);
  observer.callback([{ target: item }]);
  assert.equal(masonry.resizeScheduled, false);
  item.style.gridRowEnd = 'span 19';
  container.children = [item];
  masonry.refresh();
  flushRaf();
  masonry.destroy();
  assert.equal(item.style.gridRowEnd, 'span 19');
});

test('scheduled layout releases removed cards before mutation delivery', (t) => {
  const { container, item, masonry, flushRaf } = setup(t);
  item.style.gridRowEnd = 'span 8';
  masonry.init();
  container.children = [];
  flushRaf();
  assert.equal(item.style.gridRowEnd, 'span 8');
  assert.equal(masonry.gridItems.size, 0);
});

for (const order of ['old-first', 'new-first']) {
  test(`card transfer preserves original styles in ${order} observer order`, (t) => {
    const { container, item, masonry, flushRaf } = setup(t);
    item.style.setProperty('grid-row-end', 'span 31', 'important');
    const target = new MockContainer();
    const next = new MasonrySimple({ container: target });
    t.after(() => next.destroy());
    masonry.init();
    next.init();
    flushRaf();
    container.children = [];
    target.children = [item];
    if (order === 'old-first') {
      masonry.mutationObserver.callback();
      next.mutationObserver.callback();
    } else {
      next.mutationObserver.callback();
      masonry.mutationObserver.callback();
    }
    flushRaf();
    const span = item.style.gridRowEnd;
    assert.notEqual(span, 'span 31');
    assert.equal(masonry.gridItems.size, 0);
    assert.deepEqual(masonry.resizeObserver.unobserved, [item]);
    assert.equal(next.resizeObserver.observed.at(-1).node, item);
    masonry.resizeObserver.callback([{ target: item }]);
    assert.equal(masonry.resizeScheduled, false);
    masonry.destroy();
    assert.equal(item.style.gridRowEnd, span);
    next.destroy();
    assert.equal(item.style.gridRowEnd, 'span 31');
    assert.equal(item.style.getPropertyPriority('grid-row-end'), 'important');
  });
}

test('a second container owner throws without touching the first owner', (t) => {
  const { container, item, masonry, flushRaf } = setup(t);
  masonry.init();
  flushRaf();
  const before = snapshot(container),
    span = item.style.gridRowEnd;
  const next = new MasonrySimple({ container });
  t.after(() => next.destroy());
  assert.throws(() => next.init(), /already managed/);
  next.destroy();
  assert.deepEqual(snapshot(container), before);
  assert.equal(item.style.gridRowEnd, span);
  assert.equal(MockResizeObserver.instances.length, 1);
  assert.equal(MockResizeObserver.instances[0].disconnectCalls, 0);
  masonry.destroy();
  next.init();
  flushRaf();
  assert.equal(item.style.gridRowEnd, span);
});

test('stale observer and frame callbacks cannot touch a new lifecycle', (t) => {
  const { item, masonry, flushRaf } = setup(t);
  let oldFrame;
  const request = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = (callback) => {
    oldFrame = callback;
    return request(callback);
  };
  masonry.init();
  const oldResize = masonry.resizeObserver.callback,
    oldMutation = masonry.mutationObserver.callback;
  const frame = oldFrame;
  masonry.destroy();
  masonry.init();
  const id = masonry.rafId,
    state = masonry.gridItems.get(item);
  frame();
  oldResize();
  oldMutation();
  assert.equal(masonry.rafId, id);
  assert.equal(masonry.gridItems.get(item), state);
  flushRaf();
  assert.equal(item.style.gridRowEnd, 'span 18');
});

test('observer setup failure restores CSS resources and ownership for retry', (t) => {
  const { container, item, masonry, flushRaf } = setup(t);
  container.style.setProperty('contain', 'paint', 'important');
  item.style.setProperty('grid-row-end', 'span 4', 'important');
  const before = snapshot(container),
    beforeItem = snapshot(item);
  const Observer = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class extends MockResizeObserver {
    observe() {
      throw new Error('observer setup failed');
    }
  };
  assert.throws(() => masonry.init(), /observer setup failed/);
  assert.deepEqual(snapshot(container), before);
  assert.deepEqual(snapshot(item), beforeItem);
  assert.equal(masonry.gridItems.size, 0);
  assert.equal(masonry.container, null);
  assert.equal(masonry.lifecycle, null);
  assert.equal(MockResizeObserver.instances[0].disconnectCalls, 1);
  globalThis.ResizeObserver = Observer;
  const next = new MasonrySimple({ container });
  next.init();
  next.destroy();
  masonry.init();
  flushRaf();
  assert.equal(masonry.isInitialized, true);
});

test('fallbacks work without observers RAF or cancellation', (t) => {
  const { item, masonry } = setup(t);
  globalThis.ResizeObserver = undefined;
  globalThis.MutationObserver = undefined;
  globalThis.requestAnimationFrame = undefined;
  globalThis.cancelAnimationFrame = undefined;
  masonry.init();
  assert.equal(item.style.gridRowEnd, 'span 18');
  item.clientHeight = 80;
  masonry.refresh();
  assert.equal(item.style.gridRowEnd, 'span 9');
  masonry.destroy();
  assert.equal(item.style.gridRowEnd, '');
});

test('one border-box observer tracks the container and cards and coalesces card resizes', (t) => {
  const { container, item, masonry, flushRaf } = setup(t);
  masonry.init();
  flushRaf();
  const observer = masonry.resizeObserver;
  assert.deepEqual(
    observer.observed,
    [container, item].map((node) => ({ node, options: { box: 'border-box' } })),
  );
  assert.equal(MockResizeObserver.instances.length, 1);
  item.clientHeight = 400;
  observer.callback([{ target: item }]);
  const id = masonry.rafId;
  observer.callback([{ target: container }, { target: item }]);
  assert.equal(masonry.rafId, id);
  flushRaf();
  assert.equal(item.style.gridRowEnd, 'span 38');
  item.clientHeight = 20;
  observer.callback([{ target: item }]);
  flushRaf();
  assert.equal(item.style.gridRowEnd, 'span 3');
});

test('queued entries for removed or unknown cards do not schedule layout', (t) => {
  const { container, item, masonry, flushRaf } = setup(t);
  masonry.init();
  flushRaf();
  container.children = [];
  masonry.resizeObserver.callback([{ target: item }]);
  assert.equal(masonry.resizeScheduled, false);
  masonry.refresh();
  flushRaf();
  assert.deepEqual(masonry.resizeObserver.unobserved, [item]);
  masonry.resizeObserver.callback([{ target: item }, { target: new MockItem(80) }]);
  assert.equal(masonry.resizeScheduled, false);
});

test('refresh without MutationObserver reconciles card observations', (t) => {
  const { container, item, masonry, flushRaf } = setup(t);
  globalThis.MutationObserver = undefined;
  masonry.init();
  flushRaf();
  const added = new MockItem(90);
  container.children = [added];
  masonry.refresh();
  flushRaf();
  assert.deepEqual(masonry.resizeObserver.unobserved, [item]);
  assert.equal(masonry.resizeObserver.observed.at(-1).node, added);
  added.clientHeight = 500;
  masonry.resizeObserver.callback([{ target: added }]);
  flushRaf();
  assert.equal(added.style.gridRowEnd, 'span 47');
});

test('a failure while observing a card rolls back all ownership and observations', (t) => {
  const { container, item, masonry } = setup(t);
  item.style.setProperty('grid-row-end', 'span 4', 'important');
  const before = snapshot(item);
  globalThis.ResizeObserver = class extends MockResizeObserver {
    observe(node, options) {
      super.observe(node, options);
      if (node === item) throw new Error('card observation failed');
    }
  };
  assert.throws(() => masonry.init(), /card observation failed/);
  assert.deepEqual(snapshot(item), before);
  assert.equal(masonry.gridItems.size, 0);
  assert.deepEqual(MockResizeObserver.instances[0].unobserved, [item]);
  assert.equal(MockResizeObserver.instances[0].disconnectCalls, 1);
  const next = new MasonrySimple({ container });
  globalThis.ResizeObserver = MockResizeObserver;
  next.init();
  next.destroy();
});

test('image fallback delegates repeated load/error for direct and newly nested images', (t) => {
  const { container, item, masonry, flushRaf } = setup(t);
  globalThis.ResizeObserver = undefined;
  masonry.init();
  masonry.init();
  flushRaf();
  assert.deepEqual(
    container.listeners.map(({ type, options }) => [type, options.capture]),
    [
      ['load', true],
      ['error', true],
    ],
  );
  assert.equal(item.listeners.length, 0);
  const image = new MockHTMLElement();
  image.localName = 'img';
  item.children = [image];
  for (const [type, size] of [
    ['load', 300],
    ['load', 80],
    ['error', 20],
  ]) {
    item.clientHeight = size;
    container.emit(type, image);
    const id = masonry.rafId;
    container.emit(type, image);
    assert.equal(masonry.rafId, id);
    flushRaf();
    assert.equal(item.style.gridRowEnd, `span ${Math.ceil((size + 10) / 11)}`);
  }
  container.emit('load', item);
  assert.equal(masonry.resizeScheduled, false);
  item.localName = 'img';
  item.clientHeight = 200;
  container.emit('load', item);
  flushRaf();
  assert.equal(item.style.gridRowEnd, 'span 20');
  const stale = container.listeners[0].callback;
  item.children = [];
  stale({ target: image });
  assert.equal(masonry.resizeScheduled, false);
  masonry.destroy();
  assert.equal(container.listeners.length, 0);
  masonry.init();
  const id = masonry.rafId;
  stale({ target: item });
  assert.equal(masonry.rafId, id);
  flushRaf();
  stale({ target: item });
  assert.equal(masonry.resizeScheduled, false);
  assert.equal(container.listeners.length, 2);
});

test('partial fallback listener setup rolls back and releases the container', (t) => {
  const { container, masonry } = setup(t);
  globalThis.ResizeObserver = undefined;
  const add = container.addEventListener;
  container.addEventListener = function (type, callback, options) {
    if (type === 'error') throw new Error('listener setup failed');
    add.call(this, type, callback, options);
  };
  assert.throws(() => masonry.init(), /listener setup failed/);
  assert.equal(container.listeners.length, 0);
  assert.equal(container.style.gridAutoRows, '');
  container.addEventListener = add;
  masonry.init();
  assert.equal(container.listeners.length, 2);
});

test('foreign ownerDocument supplies all DOM APIs and isolates the root context', (t) => {
  const { container, item, masonry, flushRaf } = setup(t);
  const rootStyle = globalThis.getComputedStyle;
  let measurements = 0;
  const view = {
    AbortController,
    ResizeObserver: MockResizeObserver,
    MutationObserver: MockMutationObserver,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame,
    getComputedStyle(node) {
      measurements++;
      return rootStyle(node);
    },
  };
  container.ownerDocument = { defaultView: view };
  item.ownerDocument = container.ownerDocument;
  globalThis.getComputedStyle = () => {
    throw new Error('wrong DOM realm');
  };
  masonry.init();
  flushRaf();
  assert.equal(measurements, 1);
  assert.equal(item.style.gridRowEnd, 'span 18');
});

test('a broken dist import must fail instead of silently omitting lifecycle tests', () => {
  const source = readFileSync(new URL(import.meta.url), 'utf8').replace(
    "from '../dist/index.js'",
    "from 'data:text/javascript,throw%20new%20Error(%22intentional-import-failure%22)'",
  );
  const child = spawnSync(process.execPath, ['--input-type=module', '--eval', source], {
    encoding: 'utf8',
  });
  assert.equal(child.error, undefined);
  assert.notEqual(child.status, 0);
  assert.match(child.stderr, /intentional-import-failure/);
});

class MockStyle {
  values = new Map();
  priorities = new Map();
  setProperty(name, value, priority = '') {
    this.values.set(name, value);
    this.priorities.set(name, value ? priority : '');
  }
  getPropertyValue(name) {
    return this.values.get(name) || '';
  }
  getPropertyPriority(name) {
    return this.priorities.get(name) || '';
  }
}

for (const [key, name] of Object.entries({
  gridRowEnd: 'grid-row-end',
  gridAutoRows: 'grid-auto-rows',
  contain: 'contain',
  alignItems: 'align-items',
  color: 'color',
})) {
  Object.defineProperty(MockStyle.prototype, key, {
    get() {
      return this.getPropertyValue(name);
    },
    set(value) {
      this.setProperty(name, value);
    },
  });
}

class MockHTMLElement {
  constructor() {
    this.style = new MockStyle();
    this.nodeType = 1;
    this.namespaceURI = 'http://www.w3.org/1999/xhtml';
    this.ownerDocument = globalThis.document;
    this.parentElement = null;
    this.children = [];
    this.clientHeight = 0;
    this.localName = 'article';
    this.listeners = [];
  }

  set children(items) {
    for (const item of this._children || []) {
      if (!items.includes(item)) item.parentElement = null;
    }
    this._children = items;
    for (const item of items) item.parentElement = this;
  }

  get children() {
    return this._children;
  }

  contains(node) {
    return node === this || this.children.some((child) => child.contains(node));
  }

  addEventListener(type, callback, options) {
    const listener = { type, callback, options };
    this.listeners.push(listener);
    options.signal.addEventListener(
      'abort',
      () => {
        this.listeners = this.listeners.filter((entry) => entry !== listener);
      },
      { once: true },
    );
  }

  emit(type, target) {
    for (const listener of this.listeners) {
      if (listener.type === type) listener.callback({ target });
    }
  }

  querySelectorAll() {
    return [];
  }

  getBoundingClientRect() {
    return { height: this.clientHeight };
  }
}

class MockContainer extends MockHTMLElement {}

class MockItem extends MockHTMLElement {
  constructor(height) {
    super();
    this.clientHeight = height;
  }
}

class MockResizeObserver {
  constructor(callback) {
    this.callback = callback;
    this.observed = [];
    this.unobserved = [];
    this.disconnectCalls = 0;
    MockResizeObserver.instances.push(this);
  }

  observe(node, options) {
    this.observed.push({ node, options });
  }

  unobserve(node) {
    this.unobserved.push(node);
  }

  disconnect() {
    this.disconnectCalls += 1;
  }
}

MockResizeObserver.instances = [];

class MockMutationObserver {
  constructor(callback) {
    this.callback = callback;
    this.observed = [];
    this.disconnectCalls = 0;
    MockMutationObserver.instances.push(this);
  }

  observe(node, options) {
    this.observed.push({ node, options });
  }

  disconnect() {
    this.disconnectCalls += 1;
  }
}

MockMutationObserver.instances = [];

function installDomMocks() {
  const state = {
    rafCallbacks: new Map(),
    rafCounter: 0,
    oldHTMLElement: globalThis.HTMLElement,
    oldResizeObserver: globalThis.ResizeObserver,
    oldMutationObserver: globalThis.MutationObserver,
    oldGetComputedStyle: globalThis.getComputedStyle,
    oldRequestAnimationFrame: globalThis.requestAnimationFrame,
    oldCancelAnimationFrame: globalThis.cancelAnimationFrame,
    oldDocument: globalThis.document,
  };

  globalThis.HTMLElement = MockHTMLElement;
  globalThis.ResizeObserver = MockResizeObserver;
  globalThis.MutationObserver = MockMutationObserver;
  globalThis.getComputedStyle = () => ({
    rowGap: '10px',
    gridAutoRows: '1px',
  });
  globalThis.requestAnimationFrame = (callback) => {
    state.rafCounter += 1;
    const rafId = state.rafCounter;
    state.rafCallbacks.set(rafId, callback);
    return rafId;
  };
  globalThis.cancelAnimationFrame = (rafId) => {
    state.rafCallbacks.delete(rafId);
  };
  globalThis.document = { defaultView: globalThis, querySelector: () => null };

  const flushRaf = () => {
    const callbacks = Array.from(state.rafCallbacks.values());
    state.rafCallbacks.clear();
    callbacks.forEach((callback) => {
      callback(0);
    });
  };

  const restore = () => {
    globalThis.HTMLElement = state.oldHTMLElement;
    globalThis.ResizeObserver = state.oldResizeObserver;
    globalThis.MutationObserver = state.oldMutationObserver;
    globalThis.getComputedStyle = state.oldGetComputedStyle;
    globalThis.requestAnimationFrame = state.oldRequestAnimationFrame;
    globalThis.cancelAnimationFrame = state.oldCancelAnimationFrame;
    globalThis.document = state.oldDocument;
    MockResizeObserver.instances = [];
    MockMutationObserver.instances = [];
  };

  return { flushRaf, restore };
}

test('init is idempotent and does not duplicate observers', () => {
  const { restore } = installDomMocks();
  const container = new MockContainer();
  const item = new MockItem(200);
  container.children = [item];

  const masonry = new MasonrySimple({ container });
  masonry.init();
  masonry.init();

  assert.equal(MockResizeObserver.instances.length, 1);
  assert.equal(MockMutationObserver.instances.length, 1);

  restore();
});

test('destroy cancels scheduled frame and restores styles', () => {
  const { flushRaf, restore } = installDomMocks();
  const container = new MockContainer();
  container.style.gridAutoRows = '5px';
  container.style.contain = 'paint';
  container.style.alignItems = 'center';

  const item = new MockItem(180);
  container.children = [item];

  const masonry = new MasonrySimple({ container });
  masonry.init();
  masonry.refresh();
  masonry.destroy();
  flushRaf();

  assert.equal(container.style.gridAutoRows, '5px');
  assert.equal(container.style.contain, 'paint');
  assert.equal(container.style.alignItems, 'center');
  assert.equal(item.style.gridRowEnd, '');

  restore();
});

test('refresh after destroy is safe no-op', () => {
  const { restore } = installDomMocks();
  const container = new MockContainer();
  const item = new MockItem(120);
  container.children = [item];

  const masonry = new MasonrySimple({ container });
  masonry.init();
  masonry.destroy();

  assert.doesNotThrow(() => masonry.refresh());

  restore();
});
