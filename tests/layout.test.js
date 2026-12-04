import assert from 'node:assert/strict';
import test from 'node:test';
import MasonrySimple from '../dist/index.js';

function span(height, rowHeight, rowGap) {
  const masonry = new MasonrySimple();
  const container = {};
  const item = { parentElement: container, style: {}, getBoundingClientRect: () => ({ height }) };
  masonry.container = container;
  masonry.gridItems.set(item, {});
  masonry.rowHeight = rowHeight;
  masonry.rowGap = rowGap;
  masonry.resizeAllItems();
  assert.match(item.style.gridRowEnd, /^span [1-9]\d*$/);
  return Number(item.style.gridRowEnd.slice(5));
}

test('span uses exact track boundaries and the smallest sufficient positive integer', () => {
  for (const rowHeight of [1, 0.125, 2.5]) {
    for (const rowGap of [0, 0.125, 2.75, 10]) {
      for (const count of [1, 2, 19, 1000]) {
        const height = count * rowHeight + (count - 1) * rowGap;
        assert.equal(span(height, rowHeight, rowGap), count);
        assert.equal(span(height + 1 / 64, rowHeight, rowGap), count + 1);
        assert.equal(span(height - 1 / 64, rowHeight, rowGap), count);
      }
    }
  }
});

test('positive fractional heights fit with less than one row pitch of spare area', () => {
  for (const rowHeight of [1, 0.125, 2.5]) {
    for (const rowGap of [0, 0.125, 2.75, 10]) {
      for (const height of [1 / 64, 0.25, 1, 17.375, 123.5, 5000.125]) {
        const count = span(height, rowHeight, rowGap);
        const spare = count * rowHeight + (count - 1) * rowGap - height;
        assert.ok(spare >= 0);
        assert.ok(spare < rowHeight + rowGap);
      }
    }
  }
});

test('zero height still reserves the minimum one row', () => {
  assert.equal(span(0, 1, 0), 1);
  assert.equal(span(0, 1, 2.5), 1);
});

test('invalid or overflowing measurements never produce a non-finite span', () => {
  for (const height of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assert.equal(span(height, 1, 0), 1);
  }
  for (const gap of [Number.NaN, Number.POSITIVE_INFINITY, -1]) {
    assert.equal(span(100, 1, gap), 1);
  }
  assert.equal(span(Number.MAX_VALUE, 1, Number.MAX_VALUE / 2), 1);
});

test('computed metrics accept finite px only and treat normal as zero', () => {
  const masonry = new MasonrySimple();
  for (const [css, value] of [
    ['0px', 0],
    ['0.1px', 0.1],
    ['2.75px', 2.75],
    ['1e2px', 100],
  ]) {
    assert.equal(masonry.parseCssPixelValue(css), value);
  }
  for (const css of ['normal', '10%', '2em', 'calc(10% + 2px)', 'auto', 'NaNpx', 'Infinitypx']) {
    assert.equal(masonry.parseCssPixelValue(css), 0);
  }
});

test('geometry reads precede span writes for every current card', () => {
  const masonry = new MasonrySimple();
  const container = {};
  masonry.container = container;
  masonry.rowHeight = 1;
  masonry.rowGap = 10;
  const events = [];
  const items = [100, 200, 300].map((height, index) => {
    let value;
    return {
      parentElement: container,
      getBoundingClientRect() {
        assert.equal(
          events.some((event) => event[0] === 'write'),
          false,
          'a span write invalidated geometry before all cards were measured',
        );
        events.push(['read', index]);
        return { height };
      },
      style: {
        get gridRowEnd() {
          return value;
        },
        set gridRowEnd(span) {
          events.push(['write', index]);
          value = span;
        },
      },
    };
  });
  for (const item of items) masonry.gridItems.set(item, {});
  masonry.resizeAllItems();
  assert.deepEqual(events, [
    ['read', 0],
    ['read', 1],
    ['read', 2],
    ['write', 0],
    ['write', 1],
    ['write', 2],
  ]);
  assert.deepEqual(
    items.map((item) => item.style.gridRowEnd),
    ['span 10', 'span 20', 'span 29'],
  );
});
