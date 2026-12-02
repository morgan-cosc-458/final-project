import { categories, conditions, listingTypes } from './catalog.mjs';
import { categoryLabels } from './labels.mjs';

const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

function readDraft(form) {
  const f = form.elements;
  return { title: f.title.value.trim(), condition: f.condition.value,
    type: f.type.value, details: f.description.value.slice(0, 1500) };
}

// Include the targets too: a newer manual edit must never be overwritten.
function fingerprint(form) {
  return JSON.stringify(['title', 'description', 'condition', 'type', 'category', 'price']
    .map(name => form.elements[name].value));
}

function inputError(draft) {
  if (!draft.title || draft.title.length > 100) return ['Enter an item title of up to 100 characters first.', 'title'];
  if (!conditions.includes(draft.condition)) return ['Choose the item condition first.', 'condition'];
  if (!listingTypes.includes(draft.type)) return ['Choose sale, trade, or free first.', 'type'];
}

function checkedSuggestion(result, type) {
  if (!result || !['openai', 'fixture'].includes(result.source) ||
      typeof result.description !== 'string' || !result.description.trim() ||
      result.description.length > 2000 || !categories.includes(result.category) ||
      (type === 'sale'
        ? !Number.isSafeInteger(result.priceCents) || result.priceCents <= 0
        : result.priceCents !== null)) {
    throw new Error('The suggestion could not be used. Try again or continue manually.');
  }
  return { description: result.description.trim(), category: result.category,
    priceCents: result.priceCents, source: result.source };
}

/** Attach to Person 2's form. Its existing Save/Create handler still publishes. */
export function mountAiAssistant({ form, root = document, request, timeoutMs = 12000 }) {
  const find = id => root.querySelector('#' + id);
  const section = find('ai-assistant'), generate = find('generate-ai'), status = find('ai-status');
  const preview = find('ai-preview'), description = find('ai-suggestion'), category = find('ai-category');
  const priceRow = find('ai-price-row'), price = find('ai-price'), note = find('ai-review-note');
  const applyButton = find('apply-ai'), discardButton = find('discard-ai');
  let version = 0, controller, suggestion, snapshot;

  function state(name, message = '') {
    section.dataset.state = name;
    section.setAttribute('aria-busy', String(name === 'pending'));
    generate.disabled = name === 'pending';
    generate.textContent = name === 'pending' ? 'Creating suggestion…' : 'Suggest Listing Details';
    status.textContent = message;
    status.dataset.error = String(name === 'error');
    preview.hidden = name !== 'review';
    applyButton.disabled = name !== 'review';
  }

  function reset(message = '') {
    version += 1;
    controller?.abort();
    controller = suggestion = snapshot = undefined;
    state('idle', message);
  }

  function changed() {
    if (controller || suggestion) reset('Your draft changed. Request a fresh suggestion when you are ready.');
  }

  async function requestSuggestion() {
    if (controller) return;
    reset();
    const draft = readDraft(form);
    const problem = inputError(draft);
    if (problem) {
      state('error', problem[0]);
      form.elements[problem[1]].focus();
      return;
    }
    const thisVersion = version;
    const original = fingerprint(form);
    const pending = new AbortController();
    controller = pending;
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; pending.abort(); }, timeoutMs);
    state('pending', 'Creating a suggestion. You can keep editing or save your listing manually.');

    try {
      const result = await request('/api/ai/suggest', {
        method: 'POST', body: JSON.stringify(draft), signal: pending.signal
      });
      if (version !== thisVersion) return;
      if (timedOut) throw new Error('Request timed out.');
      if (original !== fingerprint(form)) {
        reset('Your draft changed. Request a fresh suggestion when you are ready.');
        return;
      }
      suggestion = checkedSuggestion(result, draft.type);
      snapshot = original;
      description.textContent = suggestion.description;
      category.textContent = categoryLabels[suggestion.category];
      priceRow.hidden = draft.type !== 'sale';
      price.textContent = draft.type === 'sale' ? dollars.format(suggestion.priceCents / 100) : '';
      note.textContent = draft.type === 'sale'
        ? 'Price is an estimate, not a valuation. Check the facts and edit the price before saving.'
        : 'No price is suggested for trade or free listings. Check the facts before saving.';
      state('review', suggestion.source === 'fixture'
        ? 'Demo fixture only — this suggestion did not call OpenAI. Review it before applying.'
        : 'AI suggestion ready. Review it before applying; your listing has not been saved.');
    } catch (error) {
      if (version !== thisVersion) return;
      suggestion = snapshot = undefined;
      state('error', timedOut
        ? 'Suggestions took too long. Your draft is unchanged. Try again or continue manually.'
        : (error.message || 'Suggestions are unavailable.') + ' Your draft is unchanged; you can continue manually.');
    } finally {
      clearTimeout(timer);
      if (version === thisVersion) {
        controller = undefined;
        generate.disabled = false;
        generate.textContent = 'Suggest Listing Details';
        section.setAttribute('aria-busy', 'false');
      }
    }
  }

  function apply() {
    if (!suggestion) return;
    if (snapshot !== fingerprint(form)) {
      reset('Your draft changed. Request a fresh suggestion so your edits are preserved.');
      return;
    }
    const current = suggestion;
    form.elements.description.value = current.description;
    form.elements.category.value = current.category;
    form.elements.price.value = current.priceCents === null ? '' : (current.priceCents / 100).toFixed(2);
    // Notify other form integrations without dispatching submit or saving data.
    form.dispatchEvent(new Event('input', { bubbles: true }));
    reset();
    state('applied', 'Suggestion applied to your draft. You can edit the fields, then use Create Listing or Save Changes to publish.');
    form.elements.description.focus();
  }

  function discard() {
    reset('Suggestion discarded. Your draft is unchanged.');
    generate.focus();
  }

  const onReset = () => reset();
  form.addEventListener('input', changed);
  form.addEventListener('change', changed);
  form.addEventListener('reset', onReset);
  form.addEventListener('submit', onReset);
  generate.addEventListener('click', requestSuggestion);
  applyButton.addEventListener('click', apply);
  discardButton.addEventListener('click', discard);
  reset();

  return { reset, requestSuggestion, apply, discard,
    destroy() {
      reset();
      form.removeEventListener('input', changed);
      form.removeEventListener('change', changed);
      form.removeEventListener('reset', onReset);
      form.removeEventListener('submit', onReset);
      generate.removeEventListener('click', requestSuggestion);
      applyButton.removeEventListener('click', apply);
      discardButton.removeEventListener('click', discard);
    }
  };
}
