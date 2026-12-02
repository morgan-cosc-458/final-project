import test from 'node:test';
import assert from 'node:assert/strict';
import { mountAiAssistant } from '../public/ai-assistant.js';

class Element extends EventTarget {
  value = '';
  textContent = '';
  hidden = false;
  disabled = false;
  dataset = {};
  attributes = {};
  focused = false;
  setAttribute(name, value) { this.attributes[name] = value; }
  focus() { this.focused = true; }
  set innerHTML(_value) { throw new Error('Unsafe HTML rendering'); }
}

const output = { description: 'Used textbook with handwritten notes.',
  category: 'textbooks', priceCents: 1850, source: 'openai' };

function setup(t, request = async () => output, options = {}) {
  const form = new Element();
  const initial = { title: 'My textbook', description: 'has notes', condition: 'good',
    type: 'sale', category: 'other', price: '20.00', term: 'fall',
    tradeTerms: 'another book', pickupArea: 'baldwin-hall', photo: 'keep-photo' };
  form.elements = Object.fromEntries(Object.entries(initial).map(([key, value]) => {
    const el = new Element(); el.value = value; return [key, el];
  }));
  const ids = ['ai-assistant', 'generate-ai', 'ai-status', 'ai-preview', 'ai-suggestion',
    'ai-category', 'ai-price-row', 'ai-price', 'ai-review-note', 'apply-ai', 'discard-ai'];
  const nodes = Object.fromEntries(ids.map(id => [id, new Element()]));
  const calls = [];
  const ui = mountAiAssistant({ form, root: { querySelector: selector => nodes[selector.slice(1)] },
    request: async (...args) => { calls.push(args); return request(...args); }, ...options });
  t.after(() => ui.destroy());
  const values = () => Object.fromEntries(Object.entries(form.elements).map(([key, el]) => [key, el.value]));
  return { ui, form, nodes, calls, values, initial };
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

test('required fields are checked before requesting suggestions', async t => {
  for (const [field, value] of [['title', ''], ['title', 'x'.repeat(101)],
    ['condition', ''], ['condition', 'unsupported'], ['type', ''], ['type', 'unsupported']]) {
    await t.test(field + ':' + value.slice(0, 12), async st => {
      const { ui, form, calls, nodes } = setup(st);
      form.elements[field].value = value;
      await ui.requestSuggestion();
      assert.equal(calls.length, 0);
      assert.equal(form.elements[field].focused, true);
      assert.equal(nodes['ai-assistant'].dataset.state, 'error');
      assert.equal(nodes['apply-ai'].disabled, true);
    });
  }
});

test('pending and review leave all draft fields unsaved and send item details only', async t => {
  const pending = deferred();
  const { ui, nodes, calls, values, initial } = setup(t, () => pending.promise);
  const work = ui.requestSuggestion();
  assert.equal(nodes['generate-ai'].disabled, true);
  assert.equal(nodes['ai-assistant'].attributes['aria-busy'], 'true');
  assert.deepEqual(values(), initial);
  await ui.requestSuggestion();
  assert.equal(calls.length, 1, 'double-clicks do not issue extra requests');
  assert.equal(calls[0][0], '/api/ai/suggest');
  assert.deepEqual(JSON.parse(calls[0][1].body),
    { title: 'My textbook', condition: 'good', type: 'sale', details: 'has notes' });
  pending.resolve(output);
  await work;
  assert.equal(nodes['ai-assistant'].dataset.state, 'review');
  assert.equal(nodes['ai-preview'].hidden, false);
  assert.equal(nodes['ai-category'].textContent, 'Textbooks');
  assert.equal(nodes['ai-price'].textContent, '$18.50');
  assert.match(nodes['ai-review-note'].textContent, /estimate/);
  assert.deepEqual(values(), initial);
  assert.equal(calls.length, 1, 'review never calls a listing-write endpoint');
});

test('apply updates editable description, category, and price without publishing', async t => {
  const { ui, form, nodes, values, initial, calls } = setup(t);
  let submits = 0;
  form.addEventListener('submit', () => { submits += 1; });
  await ui.requestSuggestion();
  ui.apply();
  assert.deepEqual(values(), { ...initial, description: output.description,
    category: 'textbooks', price: '18.50' });
  assert.equal(submits, 0);
  assert.equal(calls.length, 1);
  assert.equal(nodes['ai-assistant'].dataset.state, 'applied');
  assert.match(nodes['ai-status'].textContent, /draft/);
  form.elements.description.value = 'Seller reviewed and edited this.';
  form.elements.price.value = '17.00';
  form.dispatchEvent(new Event('input'));
  assert.equal(form.elements.description.value, 'Seller reviewed and edited this.');
  assert.equal(form.elements.price.value, '17.00');
  assert.equal(submits, 0);
});

test('discard and unavailable provider leave manual entry unchanged', async t => {
  const review = setup(t);
  await review.ui.requestSuggestion();
  review.ui.discard();
  assert.deepEqual(review.values(), review.initial);
  assert.equal(review.nodes['ai-preview'].hidden, true);
  const failed = setup(t, async () => { throw new Error('AI is unavailable.'); });
  await failed.ui.requestSuggestion();
  assert.deepEqual(failed.values(), failed.initial);
  assert.equal(failed.nodes['ai-assistant'].dataset.state, 'error');
  assert.match(failed.nodes['ai-status'].textContent, /continue manually/);
  assert.equal(failed.nodes['generate-ai'].disabled, false);
});

test('client timeout exits pending state and preserves the form', async t => {
  const { ui, nodes, values, initial } = setup(t, (_url, { signal }) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
  }), { timeoutMs: 10 });
  await ui.requestSuggestion();
  assert.equal(nodes['ai-assistant'].dataset.state, 'error');
  assert.match(nodes['ai-status'].textContent, /too long/);
  assert.equal(nodes['generate-ai'].disabled, false);
  assert.deepEqual(values(), initial);
});

test('editing while pending aborts the request and rejects its late result', async t => {
  const late = deferred();
  const { ui, form, calls, nodes } = setup(t, () => late.promise);
  const work = ui.requestSuggestion();
  form.elements.description.value = 'New manual facts';
  form.dispatchEvent(new Event('input'));
  assert.equal(calls[0][1].signal.aborted, true);
  late.resolve(output);
  await work;
  assert.equal(form.elements.description.value, 'New manual facts');
  assert.equal(nodes['ai-preview'].hidden, true);
  assert.equal(nodes['apply-ai'].disabled, true);
});

test('newer requests keep their pending state when an older response arrives', async t => {
  const first = deferred(), second = deferred();
  let attempt = 0;
  const { ui, form, nodes } = setup(t, () => (++attempt === 1 ? first : second).promise);
  const oldWork = ui.requestSuggestion();
  form.elements.title.value = 'Different textbook';
  form.dispatchEvent(new Event('input'));
  const newWork = ui.requestSuggestion();
  first.resolve(output);
  await oldWork;
  assert.equal(nodes['generate-ai'].disabled, true);
  assert.equal(nodes['ai-assistant'].dataset.state, 'pending');
  second.resolve({ ...output, description: 'Different textbook description.' });
  await newWork;
  assert.equal(nodes['ai-suggestion'].textContent, 'Different textbook description.');
});

test('review invalidates on change and checks programmatic edits before applying', async t => {
  const changed = setup(t);
  await changed.ui.requestSuggestion();
  changed.form.elements.category.value = 'electronics';
  changed.form.dispatchEvent(new Event('change'));
  changed.ui.apply();
  assert.equal(changed.form.elements.category.value, 'electronics');
  assert.equal(changed.nodes['ai-preview'].hidden, true);
  const programmatic = setup(t);
  await programmatic.ui.requestSuggestion();
  programmatic.form.elements.price.value = '99.00';
  programmatic.ui.apply();
  assert.equal(programmatic.form.elements.price.value, '99.00');
  assert.equal(programmatic.form.elements.description.value, programmatic.initial.description);
});

test('a programmatic edit during the request cannot be overwritten', async t => {
  const late = deferred();
  const { ui, form, nodes } = setup(t, () => late.promise);
  const work = ui.requestSuggestion();
  form.elements.description.value = 'Programmatic draft update';
  late.resolve(output);
  await work;
  assert.equal(nodes['ai-preview'].hidden, true);
  assert.equal(form.elements.description.value, 'Programmatic draft update');
});

test('manual submit cancels suggestions without cancelling the save event', async t => {
  const late = deferred();
  const { ui, form, calls, nodes, values, initial } = setup(t, () => late.promise);
  const work = ui.requestSuggestion();
  const submit = new Event('submit', { cancelable: true });
  form.dispatchEvent(submit);
  assert.equal(submit.defaultPrevented, false);
  assert.equal(calls[0][1].signal.aborted, true);
  late.resolve(output);
  await work;
  assert.deepEqual(values(), initial);
  assert.equal(nodes['ai-preview'].hidden, true);
});

test('free and trade suggestions have no price and preserve the listing type', async t => {
  for (const type of ['free', 'trade']) {
    await t.test(type, async st => {
      const { ui, form, nodes } = setup(st, async () => ({ ...output, priceCents: null }));
      form.elements.type.value = type;
      await ui.requestSuggestion();
      assert.equal(nodes['ai-price-row'].hidden, true);
      ui.apply();
      assert.equal(form.elements.type.value, type);
      assert.equal(form.elements.price.value, '');
      assert.equal(form.elements.tradeTerms.value, 'another book');
    });
  }
});

test('invalid provider content never becomes applicable', async t => {
  for (const bad of [{ ...output, source: 'basic' }, { ...output, category: 'unknown' },
    { ...output, priceCents: 0 }, { ...output, priceCents: '1800' },
    { ...output, priceCents: null }, { ...output, description: '' }]) {
    const { ui, values, initial, nodes } = setup(t, async () => bad);
    await ui.requestSuggestion();
    ui.apply();
    assert.deepEqual(values(), initial);
    assert.equal(nodes['ai-preview'].hidden, true);
    assert.equal(nodes['apply-ai'].disabled, true);
  }
});

test('fixture content is labeled and suggested HTML is rendered as text', async t => {
  const literal = '<img src=x onerror=alert(1)>';
  const { ui, nodes } = setup(t, async () => ({ ...output, source: 'fixture', description: literal }));
  await ui.requestSuggestion();
  assert.match(nodes['ai-status'].textContent, /Demo fixture only/);
  assert.match(nodes['ai-status'].textContent, /did not call OpenAI/);
  assert.equal(nodes['ai-suggestion'].textContent, literal);
});

test('description excerpts are limited without changing the full manual draft', async t => {
  const { ui, form, calls } = setup(t);
  form.elements.description.value = 'x'.repeat(2000);
  await ui.requestSuggestion();
  assert.equal(JSON.parse(calls[0][1].body).details.length, 1500);
  assert.equal(form.elements.description.value.length, 2000);
});
