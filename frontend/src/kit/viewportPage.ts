import { RefObject, useEffect, useState } from "react";

function viewportBottom(node: HTMLElement) {
  let el: HTMLElement | null = node.parentElement;
  while (el) {
    const style = getComputedStyle(el);
    if (/(auto|scroll|overlay)/.test(style.overflowY) && el.scrollHeight > el.clientHeight + 1) {
      return el.getBoundingClientRect().bottom;
    }
    el = el.parentElement;
  }
  return document.documentElement.clientHeight || window.innerHeight;
}

/** How many cards fit in the visible viewport for one page. */
export function useViewportPageSize(
  ref: RefObject<HTMLElement | null>,
  {
    min = 8,
    max = 100,
    cardMinWidth = 240,
    cardHeight = 88,
    gap = 9,
    footer = 56,
    itemSelector = ".person-card",
  }: {
    min?: number;
    max?: number;
    cardMinWidth?: number;
    cardHeight?: number;
    gap?: number;
    footer?: number;
    itemSelector?: string;
  } = {},
) {
  // Start high so the first fetch fills a tall screen; measure then trims.
  const [pageSize, setPageSize] = useState(() => Math.min(max, Math.max(min, 48)));

  useEffect(() => {
    const node = ref.current;
    if (!node || typeof ResizeObserver === "undefined") return;

    const measure = () => {
      const width = Math.max(node.clientWidth, 280);
      const cols = Math.max(1, Math.floor((width + gap) / (cardMinWidth + gap)));
      const sample = node.querySelector(itemSelector) as HTMLElement | null;
      const measured = sample?.getBoundingClientRect().height || 0;
      const height = measured > 40 ? measured : cardHeight;
      const top = node.getBoundingClientRect().top;
      const available = Math.max(height, viewportBottom(node) - top - footer);
      const rows = Math.max(1, Math.floor((available + gap) / (height + gap)));
      const next = Math.min(max, Math.max(min, cols * rows));
      setPageSize((prev) => (prev === next ? prev : next));
    };

    measure();
    const frame = requestAnimationFrame(measure);
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    window.addEventListener("resize", measure);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [ref, min, max, cardMinWidth, cardHeight, gap, footer, itemSelector]);

  return pageSize;
}

/** How many table rows fit in the visible viewport for one page. */
export function useViewportTablePageSize(
  ref: RefObject<HTMLElement | null>,
  {
    min = 8,
    max = 100,
    rowHeight = 44,
    header = 40,
    footer = 44,
    gap = 0,
  }: {
    min?: number;
    max?: number;
    rowHeight?: number;
    header?: number;
    footer?: number;
    gap?: number;
  } = {},
) {
  const [pageSize, setPageSize] = useState(() => Math.min(max, Math.max(min, 16)));

  useEffect(() => {
    const node = ref.current;
    if (!node || typeof ResizeObserver === "undefined") return;

    const measure = () => {
      const sample = node.querySelector("tbody tr") as HTMLElement | null;
      const measured = sample?.getBoundingClientRect().height || 0;
      const height = measured > 24 ? measured : rowHeight;
      const top = node.getBoundingClientRect().top;
      const available = Math.max(height, window.innerHeight - top - footer - header);
      const rows = Math.max(1, Math.floor(available / (height + gap)));
      const next = Math.min(max, Math.max(min, rows));
      setPageSize((prev) => (prev === next ? prev : next));
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [ref, min, max, rowHeight, header, footer, gap]);

  return pageSize;
}
