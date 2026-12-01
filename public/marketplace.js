// Person 3: marketplace feed, search, filters, Free/Donate and My Listings views.
// All listing text is inserted with textContent and DOM node APIs, never parsed as HTML.
import { categories, terms } from './catalog.mjs';
import { categoryLabels, conditionLabels, termLabels, typeLabels, pickupLabels, label } from './labels.mjs';
import { readState, apiQuery, pageQuery, clearFilters, hasActiveFilters, priceText, relativeTime, itemHref }
  from './marketplace-state.mjs';
import { mountNav, icon } from './nav.mjs';

const $ = (selector) => document.querySelector(selector);
const form = $('#search-form');
const search = $('#q');
const typeGroup = $('#type-group');
const chips = $('#category-chips');
const termSelect = $('#term');
const clearButton = $('#clear-filters');
const feed = $('#feed');
const feedState = $('#feed-state');
const count = $('#result-count');

const feedLimit = 60;
const viewText = {
  browse: {
    title: 'Browse', badge: 'Verified Morgan students only', heading: 'Buy. Sell. Pass it on.',
    lede: 'Textbooks, dorm gear, and more from students around campus. Meet at a public spot you both agree on.',
    results: 'Latest listings'
  },
  free: {
    title: 'Free & Donate', badge: 'Free & Donate', heading: 'Give it away. Pick it up.',
    lede: 'Everything here is free. Pass on what you no longer need and help a fellow Bear.',
    results: 'Free listings'
  },
  mine: {
    title: 'My listings', badge: 'My listings', heading: 'Your listings',
    lede: 'Everything you have posted. Open a listing to review, edit, or remove it.',
    results: 'Your listings'
  }
};

let state = readState(new URLSearchParams(location.search));
let controller;
let lastQuery = null;
let debounce;

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((child) => child !== null && child !== undefined));
  return node;
}

function setupView() {
  const text = viewText[state.view];
  document.title = `${text.title} | Bear Marketplace`;
  $('#page-badge').replaceChildren(icon(state.view === 'free' ? 'gift' : state.view === 'mine' ? 'list' : 'shield'),
    document.createTextNode(text.badge));
  $('#page-title').textContent = text.heading;
  $('#page-lede').textContent = text.lede;
  $('#results-heading').textContent = text.results;
  // The Free/Donate view is locked to type=free, so the type switch is not offered there.
  typeGroup.hidden = state.view === 'free';
  document.body.dataset.view = state.view;
  mountNav(state.view);

  const searchIcon = icon('search', 'icon search-icon');
  $('.search-field').prepend(searchIcon);

  chips.append(chip('', 'All'));
  for (const id of categories) chips.append(chip(id, categoryLabels[id]));
  for (const id of terms) termSelect.append(el('option', { value: id, textContent: termLabels[id] }));
}

function chip(value, text) {
  const button = el('button', { type: 'button', className: 'chip', textContent: text });
  button.dataset.value = value;
  button.addEventListener('click', () => update({ category: value }));
  return button;
}

function syncControls() {
  if (document.activeElement !== search) search.value = state.q;
  for (const radio of form.elements.type) radio.checked = radio.value === state.type;
  for (const button of chips.children) button.setAttribute('aria-pressed', String(button.dataset.value === state.category));
  termSelect.value = state.term;
  clearButton.hidden = !hasActiveFilters(state);
}

function update(changes, { immediate = true } = {}) {
  state = { ...state, ...changes };
  if (state.view === 'free') state.type = 'free';
  syncControls();
  const query = pageQuery(state);
  history.replaceState(null, '', location.pathname + (query ? '?' + query : ''));
  clearTimeout(debounce);
  if (immediate) load();
  else debounce = setTimeout(load, 350);
}

function showLoading() {
  feed.setAttribute('aria-busy', 'true');
  feedState.hidden = true;
  count.textContent = 'Loading listings…';
  feed.replaceChildren(...Array.from({ length: 6 }, () =>
    el('div', { className: 'card card-skeleton' },
      el('div', { className: 'card-media' }),
      el('div', { className: 'card-body' }, el('span', { className: 'skeleton-line' }),
        el('span', { className: 'skeleton-line short' })))));
  feed.querySelectorAll('.card-skeleton').forEach((node) => node.setAttribute('aria-hidden', 'true'));
}

function showState({ kind, title, message, action }) {
  feed.replaceChildren();
  feed.setAttribute('aria-busy', 'false');
  feedState.className = 'feed-state feed-state-' + kind;
  feedState.replaceChildren(
    el('div', { className: 'feed-state-icon' }, icon(kind === 'error' ? 'refresh' : kind === 'empty' ? 'gift' : 'search')),
    el('h3', { textContent: title }),
    el('p', { textContent: message }),
    action ?? null);
  if (kind === 'error') feedState.setAttribute('role', 'alert');
  else feedState.removeAttribute('role');
  feedState.hidden = false;
}

async function load({ force = false } = {}) {
  const query = apiQuery(state);
  if (!force && query === lastQuery) return;
  lastQuery = query;
  controller?.abort();
  controller = new AbortController();
  showLoading();
  try {
    const response = await fetch('/api/listings' + (query ? '?' + query : ''), {
      signal: controller.signal, headers: { Accept: 'application/json' }
    });
    if (response.status === 401) {
      location.assign('/');
      return;
    }
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || 'Listings could not be loaded.');
    render(body.listings ?? []);
  } catch (error) {
    if (error.name === 'AbortError') return;
    lastQuery = null;
    count.textContent = '';
    const retry = el('button', { type: 'button', className: 'btn btn-primary' }, icon('refresh'),
      document.createTextNode('Try again'));
    retry.addEventListener('click', () => load({ force: true }));
    showState({ kind: 'error', title: 'Listings did not load', message: error.message, action: retry });
  }
}

function render(listings) {
  feed.setAttribute('aria-busy', 'false');
  if (!listings.length) {
    count.textContent = 'No listings found';
    if (hasActiveFilters(state)) {
      const clear = el('button', { type: 'button', className: 'btn btn-primary', textContent: 'Clear filters' });
      clear.addEventListener('click', resetFilters);
      showState({ kind: 'no-results', title: 'No listings match',
        message: 'Try a different keyword, category, or term.', action: clear });
    } else {
      const empty = {
        browse: ['No listings yet', 'Be the first to post something for fellow Bears.'],
        free: ['Nothing free right now', 'Check back soon, or give away something you no longer need.'],
        mine: ['You have not posted anything yet', 'Create a listing and it will show up here.']
      }[state.view];
      const sell = el('a', { className: 'btn btn-primary', href: state.view === 'free' ? '/seller.html?type=free' : '/seller.html' }, icon('plus'),
        document.createTextNode(state.view === 'free' ? 'Donate an item' : 'Sell an item'));
      showState({ kind: 'empty', title: empty[0], message: empty[1], action: sell });
    }
    return;
  }
  feedState.hidden = true;
  const n = listings.length;
  count.textContent = n >= feedLimit
    ? `Showing the ${feedLimit} newest listings. Narrow your search to see more.`
    : `${n} listing${n === 1 ? '' : 's'}`;
  feed.replaceChildren(...listings.map(card));
}

function card(listing) {
  const href = itemHref(listing.id);
  const img = el('img', { src: listing.photoUrl, alt: '', loading: 'lazy', decoding: 'async' });
  const media = el('div', { className: 'card-media' }, img);
  img.addEventListener('error', () => {
    img.remove();
    media.classList.add('no-photo');
    media.prepend(icon('image', 'icon photo-fallback'));
  }, { once: true });
  const badges = el('div', { className: 'card-badges' });
  if (listing.type !== 'sale') {
    badges.append(el('span', { className: 'badge badge-' + listing.type, textContent: label(typeLabels, listing.type) }));
  }
  if (listing.type === 'sale') badges.append(el('span', { className: 'badge badge-price', textContent: priceText(listing) }));
  media.append(badges);

  const tags = el('ul', { className: 'tags' });
  tags.setAttribute('aria-label', 'Details');
  for (const text of [label(categoryLabels, listing.category), label(conditionLabels, listing.condition),
    label(termLabels, listing.term)]) {
    tags.append(el('li', { className: 'tag', textContent: text }));
  }

  const pickup = listing.pickupArea
    ? el('span', { className: 'card-pickup' }, icon('pin'), el('span', { textContent: label(pickupLabels, listing.pickupArea) }))
    : el('span', { className: 'card-pickup muted', textContent: 'Pickup by arrangement' });
  const time = el('time', { dateTime: listing.createdAt, textContent: relativeTime(listing.createdAt) });

  const link = el('a', { className: 'card-link', href, textContent: listing.title });
  return el('article', { className: 'card' }, media,
    el('div', { className: 'card-body' },
      el('h3', { className: 'card-title' }, link),
      tags,
      el('div', { className: 'card-meta' }, pickup, time),
      el('div', { className: 'card-contact' },
        el('span', { textContent: listing.sellerName || 'Morgan seller' }),
        ...(listing.isOwner ? [el('a', { href: '/seller.html?edit=' + listing.id, textContent: 'Edit listing' })] : [el('a', {
          href: '/messages.html?listing=' + listing.id,
          textContent: 'Message seller'
        })]))));
}

function resetFilters() {
  update(clearFilters(state));
  search.value = '';
  search.focus();
}

setupView();
syncControls();

form.addEventListener('submit', (event) => {
  event.preventDefault();
  update({ q: search.value });
});
search.addEventListener('input', () => update({ q: search.value }, { immediate: false }));
typeGroup.addEventListener('change', (event) => update({ type: event.target.value }));
termSelect.addEventListener('change', () => update({ term: termSelect.value }));
clearButton.addEventListener('click', resetFilters);

load();
