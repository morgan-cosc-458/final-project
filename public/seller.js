import { mountNav } from '/nav.mjs';
import { label, categoryLabels, typeLabels, termLabels } from '/labels.mjs';
import { priceText } from '/marketplace-state.mjs';

mountNav('mine');

const form = document.querySelector('#listing-form');
const editor = document.querySelector('#listing-editor');
const editorHeading = document.querySelector('#create-heading');
const newListing = document.querySelector('#new-listing');
const inventoryCount = document.querySelector('#inventory-count');
const maxListingPhotoBytes = 10 * 1024 * 1024;
const maxStoredPhotoBytes = 1024 * 1024;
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
let previewUrl;
let aiDraftVersion = 0;
let suggestion;
const aiButton = document.querySelector('#generate-ai');
const aiStatus = document.querySelector('#ai-status');
const aiPreview = document.querySelector('#ai-preview');

function clearSuggestion() {
  aiDraftVersion += 1;
  suggestion = undefined;
  aiPreview.hidden = true;
  aiStatus.textContent = '';
}

function clearPreview() {
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = undefined;
  previewImage.hidden = true;
  previewImage.removeAttribute('src');
}

function restorePreview() {
  clearPreview();
  if (listingId.value) {
    previewImage.src = '/api/listings/' + listingId.value + '/photo';
    previewImage.hidden = false;
  }
}

previewImage.addEventListener('error', () => {
  if (previewUrl) {
    selectedPhoto = null;
    photoInput.value = '';
  }
  clearPreview();
  showMessage('Photo preview is unavailable. Choose a valid image to replace it.', true);
});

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

  if (response.status === 401) {
    location.assign('/');
    throw new Error('Your session expired. Sign in again.');
  }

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
  selectedPhoto = null;
  restorePreview();

  if (!file) return;

  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    showMessage('Choose a JPEG, PNG, or WebP image.', true);
    photoInput.value = '';
    selectedPhoto = null;
    return;
  }

  if (file.size > maxListingPhotoBytes) {
    showMessage('Your photo must be no larger than 10 MB.', true);
    photoInput.value = '';
    selectedPhoto = null;
    return;
  }

  selectedPhoto = file;
  previewUrl = URL.createObjectURL(file);
  previewImage.src = previewUrl;
  previewImage.hidden = false;
});

async function optimizePhoto(file) {
  const image = await createImageBitmap(file).catch(() => {
    throw new Error('This photo could not be opened. Try another JPEG, PNG, or WebP image.');
  });
  try {
    if (file.size <= maxStoredPhotoBytes && image.width * image.height <= 16_000_000) return file;
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) throw new Error('Your browser could not optimize this photo.');
    for (const maxSide of [1600, 1200, 900, 640]) {
      const scale = Math.min(1, maxSide / Math.max(image.width, image.height));
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.84));
      if (blob?.size && blob.size <= maxStoredPhotoBytes) return blob;
    }
    throw new Error('Could not optimize this photo. Try a smaller image.');
  } finally {
    image.close();
  }
}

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
  clearSuggestion();
  form.reset();
  listingId.value = '';
  selectedPhoto = null;
  photoInput.required = true;

  clearPreview();

  saveButton.textContent = 'Create Listing';

  updateTypeFields();
}

function showEditor(title) {
  editorHeading.textContent = title;
  editor.hidden = false;
  form.hidden = false;
  newListing.hidden = true;
  form.elements.title.focus({ preventScroll: true });
  editor.scrollIntoView({ block: 'nearest' });
}

function closeEditor() {
  resetForm();
  editor.hidden = true;
  form.hidden = true;
  newListing.hidden = false;
  history.replaceState(null, '', location.pathname);
  newListing.focus({ preventScroll: true });
}

function startNewListing(preset) {
  resetForm();
  if (preset === 'free') typeSelect.value = 'free';
  updateTypeFields();
  showMessage('');
  showEditor(preset === 'free' ? 'Donate an item' : 'Create listing');
}

function renderListings(listings) {
  inventoryCount.textContent = listings.length + (listings.length === 1 ? ' item' : ' items');
  if (!listings.length) {
    listingsContainer.innerHTML = '<p class="inventory-empty">You haven’t posted any listings yet.</p>';
    return;
  }

  listingsContainer.innerHTML = listings.map(listing => {
    const id = encodeURIComponent(listing.id);
    return `
      <article class="seller-listing">
        <a class="inventory-photo" href="/item.html?id=${id}">
          <img src="/api/listings/${id}/photo" alt="${escapeHTML(listing.title)}" loading="lazy">
        </a>
        <div class="inventory-details">
          <div class="inventory-title">
            <h3><a href="/item.html?id=${id}">${escapeHTML(listing.title)}</a></h3>
            <strong>${escapeHTML(priceText(listing))}</strong>
          </div>
          <ul class="tags">
            <li class="tag">${escapeHTML(label(typeLabels, listing.type))}</li>
            <li class="tag">${escapeHTML(label(categoryLabels, listing.category))}</li>
            <li class="tag">${escapeHTML(label(termLabels, listing.term))}</li>
          </ul>
          <div class="inventory-actions">
            <button class="btn btn-quiet" type="button" data-edit="${id}">Edit</button>
            <button class="btn btn-quiet inventory-delete" type="button" data-delete="${id}">Delete</button>
          </div>
        </div>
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

    if (!listing.isOwner) throw new Error('You can only edit your own listings.');
    clearSuggestion();
    clearPreview();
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

    showMessage(
      'Editing your listing. Choose a new photo only if you want to replace the current one.'
    );

    showEditor('Edit listing');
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

    if (listingId.value === String(id)) resetForm();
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

newListing.addEventListener('click', () => startNewListing());
cancelButton.addEventListener('click', () => {
  closeEditor();
  showMessage('');
});

form.addEventListener('submit', async event => {
  event.preventDefault();

  const editingId = listingId.value;
  const isEditing = Boolean(editingId);

  if (!isEditing && !selectedPhoto) {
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
      body.photo = await readPhoto(await optimizePhoto(selectedPhoto));
    }

    const url = isEditing
      ? `/api/listings/${editingId}`
      : '/api/listings';

    await api(url, {
      method: isEditing ? 'PATCH' : 'POST',
      body: JSON.stringify(body)
    });

    showMessage(isEditing ? 'Listing updated!' : 'Listing created!');

    closeEditor();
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

    const params = new URLSearchParams(location.search);
    newListing.hidden = false;
    await loadListings();
    const edit = params.get('edit');
    if (/^[1-9]\d*$/.test(edit ?? '') && Number.isSafeInteger(Number(edit))) {
      await editListing(edit);
    } else if (params.get('new') === '1' || params.get('type') === 'free') {
      startNewListing(params.get('type'));
    }
  } catch (error) {
    showMessage(error.message, true);
  }
}

form.addEventListener('input', clearSuggestion);

aiButton.addEventListener('click', async () => {
  clearSuggestion();
  const version = aiDraftVersion;
  const title = form.elements.title.value.trim();
  if (!title) {
    aiStatus.textContent = 'Enter an item title first.';
    form.elements.title.focus();
    return;
  }

  aiButton.disabled = true;
  aiStatus.textContent = 'Generating suggestions…';
  try {
    const result = await api('/api/ai/suggest', {
      method: 'POST',
      body: JSON.stringify({
        title,
        description: form.elements.description.value.slice(0, 1500),
        category: form.elements.category.value,
        condition: form.elements.condition.value
      })
    });
    if (version !== aiDraftVersion) return;
    suggestion = result.suggestion;
    document.querySelector('#ai-suggestion').textContent = [
      suggestion.title, suggestion.description, 'Category: ' + suggestion.category,
      suggestion.condition ? 'Condition: ' + suggestion.condition : ''
    ].filter(Boolean).join('\n');
    document.querySelector('#ai-recommendations').replaceChildren(...suggestion.recommendations.map(tip => {
      const li = document.createElement('li');
      li.textContent = tip;
      return li;
    }));
    aiPreview.hidden = false;
    aiStatus.textContent = result.source === 'basic'
      ? 'AI is unavailable. Basic suggestions are ready to review.'
      : 'Review the AI suggestions and check the item details before applying.';
  } catch (error) {
    if (version === aiDraftVersion) aiStatus.textContent = error.message;
  } finally {
    aiButton.disabled = false;
  }
});

document.querySelector('#apply-ai').addEventListener('click', () => {
  if (!suggestion) return;
  form.elements.title.value = suggestion.title;
  form.elements.description.value = suggestion.description;
  form.elements.category.value = suggestion.category;
  if (suggestion.condition) form.elements.condition.value = suggestion.condition;
  clearSuggestion();
  aiButton.focus();
  aiStatus.textContent = 'Suggestions applied to your draft.';
});
document.querySelector('#discard-ai').addEventListener('click', () => {
  clearSuggestion();
  aiButton.focus();
});

startDashboard();

