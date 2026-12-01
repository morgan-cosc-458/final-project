import { mountNav } from './nav.mjs';
import { categoryLabels, conditionLabels, termLabels, typeLabels, pickupLabels, label } from './labels.mjs';
import { priceText } from './marketplace-state.mjs';

const find = id => document.getElementById(id);
const status = find('item-status');
const retry = find('item-retry');
const signIn = find('item-sign-in');
const detail = find('item-detail');
const photo = find('item-photo');
const unavailable = find('item-no-photo');
const rawId = new URLSearchParams(location.search).get('id');
const id = Number(rawId);

mountNav();
photo.addEventListener('error', () => {
  photo.hidden = true;
  unavailable.hidden = false;
});

function render(listing) {
  document.title = listing.title + ' | Bear Marketplace';
  find('item-title').textContent = listing.title;
  find('item-description').textContent = listing.description;
  photo.hidden = false;
  unavailable.hidden = true;
  photo.alt = 'Photo of ' + listing.title;
  photo.src = listing.photoUrl;

  const facts = [
    ['Price', priceText(listing)],
    ['Category', label(categoryLabels, listing.category)],
    ['Condition', label(conditionLabels, listing.condition)],
    ['Semester', label(termLabels, listing.term)],
    ['Listing type', label(typeLabels, listing.type)],
    ['Pickup location', label(pickupLabels, listing.pickupArea) || 'By arrangement'],
    ['Seller', listing.sellerName || 'Morgan seller'],
    ['Posted', new Date(listing.createdAt).toLocaleDateString()]
  ];
  if (listing.tradeTerms) facts.push(['Trade terms', listing.tradeTerms]);
  find('item-facts').replaceChildren(...facts.flatMap(([name, value]) => {
    const term = document.createElement('dt');
    const description = document.createElement('dd');
    term.textContent = name;
    description.textContent = value;
    return [term, description];
  }));

  const action = find('item-action');
  action.textContent = listing.isOwner ? 'Edit listing' : 'Message seller';
  action.href = listing.isOwner ? '/seller.html?edit=' + id : '/messages.html?listing=' + id;
  detail.hidden = false;
}

async function load() {
  retry.hidden = true;
  signIn.hidden = true;
  status.textContent = 'Loading listing…';
  if (!/^\d+$/.test(rawId ?? '') || !Number.isSafeInteger(id) || id <= 0) {
    status.textContent = 'This listing link is invalid.';
    return;
  }
  try {
    const response = await fetch('/api/listings/' + id);
    if (response.status === 401) {
      status.textContent = 'Sign in with your Morgan email to view this listing.';
      signIn.hidden = false;
      return;
    }
    if (response.status === 404) {
      status.textContent = 'This listing was removed or could not be found.';
      return;
    }
    if (!response.ok) throw new Error('Listing request failed');
    render((await response.json()).listing);
    status.textContent = '';
  } catch {
    detail.hidden = true;
    status.textContent = 'The listing could not load. Check your connection and try again.';
    retry.hidden = false;
  }
}

retry.addEventListener('click', load);
load();
