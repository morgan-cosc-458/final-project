import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { createApp } from '../server.mjs';
import { openDatabase } from '../server/db.mjs';

// Every provider response in this file is deterministic test data, not live AI.
const draft = { title: 'Used textbook', details: 'Has notes in the margins.', condition: 'good', type: 'sale' };
const goodSuggestion = { description: 'Used textbook with notes in the margins.', category: 'textbooks', priceCents: 2500 };
const providerEnv = { OPENAI_API_KEY: 'fixture-value', OPENAI_MODEL: 'fixture-model' };

function providerBody(suggestion = goodSuggestion) {
  return {
    status: 'completed',
    output: [{ type: 'message', role: 'assistant', status: 'completed',
      content: [{ type: 'output_text', text: JSON.stringify(suggestion) }] }]
  };
}

async function start(t, ai, emails = ['ai-test@morgan.edu']) {
  const db = openDatabase(':memory:');
  const tokens = emails.map((email, index) => {
    const token = (index + 1).toString(16).padStart(64, '0');
    const user = db.prepare('INSERT INTO users(email, verified_at) VALUES (?, unixepoch()) RETURNING id').get(email);
    db.prepare('INSERT INTO sessions VALUES (?, ?, unixepoch() + 3600)')
      .run(createHash('sha256').update(token).digest('hex'), user.id);
    return token;
  });
  const app = createApp({ db, secret: 'fixture', ai }).listen(0, '127.0.0.1');
  await once(app, 'listening');
  t.after(async () => {
    await new Promise(resolve => app.close(resolve));
    db.close();
  });
  const url = 'http://127.0.0.1:' + app.address().port + '/api/ai/suggest';
  const request = (body, user = 0, headers = {}) => fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(user >= 0 ? { cookie: 'bear_session=' + tokens[user] } : {}), ...headers },
    body: JSON.stringify(body)
  });
  return Object.assign(request, { db, url, tokens });
}

test('AI rejects missing, expired, malformed-email, and cross-origin sessions before a provider call', async t => {
  let calls = 0;
  const request = await start(t, { env: providerEnv, fetchImpl: async () => { calls++; return Response.json(providerBody()); } },
    ['ai-test@morgan.edu', 'not-a-student@other@morgan.edu']);
  assert.equal((await request(draft, -1)).status, 401);
  assert.equal((await request(draft, 1)).status, 401);
  assert.equal((await request(draft, 0, { Origin: 'https://other.example' })).status, 403);
  request.db.prepare('UPDATE sessions SET expires_at = 0').run();
  assert.equal((await request(draft)).status, 401);
  assert.equal(calls, 0);
});

test('AI validates fields and the 8 KiB body limit before spending provider requests', async t => {
  let calls = 0;
  const request = await start(t, { env: providerEnv, fetchImpl: async () => { calls++; return Response.json(providerBody()); } });
  const invalid = [null, [], {}, { ...draft, title: ' ' }, { ...draft, title: 'a'.repeat(101) },
    { ...draft, details: 123 }, { ...draft, details: 'a'.repeat(1501) },
    { ...draft, condition: '' }, { ...draft, condition: 'damaged' }, { ...draft, type: 'auction' },
    { title: 'Textbook', details: '' }, { title: 'Textbook', description: '', type: 'sale', condition: 'good' },
    { title: 'Textbook', description: '', category: 'invalid' }];
  for (const body of invalid) assert.equal((await request(body)).status, 400, JSON.stringify(body));
  assert.equal((await request({ ...draft, ignored: 'a'.repeat(8300) })).status, 413);
  const malformed = await fetch(request.url, { method: 'POST', headers: {
    'Content-Type': 'application/json', cookie: 'bear_session=' + request.tokens[0]
  }, body: '{' });
  assert.equal(malformed.status, 400);
  assert.equal(calls, 0);
  // UTF-8 notes within the character contract are not incorrectly rejected by
  // the byte limit (1,500 CJK characters take 4,500 bytes).
  assert.equal((await request({ ...draft, details: '書'.repeat(1500) })).status, 200);
  assert.equal(calls, 1);
});

test('AI makes one server-side Responses call with strict structured output and leaves listings unsaved', async t => {
  const calls = [];
  const request = await start(t, { env: providerEnv, fetchImpl: async (url, options) => {
    calls.push({ url, options });
    return Response.json(providerBody());
  } });
  const response = await request(draft);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    ...goodSuggestion, source: 'openai',
    suggestion: { title: draft.title, ...goodSuggestion, condition: 'good', recommendations: [] }
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.openai.com/v1/responses');
  assert.equal(calls[0].options.method, 'POST');
  assert.equal(calls[0].options.headers.Authorization, 'Bearer fixture-value');
  const payload = JSON.parse(calls[0].options.body);
  assert.equal(payload.model, 'fixture-model');
  assert.equal(Object.hasOwn(payload, 'reasoning'), false);
  assert.equal(payload.store, false);
  assert.equal(payload.max_output_tokens, 900);
  assert.equal(payload.text.format.type, 'json_schema');
  assert.equal(payload.text.format.strict, true);
  assert.equal(payload.text.format.schema.additionalProperties, false);
  assert.deepEqual(payload.text.format.schema.required, ['description', 'category', 'priceCents']);
  assert.deepEqual(JSON.parse(payload.input[0].content), draft);
  assert.match(payload.instructions, /estimate/i);
  assert.equal(request.db.prepare('SELECT count(*) AS count FROM listings').get().count, 0);
});

test('AI sends item fields only and redacts common contact patterns in input and output', async t => {
  let payload;
  const request = await start(t, { env: providerEnv, fetchImpl: async (_url, options) => {
    payload = JSON.parse(options.body);
    return Response.json(providerBody({ ...goodSuggestion, description: 'Textbook. Email fictional@example.test or call 410-555-0199.' }));
  } });
  const response = await request({ ...draft, details: 'Has notes. Contact fictional@example.test at 410-555-0199.',
    accountId: 'PRIVATE_ID', email: 'PRIVATE_EMAIL', photo: { base64: 'PRIVATE_PHOTO' }, pickupArea: 'PRIVATE_PICKUP' });
  assert.equal(response.status, 200);
  assert.deepEqual(Object.keys(JSON.parse(payload.input[0].content)).sort(), ['condition', 'details', 'title', 'type']);
  assert.match(payload.input[0].content, /email removed/);
  assert.match(payload.input[0].content, /number removed/);
  assert.doesNotMatch(JSON.stringify(payload), /fictional@|410-555-0199|PRIVATE_|ai-test@morgan.edu|fixture-value/);
  const result = await response.json();
  assert.doesNotMatch(result.description, /fictional@|410-555-0199/);
});

test('free and trade suggestions require null prices in the schema and result', async t => {
  for (const type of ['free', 'trade']) await t.test(type, async t => {
    let payload;
    const request = await start(t, { env: providerEnv, fetchImpl: async (_url, options) => {
      payload = JSON.parse(options.body);
      return Response.json(providerBody({ ...goodSuggestion, priceCents: null }));
    } });
    const response = await request({ ...draft, type });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).priceCents, null);
    assert.deepEqual(payload.text.format.schema.properties.priceCents, { type: 'null' });
    assert.equal(JSON.parse(payload.input[0].content).type, type);
  });
});

test('legacy description requests keep their response envelope without inventing title or condition', async t => {
  let input;
  const request = await start(t, { env: providerEnv, fetchImpl: async (_url, options) => {
    input = JSON.parse(JSON.parse(options.body).input[0].content);
    return Response.json(providerBody());
  } });
  const response = await request({ title: 'original title', description: 'Has notes.', category: 'textbooks' });
  assert.equal(response.status, 200);
  assert.deepEqual(input, { title: 'original title', details: 'Has notes.', condition: null, type: 'sale', category: 'textbooks' });
  const result = await response.json();
  assert.equal(result.suggestion.title, 'original title');
  assert.equal(result.suggestion.condition, null);
  assert.deepEqual(result.suggestion.recommendations, []);
  assert.equal(result.suggestion.description, result.description);
});

test('AI rejects invalid structured content rather than returning a basic fallback', async t => {
  const invalid = [
    ['unknown category', { ...goodSuggestion, category: 'cars' }],
    ['empty description', { ...goodSuggestion, description: ' ' }],
    ['long description', { ...goodSuggestion, description: 'x'.repeat(2001) }],
    ['extra field', { ...goodSuggestion, condition: 'new' }],
    ['missing field', { description: 'Book', category: 'textbooks' }],
    ['string price', { ...goodSuggestion, priceCents: '2500' }],
    ['zero price', { ...goodSuggestion, priceCents: 0 }],
    ['negative price', { ...goodSuggestion, priceCents: -1 }],
    ['fractional price', { ...goodSuggestion, priceCents: 20.5 }],
    ['unsafe integer', { ...goodSuggestion, priceCents: Number.MAX_SAFE_INTEGER + 1 }],
    ['null sale price', { ...goodSuggestion, priceCents: null }],
    ['array', [goodSuggestion]]
  ];
  for (const [name, suggestion] of invalid) await t.test(name, async t => {
    const request = await start(t, { env: providerEnv, fetchImpl: async () => Response.json(providerBody(suggestion)) });
    const response = await request(draft);
    assert.equal(response.status, 503);
    assert.deepEqual(Object.keys(await response.json()), ['error']);
  });
  for (const type of ['free', 'trade']) await t.test('non-null ' + type + ' price', async t => {
    const request = await start(t, { env: providerEnv, fetchImpl: async () => Response.json(providerBody()) });
    assert.equal((await request({ ...draft, type })).status, 503);
  });
});

test('AI rejects incomplete, refused, missing, and malformed provider responses', async t => {
  const responses = [
    ['incomplete', () => Response.json({ ...providerBody(), status: 'incomplete' })],
    ['error', () => Response.json({ ...providerBody(), error: { message: 'PRIVATE_PROVIDER_ERROR' } })],
    ['no output', () => Response.json({ status: 'completed', output: [] })],
    ['refusal', () => Response.json({ status: 'completed', output: [{ type: 'message', role: 'assistant', status: 'completed',
      content: [{ type: 'refusal', refusal: 'Cannot help.' }] }] })],
    ['malformed JSON text', () => Response.json({ status: 'completed', output: [{ type: 'message', role: 'assistant', status: 'completed',
      content: [{ type: 'output_text', text: '{' }] }] })],
    ['malformed HTTP JSON', () => new Response('{', { headers: { 'Content-Type': 'application/json' } })]
  ];
  for (const [name, result] of responses) await t.test(name, async t => {
    const request = await start(t, { env: providerEnv, fetchImpl: async () => result() });
    const response = await request(draft);
    assert.equal(response.status, 503);
    const body = await response.json();
    assert.deepEqual(Object.keys(body), ['error']);
    assert.doesNotMatch(body.error, /PRIVATE_PROVIDER_ERROR|fixture-value/);
  });
});

test('missing credentials return 503 without a provider call, including production mock configuration', async t => {
  for (const env of [{}, { OPENAI_API_KEY: ' ' }, { AI_MOCK: '1', NODE_ENV: 'production' }]) await t.test(JSON.stringify(env), async t => {
    let calls = 0;
    const request = await start(t, { env, fetchImpl: async () => { calls++; return Response.json(providerBody()); } });
    const response = await request(draft);
    assert.equal(response.status, 503);
    assert.match((await response.json()).error, /manually/);
    assert.equal(calls, 0);
  });
});

test('provider HTTP and network failures return 503 without retries or internal error leakage', async t => {
  for (const failure of [429, 500, 'network']) await t.test(String(failure), async t => {
    let calls = 0;
    const request = await start(t, { env: providerEnv, fetchImpl: async () => {
      calls++;
      if (failure === 'network') throw new Error('PRIVATE_PROVIDER_ERROR');
      return new Response('PRIVATE_PROVIDER_ERROR', { status: failure });
    } });
    const response = await request(draft);
    assert.equal(response.status, 503);
    assert.doesNotMatch((await response.json()).error, /PRIVATE_PROVIDER_ERROR|fixture-value/);
    assert.equal(calls, 1);
  });
});

test('the timeout bounds a provider that never returns headers and aborts its request', { timeout: 3000 }, async t => {
  let signal;
  let calls = 0;
  const request = await start(t, { env: providerEnv, timeoutMs: 20, fetchImpl: async (_url, options) => {
    calls++;
    signal = options.signal;
    return new Promise(() => {});
  } });
  const response = await request(draft);
  assert.equal(response.status, 503);
  assert.match((await response.json()).error, /timed out/);
  assert.equal(signal.aborted, true);
  assert.equal(calls, 1);
});

test('the timeout also bounds and cancels a stalled provider response body', { timeout: 3000 }, async t => {
  let canceled = false;
  const request = await start(t, { env: providerEnv, timeoutMs: 20, fetchImpl: async () => new Response(new ReadableStream({
    start(controller) { controller.enqueue(new TextEncoder().encode('{')); },
    cancel() { canceled = true; }
  }), { headers: { 'Content-Type': 'application/json' } }) });
  const response = await request(draft);
  assert.equal(response.status, 503);
  assert.match((await response.json()).error, /timed out/);
  assert.equal(canceled, true);
});

test('provider body limits reject oversized declared and streamed responses', async t => {
  const cases = [
    ['declared', () => new Response('{}', { headers: { 'Content-Length': '32769' } })],
    ['streamed', () => Response.json({ ...providerBody(), padding: 'x'.repeat(32769) })],
    ['UTF-8 bytes', () => Response.json({ ...providerBody(), padding: '😀'.repeat(8500) })]
  ];
  for (const [name, makeResponse] of cases) await t.test(name, async t => {
    const request = await start(t, { env: providerEnv, fetchImpl: async () => makeResponse() });
    assert.equal((await request(draft)).status, 503);
  });
});

test('local mock results are labeled fixtures and never call the provider', async t => {
  let calls = 0;
  const request = await start(t, { env: { AI_MOCK: '1' }, fetchImpl: async () => { calls++; return Response.json(providerBody()); } });
  const sale = await (await request(draft)).json();
  assert.equal(sale.source, 'fixture');
  assert.equal(sale.priceCents, 2500);
  assert.equal(sale.category, 'textbooks');
  assert.equal((await (await request({ ...draft, type: 'free' })).json()).priceCents, null);
  assert.equal(calls, 0);
});

test('production ignores fixture mode and an API key alone uses the default model', async t => {
  let calls = 0;
  let payload;
  const request = await start(t, { env: { OPENAI_API_KEY: 'fixture-value', AI_MOCK: '1', NODE_ENV: 'production' },
    fetchImpl: async (_url, options) => { calls++; payload = JSON.parse(options.body); return Response.json(providerBody()); } });
  const response = await request(draft);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).source, 'openai');
  assert.equal(payload.model, 'gpt-6.1-terra');
  assert.deepEqual(payload.reasoning, { effort: 'none' });
  assert.equal(payload.max_output_tokens, 900);
  assert.equal(calls, 1);
});

test('the per-account request budget resets after one minute', async t => {
  let time = 0;
  const request = await start(t, { env: { AI_MOCK: '1' }, clock: () => time }, ['one@morgan.edu', 'two@morgan.edu']);
  for (let n = 0; n < 5; n++) assert.equal((await request(draft)).status, 200);
  assert.equal((await request(draft)).status, 429);
  assert.equal((await request(draft, 1)).status, 200);
  time += 60_000;
  assert.equal((await request(draft)).status, 200);
});

test('the app-wide budget stops a 31st request across different verified accounts', async t => {
  let time = 0;
  const request = await start(t, { env: { AI_MOCK: '1' }, clock: () => time },
    Array.from({ length: 7 }, (_, n) => `user${n}@morgan.edu`));
  for (let user = 0; user < 6; user++) {
    for (let n = 0; n < 5; n++) assert.equal((await request(draft, user)).status, 200);
  }
  assert.equal((await request(draft, 6)).status, 429);
  time += 60_000;
  assert.equal((await request(draft, 6)).status, 200);
});
