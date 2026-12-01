// Person 3: browser-side state rules for the marketplace page.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readState, apiQuery, pageQuery, clearFilters, hasActiveFilters, priceText, relativeTime, itemHref }
  from '../public/marketplace-state.mjs';
import { navLinks } from '../public/nav.mjs';
import { categories, conditions, terms, listingTypes } from '../public/catalog.mjs';
import { categoryLabels, conditionLabels, termLabels, typeLabels } from '../public/labels.mjs';

const state = (query) => readState(new URLSearchParams(query));

test('Free/Donate view always requests type=free, even after clearing filters', () => {
  const free = state('view=free&type=sale&q=lamp&category=dorm-furniture&term=fall');
  assert.equal(free.type, 'free');
  assert.equal(apiQuery(free), 'q=lamp&category=dorm-furniture&term=fall&type=free');
  const cleared = clearFilters(free);
  assert.equal(apiQuery(cleared), 'type=free');
  assert.equal(pageQuery(cleared), 'view=free');
  assert.equal(hasActiveFilters(cleared), false);
});

test('browse view clears every filter, including type', () => {
  const browse = state('type=trade&term=summer');
  assert.equal(apiQuery(browse), 'term=summer&type=trade');
  assert.equal(hasActiveFilters(browse), true);
  assert.equal(apiQuery(clearFilters(browse)), '');
});

test('only My Listings sends mine=1', () => {
  assert.equal(apiQuery(state('view=mine')), 'mine=1');
  assert.equal(apiQuery(state('view=mine&term=spring')), 'term=spring&mine=1');
  assert.doesNotMatch(apiQuery(state('mine=1')), /mine/);
  assert.doesNotMatch(apiQuery(state('view=free')), /mine/);
});

test('unknown URL values are dropped instead of being sent to the API', () => {
  const s = state('view=admin&category=cars&term=winter&type=auction&q=' + 'x'.repeat(150));
  assert.equal(s.view, 'browse');
  assert.equal(s.category + s.term + s.type, '');
  assert.equal(s.q.length, 100);
});

test('every catalog ID has a human-readable label', () => {
  for (const [ids, labels] of [[categories, categoryLabels], [conditions, conditionLabels], [terms, termLabels],
    [listingTypes, typeLabels]]) {
    for (const id of ids) assert.match(labels[id] ?? '', /^[A-Z]/, id);
  }
  assert.equal(categoryLabels['dorm-furniture'], 'Dorm furniture');
  assert.equal(conditionLabels['like-new'], 'Like new');
});

test('display helpers format prices, dates, and detail links', () => {
  assert.equal(priceText({ type: 'sale', priceCents: 4500 }), '$45.00');
  assert.equal(priceText({ type: 'trade', priceCents: null }), 'Trade');
  assert.equal(priceText({ type: 'free', priceCents: null }), 'Free');
  const now = Date.parse('2026-11-30T12:00:00Z');
  assert.equal(relativeTime('2026-11-30T11:59:50Z', now), 'Just now');
  assert.equal(relativeTime('2026-11-30T10:00:00Z', now), '2 hours ago');
  assert.equal(relativeTime('2026-11-28T12:00:00Z', now), '2 days ago');
  assert.equal(relativeTime('2026-11-16T12:00:00Z', now), '2 weeks ago');
  assert.equal(itemHref(42), '/item.html?id=42');
});

test('the main navigation keeps Browse and My Listings as the only listing destinations', () => {
  assert.deepEqual(navLinks.map(({ key }) => key), ['browse', 'mine', 'messages', 'account']);
  assert.equal(navLinks.find(({ key }) => key === 'mine').href, '/seller.html');
  const freeBrowse = state('type=free&term=fall');
  assert.equal(freeBrowse.view, 'browse');
  assert.equal(apiQuery(freeBrowse), 'term=fall&type=free');
});
