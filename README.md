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

Run the following code in your browser entry point once the grid markup is in the DOM:

```ts
import MasonrySimple from 'masonry-simple';

const masonry = new MasonrySimple({ container: '.masonry' });

masonry.init();
```

The library measures each item's rendered height and sets its grid row span. When the relevant observers are available, the library automatically updates the layout when the container or its cards resize, or when direct children are added or removed.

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

The type declarations use `HTMLElement`, so TypeScript projects need DOM types even if they import the package during SSR.

### Methods

- `init()` finds the container, collects its children, attaches observers and listeners, and schedules a layout. Repeated calls do not duplicate observers or listeners. Only one controller can be active per container. Calling `init()` on another controller throws without affecting the active one. Failed initialization releases resources and restores styles before rethrowing the error.
- `refresh()` updates the controller's list of grid items and schedules a layout update. Calls before `init()` or after `destroy()` do nothing.
- `destroy()` cancels any pending animation frame for layout, disconnects observers, and removes listeners. It restores each item's original inline `gridRowEnd` and the container's original inline `gridAutoRows`, `contain`, and `alignItems`, including their CSS priorities. Repeated calls do nothing.

Call `destroy()` when you remove the grid. You can call `init()` again to reuse the controller.

In CommonJS, use `const MasonrySimple = require('masonry-simple');` to get the constructor directly. In TypeScript with CommonJS, use `import MasonrySimple = require('masonry-simple');`, or a default import with `esModuleInterop` enabled.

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

Use a vertical grid with horizontal writing mode and row auto-placement. Card heights must be determined by their content or explicit sizes, not by their assigned row span. Fractional sizes, padding, borders, and both `content-box` and `border-box` are supported.

`row-gap` must resolve to a pixel length. For Grid, `normal` means zero. `calc()` works when its computed value is in px. Percentage gaps and `calc()` with unresolved percentages are outside this contract. The library measures fractional track lengths using a temporary hidden child, then removes it before setting the card spans.

While active, the library sets these inline container styles:

- `grid-auto-rows: 1px`
- `contain: layout`
- `align-items: start`

It restores their previous inline values and priorities on `destroy()`. Items that leave the grid also regain their original inline `grid-row-end`. If you move an item to another active controller, that controller takes ownership of it. Do not edit these managed inline properties while the controller is active. Item heights come from rendered content, so give images known dimensions when possible to reduce layout changes after loading.

Keep card block margins at zero. The library does not support transforms that change geometry, column auto-flow, vertical writing modes, conflicting manual placement, or card heights that depend on the assigned row span. With 1px rows, rounding adds less than `1px + used row-gap` of extra space for a card with a positive height. A zero-height card still takes up one row.

The layout works within the browser's CSS Grid capacity. The limit applies to the total number of row tracks in the grid, not just the span of an individual card. A large number of ordinary-sized cards can also reach this limit. With the library's fixed `grid-auto-rows: 1px`, `row-gap` affects how many tracks each card needs. Card heights, the number of columns, and responsive layout changes also affect how close the grid comes to the limit. If the grid exceeds it, the browser may clamp placement and cards may overlap. There is no portable maximum card height or card count. Use pagination or independent containers for very large galleries. See [CSS Grid's limits on large grids](https://www.w3.org/TR/css-grid-1/#overlarge-grids) and [Mozilla's Grid capacity issue](https://bugzilla.mozilla.org/show_bug.cgi?id=1752237).

## Layout updates and limitations

- If the container is missing, the controller's methods do nothing.
- It is safe to import the package, create a controller, and call its methods without a DOM. The methods do nothing until the controller is initialized in a browser. You can also pass a container element from a same-origin iframe; the controller uses the browser APIs of that element's document.
- One `ResizeObserver` watches the border boxes of the container and all its current cards. Size changes caused by text, images, fonts, padding, borders, or nested grids schedule a layout even if the container stays the same size. When `requestAnimationFrame` is available, multiple notifications share a pending animation frame. Layout updates are asynchronous in this case, so the layout may shift in the meantime.
- Without `ResizeObserver`, image `load` and `error` events still schedule layout, including repeated source changes, direct image cards, and images inserted inside existing cards. Call `refresh()` after other content or size changes, including removing an image without another load event.
- Without `MutationObserver`, call `refresh()` after adding, removing, or moving cards. This also updates the set of cards watched for size changes.
- A hidden or zero-size container may temporarily receive fallback row spans. Refresh after it becomes visible if no observed change triggers a layout.
- The mutation observer watches for direct children being added or removed. Changes to content inside a card are detected when they change its rendered size.
- Changes to width, CSS columns, or supported gaps are measured on the next layout. Call `refresh()` after CSS changes if no observed resize triggers one.
- Nested grids can have independent controllers. With `ResizeObserver`, changes in the height of the inner grid also update its row span in the outer grid. Without it, initialize and refresh from the inner grid outward.

Batch DOM changes before calling `refresh()`, and avoid changing item styles on every animation frame.

## Troubleshooting

- **Cards stay in one column:** define `grid-template-columns` in your CSS. The controller does not choose the columns.
- **Only one of several grids updates:** a selector uses the first matching element. Create a separate controller with an explicit container element for each grid.
- **Cards still overlap after `refresh()`:** check the height, margin, placement, and transform requirements in Styling, and the browser's total Grid capacity. Refreshing cannot bypass the browser's Grid capacity limit.

## Compatibility

The package declares Node.js `>=20.19.0`. ESM/CJS imports and SSR methods have been verified on Node.js 20.19.0, 22.23.5, 24.18.0, and 24.22.3.

Browser layout checks have passed in Chromium 151.0.7922.34, Firefox 153.0, and WebKit 26.5 within the Grid capacity contract above. These are tested versions, not minimum supported browser versions. The observer fallbacks described above still require CSS Grid and `AbortController`. If `requestAnimationFrame` is unavailable, the controller performs layout updates synchronously.

## Content order and keyboard navigation

The library preserves DOM order and does not enable `grid-auto-flow: dense`. Keep content in a meaningful reading and keyboard order. Your CSS can make the visual order differ from DOM and focus order through `order`, dense placement, or explicit positioning. Check keyboard navigation in your final layout.

## License

[MIT](./LICENSE)
