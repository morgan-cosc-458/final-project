import { mountNav } from '/nav.mjs';

mountNav('sell');

const form = document.querySelector('#listing-form');
const message = document.querySelector('#seller-message');
const listingsContainer = document.querySelector('#my-listings');
const listingId = document.querySelector('#listing-id');
const typeSelect = document.querySelector('#type');
const priceField = document.querySelector('#price-field');
const tradeField = document.querySelector('#trade-field');
const priceInput = document.querySelector('#price');
const tradeInput = document.querySelector('#trade-terms');
const photoInput = document.querySelector('#photo');
const previewImage = document.querySelector('#preview-image');
const saveButton = document.querySelector('#save-listing');
const cancelButton = document.querySelector('#cancel-edit');

let selectedPhoto = null;

function showMessage(text, isError = false) {
  message.textContent = text;
  message.dataset.error = String(isError);
}

function escapeHTML(value = '') {
  return String(value).replace(/[&<>"']/g, character => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[character]);
}

async function api(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers
    }
  });

  const result = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(result.error || 'Something went wrong.');
  }

  return result;
}

function updateTypeFields() {
  const type = typeSelect.value;

  priceField.hidden = type !== 'sale';
  tradeField.hidden = type !== 'trade';

  priceInput.required = type === 'sale';
  tradeInput.required = type === 'trade';
}

typeSelect.addEventListener('change', updateTypeFields);

photoInput.addEventListener('change', () => {
  const file = photoInput.files[0];
  selectedPhoto = file || null;

  if (!file) {
    previewImage.hidden = true;
    previewImage.removeAttribute('src');
    return;
  }

  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    showMessage('Choose a JPEG, PNG, or WebP image.', true);
    photoInput.value = '';
    selectedPhoto = null;
    return;
  }

  if (file.size > 1024 * 1024) {
    showMessage('Your photo must be no larger than 1 MB.', true);
    photoInput.value = '';
    selectedPhoto = null;
    return;
  }

  previewImage.src = URL.createObjectURL(file);
  previewImage.hidden = false;
});

function readPhoto(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onload = () => {
      const base64 = String(reader.result).split(',')[1];
      resolve({ mime: file.type, base64 });
    };

    reader.onerror = () => reject(new Error('Could not read the photo.'));

    reader.readAsDataURL(file);
  });
}

function resetForm() {
  form.reset();
  listingId.value = '';
  selectedPhoto = null;
  photoInput.required = true;

  previewImage.hidden = true;
  previewImage.removeAttribute('src');

  saveButton.textContent = 'Create Listing';
  cancelButton.hidden = true;

  updateTypeFields();
}

function renderListings(listings) {
  if (!listings.length) {
    listingsContainer.innerHTML = '<p>You have not posted any listings yet.</p>';
    return;
  }

  listingsContainer.innerHTML = listings.map(listing => {
    const photo = `/api/listings/${encodeURIComponent(listing.id)}/photo`;

    return `
      <article class="seller-listing">
        <img src="${photo}" alt="${escapeHTML(listing.title)}" width="160" loading="lazy">
        <h4>${escapeHTML(listing.title)}</h4>
        <p>${escapeHTML(listing.description)}</p>
        <p>Type: ${escapeHTML(listing.type)}</p>
        <p>Category: ${escapeHTML(listing.category)}</p>
        ${listing.type === 'sale' ? `<p>Price: $${(listing.priceCents / 100).toFixed(2)}</p>` : ''}
        ${listing.type === 'trade' ? `<p>Trade: ${escapeHTML(listing.tradeTerms)}</p>` : ''}
        <button class="btn btn-quiet" type="button" data-edit="${listing.id}">Edit</button>
        <button class="btn btn-danger" type="button" data-delete="${listing.id}">Delete</button>
      </article>
    `;
  }).join('');
}

async function loadListings() {
  listingsContainer.textContent = 'Loading your listings...';

  try {
    const result = await api('/api/listings?mine=1');
    renderListings(result.listings || []);
  } catch (error) {
    listingsContainer.textContent = error.message;
  }
}

async function editListing(id) {
  try {
    const result = await api(`/api/listings/${id}`);
    const listing = result.listing;

    listingId.value = listing.id;
    form.elements.title.value = listing.title;
    form.elements.description.value = listing.description;
    form.elements.category.value = listing.category;
    form.elements.condition.value = listing.condition;
    form.elements.term.value = listing.term;

    typeSelect.value = listing.type;

    // Corrected pickup location field reference
    form.elements.pickupArea.value = listing.pickupArea || '';

    priceInput.value = listing.priceCents
      ? (listing.priceCents / 100).toFixed(2)
      : '';

    tradeInput.value = listing.tradeTerms || '';

    updateTypeFields();

    selectedPhoto = null;
    photoInput.value = '';
    photoInput.required = false;

    previewImage.src = `/api/listings/${id}/photo`;
    previewImage.hidden = false;

    saveButton.textContent = 'Save Changes';
    cancelButton.hidden = false;

    showMessage(
      'Editing your listing. Choose a new photo only if you want to replace the current one.'
    );

    form.scrollIntoView({ behavior: 'smooth' });
  } catch (error) {
    showMessage(error.message, true);
  }
}

async function deleteListing(id) {
  const dialog = document.querySelector('#delete-dialog');
  dialog.returnValue = 'cancel';
  dialog.showModal();
  await new Promise(resolve => dialog.addEventListener('close', resolve, { once: true }));
  if (dialog.returnValue !== 'delete') {
    return;
  }

  try {
    await api(`/api/listings/${id}`, { method: 'DELETE' });

    showMessage('Listing deleted.');
    await loadListings();
  } catch (error) {
    showMessage(error.message, true);
  }
}

listingsContainer.addEventListener('click', event => {
  const editButton = event.target.closest('[data-edit]');
  const deleteButton = event.target.closest('[data-delete]');

  if (editButton) {
    editListing(editButton.dataset.edit);
  }

  if (deleteButton) {
    deleteListing(deleteButton.dataset.delete);
  }
});

cancelButton.addEventListener('click', () => {
  resetForm();
  showMessage('Edit cancelled.');
});

form.addEventListener('submit', async event => {
  event.preventDefault();

  const isEditing = Boolean(listingId.value);

  if (!isEditing && !photoInput.files[0]) {
    showMessage('Please choose a photo for your new listing.', true);
    return;
  }

  saveButton.disabled = true;
  saveButton.textContent = 'Saving...';

  try {
    const type = typeSelect.value;

    const priceCents = type === 'sale'
      ? Math.round(Number(priceInput.value) * 100)
      : null;

    const body = {
      title: form.elements.title.value,
      description: form.elements.description.value,
      category: form.elements.category.value,
      condition: form.elements.condition.value,
      term: form.elements.term.value,
      type,
      priceCents,
      tradeTerms: type === 'trade' ? tradeInput.value : null,
      pickupArea: form.elements.pickupArea.value || null
    };

    if (selectedPhoto) {
      body.photo = await readPhoto(selectedPhoto);
    }

    const url = isEditing
      ? `/api/listings/${listingId.value}`
      : '/api/listings';

    await api(url, {
      method: isEditing ? 'PATCH' : 'POST',
      body: JSON.stringify(body)
    });

    showMessage(isEditing ? 'Listing updated!' : 'Listing created!');

    resetForm();
    await loadListings();
  } catch (error) {
    showMessage(error.message, true);
  } finally {
    saveButton.disabled = false;
    saveButton.textContent = listingId.value
      ? 'Save Changes'
      : 'Create Listing';
  }
});

async function startDashboard() {
  try {
    const session = await api('/api/session');

    if (!session.verified) {
      showMessage(
        'Please sign in with your Morgan email to manage listings.',
        true
      );

      listingsContainer.textContent = 'Sign in to view your listings.';
      form.hidden = true;
      return;
    }

    updateTypeFields();
    await loadListings();
  } catch (error) {
    showMessage(error.message, true);
  }
}

startDashboard();

