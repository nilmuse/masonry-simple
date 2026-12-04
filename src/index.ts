interface MasonrySimpleOptions {
  container?: HTMLElement | string;
}

interface ItemState {
  value: string;
  priority: string;
}

const containerOwners = new WeakMap<HTMLElement, MasonrySimple>();
const itemOwners = new WeakMap<HTMLElement, MasonrySimple>();

function isHTMLElement(element: Element | null | undefined): element is HTMLElement {
  // Namespace checks also accept adopted HTML nodes whose prototype belongs to another realm.
  return element?.nodeType === 1 && element.namespaceURI === 'http://www.w3.org/1999/xhtml';
}

export default class MasonrySimple {
  private readonly containerOption: HTMLElement | string | undefined;
  private container: HTMLElement | null = null;
  private view: (Window & typeof globalThis) | null = null;
  private gridItems = new Map<HTMLElement, ItemState>();
  private rowHeight = 1;
  private rowGap = 0;
  private resizeScheduled = false;
  private rafId: number | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private mutationObserver: MutationObserver | null = null;
  private lifecycle: AbortController | null = null;
  private isInitialized = false;
  private originalContainerStyles: [string, string, string][] = [];

  constructor(options: MasonrySimpleOptions = {}) {
    this.containerOption = options.container;
  }

  public init(): void {
    if (this.isInitialized) return;

    const container = this.resolveContainer();
    const view = container?.ownerDocument.defaultView;

    if (!container || !view) return;
    if (containerOwners.has(container)) {
      throw new Error('MasonrySimple: container is already managed by another instance');
    }

    this.container = container;
    this.view = view;
    this.isInitialized = true;
    containerOwners.set(container, this);

    try {
      this.lifecycle = new view.AbortController();
      this.storeContainerStyles();
      this.initializeContainerStyles();
      this.setupResizeObserver();
      this.initializeGridItems();
      this.setupMutationObserver();
      this.scheduleLayout();
    } catch (error) {
      this.destroy();
      throw error;
    }
  }

  public refresh(): void {
    if (!this.isInitialized || !this.container) return;

    this.initializeGridItems();
    this.scheduleLayout();
  }

  public destroy(): void {
    if (!this.isInitialized && !this.container) return;

    this.isInitialized = false;
    this.lifecycle?.abort();
    this.cancelScheduledLayout();
    this.resizeObserver?.disconnect();
    this.mutationObserver?.disconnect();
    for (const item of this.gridItems.keys()) this.releaseItem(item);

    if (this.container && containerOwners.get(this.container) === this) {
      for (const [property, value, priority] of this.originalContainerStyles) {
        this.container.style.setProperty(property, value, priority);
      }
      containerOwners.delete(this.container);
    }

    this.rowHeight = 1;
    this.rowGap = 0;
    this.resizeObserver = null;
    this.mutationObserver = null;
    this.lifecycle = null;
    this.resizeScheduled = false;
    this.container = null;
    this.view = null;
    this.originalContainerStyles = [];
  }

  private resolveContainer(): HTMLElement | null {
    if (typeof document === 'undefined') return null;

    const container =
      typeof this.containerOption === 'string'
        ? document.querySelector(this.containerOption)
        : (this.containerOption ?? document.querySelector('.masonry'));

    return isHTMLElement(container) ? container : null;
  }

  private scheduleLayout(): void {
    if (!this.isInitialized || !this.container || this.resizeScheduled) return;

    const signal = this.lifecycle?.signal;
    if (!signal || !this.view) return;

    this.resizeScheduled = true;

    if (typeof this.view.requestAnimationFrame === 'function') {
      this.rafId = this.view.requestAnimationFrame(() => {
        if (signal.aborted) return;
        this.rafId = null;
        this.resizeScheduled = false;
        this.performLayout();
      });

      return;
    }

    this.rafId = null;
    this.resizeScheduled = false;
    this.performLayout();
  }

  private cancelScheduledLayout(): void {
    if (this.rafId !== null && typeof this.view?.cancelAnimationFrame === 'function') {
      this.view.cancelAnimationFrame(this.rafId);
    }

    this.rafId = null;
    this.resizeScheduled = false;
  }

  private performLayout(): void {
    if (!this.isInitialized || !this.container) return;

    this.measureContainerMetrics();
    this.resizeAllItems();
  }

  private resizeAllItems(): void {
    const denominator = this.rowHeight + this.rowGap;
    const updates: [HTMLElement, number][] = [];

    this.gridItems.forEach((_state, item) => {
      if (item.parentElement !== this.container) {
        this.releaseItem(item);
        return;
      }
      if (denominator <= 0 || !Number.isFinite(denominator)) {
        updates.push([item, 1]);

        return;
      }

      const rowSpan = Math.max(
        1,
        Math.ceil((item.getBoundingClientRect().height + this.rowGap) / denominator),
      );
      updates.push([item, Number.isFinite(rowSpan) ? rowSpan : 1]);
    });

    for (const [item, rowSpan] of updates) item.style.gridRowEnd = `span ${rowSpan}`;
  }

  private setupResizeObserver(): void {
    const signal = this.lifecycle?.signal;
    if (!this.container || !signal || !this.view) return;
    if (typeof this.view.ResizeObserver !== 'function') {
      const onImageEvent = (event: Event): void => {
        const image = event.target as Element | null;
        if (!signal.aborted && image?.localName === 'img' && this.container?.contains(image)) {
          this.scheduleLayout();
        }
      };
      this.container.addEventListener('load', onImageEvent, { capture: true, signal });
      this.container.addEventListener('error', onImageEvent, { capture: true, signal });
      return;
    }

    this.resizeObserver = new this.view.ResizeObserver((entries) => {
      if (signal.aborted) return;
      if (
        entries.some(
          ({ target }) =>
            target === this.container ||
            (isHTMLElement(target) &&
              target.parentElement === this.container &&
              this.gridItems.has(target)),
        )
      ) {
        this.scheduleLayout();
      }
    });

    this.resizeObserver.observe(this.container, { box: 'border-box' });
  }

  private setupMutationObserver(): void {
    const signal = this.lifecycle?.signal;
    if (!this.container || !signal || typeof this.view?.MutationObserver !== 'function') return;

    this.mutationObserver = new this.view.MutationObserver(() => {
      if (signal.aborted) return;
      this.initializeGridItems();
      this.scheduleLayout();
    });

    this.mutationObserver.observe(this.container, {
      childList: true,
      subtree: false,
    });
  }

  private initializeContainerStyles(): void {
    if (!this.container) return;

    this.container.style.gridAutoRows = '1px';
    this.container.style.contain = 'layout';
    this.container.style.alignItems = 'start';
  }

  private measureContainerMetrics(): void {
    if (!this.container || !this.view) return;

    const cs = this.view.getComputedStyle(this.container);

    this.rowGap = this.parseCssPixelValue(cs.rowGap);

    const parsedRowHeight = this.parseCssPixelValue(cs.gridAutoRows);

    this.rowHeight = parsedRowHeight > 0 ? parsedRowHeight : 1;

    if (Number.isInteger(this.rowHeight) && Number.isInteger(this.rowGap)) return;

    // Grid uses quantized lengths; computed decimal px can underestimate the required span.
    const probe = this.container.ownerDocument.createElement('div');
    probe.style.cssText =
      'all:initial!important;position:absolute!important;visibility:hidden!important;contain:strict!important;';
    probe.style.setProperty('width', `${this.rowHeight}px`, 'important');
    probe.style.setProperty('height', `${this.rowGap}px`, 'important');
    const pending = this.mutationObserver?.takeRecords();
    this.container.append(probe);
    try {
      const rect = probe.getBoundingClientRect();
      this.rowHeight = rect.width > 0 ? rect.width : this.rowHeight;
      this.rowGap = rect.height;
    } finally {
      probe.remove();
      this.mutationObserver?.takeRecords();
    }
    if (pending?.length) this.initializeGridItems();
  }

  private initializeGridItems(): void {
    if (!this.container) return;

    const items = new Set(Array.from(this.container.children).filter(isHTMLElement));

    for (const item of this.gridItems.keys()) {
      if (!items.has(item)) this.releaseItem(item);
    }

    for (const item of items) {
      let state = this.gridItems.get(item);
      if (!state) {
        // Release the old owner before taking a snapshot, regardless of observer delivery order.
        itemOwners.get(item)?.releaseItem(item);
        state = {
          value: item.style.getPropertyValue('grid-row-end'),
          priority: item.style.getPropertyPriority('grid-row-end'),
        };
        this.gridItems.set(item, state);
        itemOwners.set(item, this);
        this.resizeObserver?.observe(item, { box: 'border-box' });
      }
    }
  }

  private releaseItem(item: HTMLElement): void {
    const state = this.gridItems.get(item);
    if (!state) return;

    this.resizeObserver?.unobserve(item);
    this.gridItems.delete(item);

    if (itemOwners.get(item) === this) {
      item.style.setProperty('grid-row-end', state.value, state.priority);
      itemOwners.delete(item);
    }
  }

  private parseCssPixelValue(value: string): number {
    const parsedValue = value.endsWith('px') ? Number(value.slice(0, -2)) : 0;

    return Number.isFinite(parsedValue) ? parsedValue : 0;
  }

  private storeContainerStyles(): void {
    if (!this.container) return;

    const style = this.container.style;
    this.originalContainerStyles = ['grid-auto-rows', 'contain', 'align-items'].map((property) => [
      property,
      style.getPropertyValue(property),
      style.getPropertyPriority(property),
    ]);
  }
}
