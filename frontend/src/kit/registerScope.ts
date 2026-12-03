import { CONTEXT_KEYS, contextSearch } from "../context";

/** Copy Working in / place keys onto a new params object. */
export function keepPlaceScope(source: URLSearchParams, next = new URLSearchParams()) {
  for (const key of CONTEXT_KEYS) {
    const value = source.get(key);
    if (value) next.set(key, value);
  }
  return next;
}

/** Build an import/create href that preserves Working in and adds new=1. */
export function scopedNewHref(path: string, params: URLSearchParams) {
  const next = contextSearch(params);
  next.set("new", "1");
  const query = next.toString();
  return query ? `${path}?${query}` : `${path}?new=1`;
}
