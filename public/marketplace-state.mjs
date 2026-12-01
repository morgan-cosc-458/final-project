// Pure helpers for the marketplace page: URL state, API query, and display formatting.
// No DOM access, so Node's test runner can exercise them directly.
import { categories, terms, listingTypes } from './catalog.mjs';

export const views = ['browse', 'free', 'mine'];
export const maxQueryLength = 100;

const pick = (value, allowed) => (allowed.includes(value) ? value : '');

export function readState(params) {
  const view = pick(params.get('view'), views) || 'browse';
  return {
    view,
    q: (params.get('q') ?? '').slice(0, maxQueryLength),
    category: pick(params.get('category'), categories),
    term: pick(params.get('term'), terms),
    // The Free/Donate view is always restricted to free listings.
    type: view === 'free' ? 'free' : pick(params.get('type'), listingTypes)
  };
}

export function apiQuery(state) {
  const params = new URLSearchParams();
  const q = state.q.trim();
  if (q) params.set('q', q);
  if (state.category) params.set('category', state.category);
  if (state.term) params.set('term', state.term);
  const type = state.view === 'free' ? 'free' : state.type;
  if (type) params.set('type', type);
  // Only My Listings sends mine=1.
  if (state.view === 'mine') params.set('mine', '1');
  return params.toString();
}

export function pageQuery(state) {
  const params = new URLSearchParams();
  if (state.view !== 'browse') params.set('view', state.view);
  if (state.q.trim()) params.set('q', state.q.trim());
  if (state.category) params.set('category', state.category);
  if (state.term) params.set('term', state.term);
  if (state.type && state.view !== 'free') params.set('type', state.type);
  return params.toString();
}

export function clearFilters(state) {
  return { view: state.view, q: '', category: '', term: '', type: state.view === 'free' ? 'free' : '' };
}

export function hasActiveFilters(state) {
  return Boolean(state.q.trim() || state.category || state.term || (state.type && state.view !== 'free'));
}

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

export function priceText(listing) {
  if (listing.type === 'sale' && Number.isInteger(listing.priceCents)) return usd.format(listing.priceCents / 100);
  if (listing.type === 'trade') return 'Trade';
  return 'Free';
}

export function relativeTime(iso, now = Date.now()) {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return '';
  const minutes = Math.max(0, Math.round((now - then) / 60000));
  const plural = (n, unit) => `${n} ${unit}${n === 1 ? '' : 's'} ago`;
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return plural(minutes, 'minute');
  const hours = Math.round(minutes / 60);
  if (hours < 24) return plural(hours, 'hour');
  const days = Math.round(hours / 24);
  if (days < 7) return plural(days, 'day');
  if (days < 35) return plural(Math.round(days / 7), 'week');
  return new Date(then).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export function itemHref(id) {
  return '/item.html?id=' + encodeURIComponent(id);
}
