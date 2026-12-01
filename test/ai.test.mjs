import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { createApp } from '../server.mjs';
import { openDatabase } from '../server/db.mjs';

const draft = { title: 'used textbook', description: 'has notes', condition: 'good' };
const providerEnv = { OPENAI_API_KEY: 'fixture-value', OPENAI_MODEL: 'fixture-model' };

async function start(t, ai) {
  const db = openDatabase(':memory:');
  const token = 'a'.repeat(64);
  db.prepare('INSERT INTO users(email, verified_at) VALUES (?, unixepoch())').run('ai-test@morgan.edu');
  db.prepare('INSERT INTO sessions VALUES (?, 1, unixepoch() + 3600)')
    .run(createHash('sha256').update(token).digest('hex'));
  const app = createApp({ db, secret: 'fixture', ai }).listen(0, '127.0.0.1');
  await once(app, 'listening');
  t.after(async () => {
    await new Promise(resolve => app.close(resolve));
    db.close();
  });
  return (body, authenticate = true) => fetch('http://127.0.0.1:' + app.address().port + '/api/ai/suggest', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(authenticate ? { cookie: 'bear_session=' + token } : {}) },
    body: JSON.stringify(body)
  });
}

test('AI requires authentication and validates payload size and fields', async t => {
  const suggest = await start(t, { env: { AI_MOCK: '1' } });
  assert.equal((await suggest(draft, false)).status, 401);
  assert.equal((await suggest({ title: '', description: '' })).status, 400);
  assert.equal((await suggest({ ...draft, condition: 'made-up' })).status, 400);
  assert.equal((await suggest({ ...draft, description: 'a'.repeat(4100) })).status, 413);
});

test('AI mock suggests draft fields and the request budget resets', async t => {
  let time = 0;
  const suggest = await start(t, { env: { AI_MOCK: '1' }, clock: () => time });
  const result = await (await suggest(draft)).json();
  assert.equal(result.suggestion.title, 'Used textbook');
  assert.equal(result.suggestion.condition, 'good');
  assert.equal(result.suggestion.category, 'textbooks');
  assert.ok(result.suggestion.recommendations.length);
  for (let i = 0; i < 4; i += 1) assert.equal((await suggest(draft)).status, 200);
  assert.equal((await suggest(draft)).status, 429);
  time += 60_000;
  assert.equal((await suggest(draft)).status, 200);
});

test('AI sends only curated draft fields and validates provider output', async t => {
  let payload;
  const suggestion = {
    title: 'Used textbook', description: 'Has notes.', category: 'textbooks', condition: 'good',
    recommendations: ['Mention the edition if known.']
  };
  const suggest = await start(t, {
    env: providerEnv,
    fetchImpl: async (_url, options) => {
      payload = JSON.parse(options.body);
      const result = payload.messages[1].content.includes('malformed')
        ? { ...suggestion, category: 'invalid' } : suggestion;
      return Response.json({ choices: [{ message: { content: JSON.stringify(result) } }] });
    }
  });
  const result = await suggest({ ...draft, description: 'has notes contact test@example.test', accountId: 'unused' });
  assert.deepEqual(await result.json(), { suggestion });
  assert.equal(payload.store, false);
  assert.match(payload.messages[1].content, /email removed/);
  assert.doesNotMatch(payload.messages[1].content, /example\.test|unused|accountId/);
  assert.equal((await (await suggest({ ...draft, title: 'malformed' })).json()).source, 'basic');
});

test('AI handles missing configuration, provider failures and provider timeout', async t => {
  const disabled = await start(t, { env: { AI_MOCK: '1', NODE_ENV: 'production' } });
  const failed = await start(t, { env: providerEnv, fetchImpl: async () => new Response('', { status: 503 }) });
  const timedOut = await start(t, {
    env: providerEnv,
    timeoutMs: 5,
    fetchImpl: async (_url, { signal }) => {
      await once(signal, 'abort');
      throw signal.reason;
    }
  });
  for (const request of [disabled, failed, timedOut]) {
    const response = await request(draft);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).source, 'basic');
  }
});

test('AI suppresses a provider condition when the seller selected none', async t => {
  const suggest = await start(t, {
    env: providerEnv,
    fetchImpl: async () => Response.json({ choices: [{ message: { content: JSON.stringify({
      title: 'Textbook', description: 'Textbook for sale.', category: 'textbooks', condition: 'like-new',
      recommendations: ['Describe observable wear.']
    }) } }] })
  });
  const response = await suggest({ title: 'Textbook', description: '' });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).suggestion.condition, null);
});

test('an API key alone enables the provider with the default model', async t => {
  let model;
  const suggest = await start(t, {
    env: { OPENAI_API_KEY: 'fixture-value' },
    fetchImpl: async (_url, options) => {
      model = JSON.parse(options.body).model;
      return Response.json({ choices: [{ message: { content: JSON.stringify({
        title: 'Used textbook', description: 'Has notes.', category: 'textbooks',
        condition: 'good', recommendations: []
      }) } }] });
    }
  });
  const response = await suggest(draft);
  assert.equal(response.status, 200);
  assert.equal(model, 'gpt-4o-mini');
  assert.equal((await response.json()).source, undefined);
});
