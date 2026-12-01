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

async function api(path, data) {
  const response = await fetch(path, data === undefined ? {} : {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  });
  if (response.status === 401) location.replace('/');
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

async function loadThreads() {
  const { conversations } = await api('/api/conversations');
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
  const pending = [loadThreads()];
  if (threadId) pending.push(api('/api/conversations/' + threadId).then(showThread));
  await Promise.all(pending);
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
    await loadThreads();
  } catch (error) {
    status.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

try {
  if (listingId && !threadId) {
    const { conversation } = await api('/api/conversations', { listingId });
    threadId = conversation.id;
    history.replaceState(null, '', '/messages.html?thread=' + threadId);
  }
  await refresh();
  async function poll() {
    try {
      if (!document.hidden && !composer.querySelector('button').disabled) await refresh();
    } catch (error) {
      status.textContent = error.message;
    } finally {
      setTimeout(poll, 5000);
    }
  }
  setTimeout(poll, 5000);
} catch (error) {
  status.textContent = error.message;
  await loadThreads().catch(() => {});
}
