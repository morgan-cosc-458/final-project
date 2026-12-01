import { mountNav } from '/nav.mjs';

mountNav('messages');
const params = new URLSearchParams(location.search);
let threadId = Number(params.get('thread'));
const listingId = Number(params.get('listing'));
const threads = document.querySelector('#threads');
const timeline = document.querySelector('#messages');
const composer = document.querySelector('#compose');
const input = document.querySelector('#body');
const status = document.querySelector('#message-status');
let latestMessage = -1;

function element(tag, text, className = '') {
  return Object.assign(document.createElement(tag), { textContent: text, className });
}

async function api(path, data, signal) {
  const response = await fetch(path, data === undefined ? { signal } : {
    signal,
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  });
  if (response.status === 401) {
    location.replace('/');
    throw new Error('Your session expired. Sign in again.');
  }
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error), { status: response.status });
  return result;
}

async function loadThreads(signal) {
  const { conversations } = await api('/api/conversations', undefined, signal);
  threads.replaceChildren();
  if (!conversations.length) {
    threads.textContent = 'No conversations yet. Find an item and message its seller.';
    return;
  }
  for (const thread of conversations) {
    const link = element('a', '', 'thread-link');
    link.href = '/messages.html?thread=' + thread.id;
    if (thread.id === threadId) link.setAttribute('aria-current', 'page');
    link.append(element('strong', thread.listingTitle),
      element('span', thread.participantName + (thread.preview ? ' · ' + thread.preview : '')));
    threads.append(link);
  }
}

function showThread({ conversation, messages }) {
  document.querySelector('#thread-title').textContent = conversation.listingTitle;
  document.querySelector('#thread-person').textContent = conversation.participantName;
  composer.hidden = false;
  const lastId = messages.at(-1)?.id ?? 0;
  if (lastId <= latestMessage) return;
  latestMessage = lastId;
  timeline.replaceChildren();
  if (!messages.length) timeline.append(element('li', 'Start the conversation with a message.'));
  for (const message of messages) {
    const item = element('li', '', message.sentByMe ? 'sent' : '');
    const date = new Date(message.createdAt * 1000);
    const time = element('time', (message.sentByMe ? 'You' : conversation.participantName) +
      ' · ' + date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }));
    time.dateTime = date.toISOString();
    item.append(element('p', message.body), time);
    timeline.append(item);
  }
  timeline.scrollTop = timeline.scrollHeight;
}

async function refresh() {
  const signal = AbortSignal.timeout(8000);
  const pending = [loadThreads(signal)];
  if (threadId) pending.push(api('/api/conversations/' + threadId, undefined, signal).then(showThread));
  const results = await Promise.allSettled(pending);
  const failed = results.find(result => result.status === 'rejected');
  if (failed) throw failed.reason;
}

composer.addEventListener('submit', async event => {
  event.preventDefault();
  const body = input.value.trim();
  if (!body) return;
  const button = composer.querySelector('button');
  button.disabled = true;
  status.textContent = '';
  try {
    showThread(await api('/api/conversations/' + threadId + '/messages', { body }));
    if (input.value.trim() === body) input.value = '';
  } catch (error) {
    status.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

let contactAttempted = false;
let pollError = '';

async function poll() {
  try {
    if (document.hidden || composer.querySelector('button').disabled) return;
    if (listingId && !threadId && !contactAttempted) {
      const { conversation } = await api('/api/listings/' + listingId + '/contact', {}, AbortSignal.timeout(8000));
      threadId = conversation.id;
      history.replaceState(null, '', '/messages.html?thread=' + threadId);
    }
    await refresh();
    if (pollError && status.textContent === pollError) status.textContent = '';
    pollError = '';
  } catch (error) {
    if (listingId && !threadId && [400, 404].includes(error.status)) {
      contactAttempted = true;
      status.textContent = error.message;
      return;
    }
    pollError = error.status ? error.message : 'Messages could not load. Retrying…';
    status.textContent = pollError;
  } finally {
    setTimeout(poll, 5000);
  }
}

poll();
