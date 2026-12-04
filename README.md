# masonry-simple

Arrange items of different heights in a CSS Grid masonry layout.

[![npm](https://img.shields.io/npm/v/masonry-simple.svg?colorB=brightgreen)](https://www.npmjs.com/package/masonry-simple)
[![NPM Downloads](https://img.shields.io/npm/dm/masonry-simple.svg?style=flat)](https://www.npmjs.com/package/masonry-simple)

[Demo](https://codepen.io/ux-ui/pen/poxGEqX)

## Installation

```bash
npm install masonry-simple
```

## Quick start

Add a grid with items of different heights:

```html
<div class="masonry">
  <article>Short note.</article>
  <article>A longer note with enough text to wrap onto several lines in a narrow column.</article>
  <article>Another short note.</article>
</div>
```

```css
.masonry {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
  gap: 12px;
}

.masonry > article {
  padding: 24px;
  background: #edf2f7;
}
```

Run this in your browser entry point after the grid markup is available:

```ts
import MasonrySimple from 'masonry-simple';

const masonry = new MasonrySimple({ container: '.masonry' });

masonry.init();
```

The library measures each item's rendered height and sets its grid row span. With the supported observers available, it automatically updates the layout when the container or its cards resize, or when direct children are added or removed.

## API

`new MasonrySimple(options?)` creates a layout controller. Call `init()` to activate it.

### Options

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `container` | `HTMLElement \| string` | `'.masonry'` | Grid container element or selector. |

TypeScript can infer the options type from the constructor:

```ts
import MasonrySimple from 'masonry-simple';

type MasonrySimpleOptions = NonNullable<ConstructorParameters<typeof MasonrySimple>[0]>;
```

The declarations reference `HTMLElement`, so TypeScript projects need DOM types even when running imports during SSR.

### Methods

- `init()` finds the container, collects its children, attaches observers and listeners, and schedules a layout. Repeated calls do not duplicate observers or listeners. A container can have one active controller; another controller's `init()` throws without changing the active controller. Failed initialization releases resources and restores styles before rethrowing the error.
- `refresh()` reconciles the current grid items and schedules a layout update. Calls before `init()` or after `destroy()` do nothing.
- `destroy()` cancels scheduled animation frame work, disconnects observers, and removes listeners. It restores each item's original inline `gridRowEnd` and the container's original inline `gridAutoRows`, `contain`, and `alignItems`, including their CSS priorities. Repeated calls do nothing.

Call `destroy()` when you remove the grid. You can call `init()` again to reuse the controller.

CommonJS consumers can use `const MasonrySimple = require('masonry-simple');` to receive the constructor directly. TypeScript CommonJS consumers can use `import MasonrySimple = require('masonry-simple');`, or a default import with `esModuleInterop` enabled.

## Vue 3

Create the controller after the grid mounts and destroy it before unmounting:

```vue
<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, shallowRef } from 'vue';
import MasonrySimple from 'masonry-simple';

const masonryRef = ref<HTMLElement | null>(null);
const masonry = shallowRef<MasonrySimple | null>(null);

onMounted(() => {
  if (!masonryRef.value) return;
  masonry.value = new MasonrySimple({ container: masonryRef.value });
  masonry.value.init();
});

onBeforeUnmount(() => {
  masonry.value?.destroy();
  masonry.value = null;
});
</script>

<template>
  <div ref="masonryRef" class="masonry">
    <article>Short note.</article>
    <article>A longer note that wraps onto several lines in a narrow column.</article>
    <article>Another short note.</article>
  </div>
</template>

<style scoped>
.masonry {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
  gap: 12px;
}

.masonry > article {
  padding: 24px;
  background: #edf2f7;
}
</style>
```

## Styling

The container must use CSS Grid. Cards must be direct HTML children of the grid container and participate in normal Grid layout. The package does not ship CSS.

Define columns and gaps in your stylesheet, but leave row sizing to the controller. Avoid explicit row tracks and CSS rules that override the managed layout properties.

Use a vertical grid with horizontal writing mode and row auto-placement. Card heights must come from their content or explicit sizes, independently of their assigned row span. Fractional sizes, padding, borders, and both `content-box` and `border-box` are supported.

`row-gap` must resolve to a pixel length. `normal` means zero for Grid; `calc()` works when its computed result is in px. Percentage gaps and `calc()` with unresolved percentages are outside this contract. Fractional track lengths use a temporary hidden child for measurement; it is removed before card spans are written.

While active, the library sets these inline container styles:

- `grid-auto-rows: 1px`
- `contain: layout`
- `align-items: start`

It restores their previous inline values and priorities on `destroy()`. Items that leave the grid also regain their original inline `grid-row-end`; moving an item to another active controller transfers its ownership. Do not edit these managed inline properties while the controller is active. Item heights come from rendered content, so give images known dimensions when possible to reduce layout changes after loading.

Keep card block margins at zero. Geometry-changing transforms, column auto-flow, vertical writing modes, conflicting manual placement, and heights that depend on the assigned row span are outside the supported contract. With 1px rows, rounding reserves less than `1px + used row-gap` of extra space for a positive-height card; a zero-height card still reserves one row.

Correct layout is supported within the browser's CSS Grid capacity. The limit applies to the grid's total row tracks, including rows accumulated across many ordinary-sized cards, rather than just one card's span. With the library's fixed `grid-auto-rows: 1px`, `row-gap` affects how many tracks each card needs; capacity also depends on card heights, column count, and responsive changes. Exceeding it can clamp placement and cause cards to overlap. There is no portable maximum card height or card count. Use pagination or independent containers for very large galleries. See [CSS Grid's limits on large grids](https://www.w3.org/TR/css-grid-1/#overlarge-grids) and [Mozilla's Grid capacity issue](https://bugzilla.mozilla.org/show_bug.cgi?id=1752237).

## Layout updates and limitations

- A missing container makes the controller's methods do nothing.
- Importing, constructing, and calling controller methods without a DOM is safe; the methods do nothing until initialized in a browser. Explicit container elements from same-origin iframes are supported, using their document's browser APIs.
- One `ResizeObserver` watches the container and each current card's border box. Changes from text, images, fonts, padding, borders, or nested grids schedule a layout, including when the container keeps the same size. Several notifications share the pending animation frame; updates settle asynchronously and can cause intermediate layout shifts.
- Without `ResizeObserver`, image `load` and `error` events still schedule layout, including repeated source changes, direct image cards, and images inserted inside existing cards. Call `refresh()` after other content or size changes, including removing an image without another load event.
- Without `MutationObserver`, call `refresh()` after adding, removing, or moving cards. It also updates which cards are observed for size changes.
- A hidden or zero-size container may temporarily receive fallback row spans. Refresh after it becomes visible if no observed change triggers a layout.
- The mutation observer watches direct child additions and removals. Content inside a card is covered by changes to that card's rendered size.
- Changes to width, CSS columns, or supported gaps are measured on the next layout. Call `refresh()` after CSS changes if no observed resize triggers one.
- Nested grids can have independent controllers. With `ResizeObserver`, changes to the inner grid's height also update its span as an outer card. Without it, initialize and refresh from the inner grid outward.

Batch DOM changes before calling `refresh()`, and avoid changing item styles on every animation frame.

## Troubleshooting

- **Cards stay in one column:** define `grid-template-columns` in your CSS. The controller does not choose the columns.
- **Only one of several grids updates:** a selector uses the first matching element. Create a separate controller with an explicit container element for each grid.
- **Cards still overlap after `refresh()`:** check the height, margin, placement, and transform requirements in Styling, and the browser's total Grid capacity. Refreshing cannot bypass that capacity.

## Compatibility

The package declares Node.js `>=20.19.0`. ESM/CJS imports and SSR methods have been verified on Node.js 20.19.0, 22.23.5, 24.18.0, and 24.22.3.

Browser layout checks have passed in Chromium 151.0.7922.34, Firefox 153.0, and WebKit 26.5 within the Grid capacity contract above. These are tested versions, not minimum supported browser versions. The observer fallbacks described above still require CSS Grid, `AbortController`, and `requestAnimationFrame`.

## Content order and keyboard navigation

The library preserves DOM order and does not enable `grid-auto-flow: dense`. Keep content in a meaningful reading and keyboard order. User CSS such as `order`, dense placement, or explicit positions can make visual order differ from DOM and focus order; check keyboard navigation in your final layout.

## License

MIT
