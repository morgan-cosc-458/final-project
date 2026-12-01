import { mountNav } from '/nav.mjs';
import { avatar } from '/avatar.mjs';

mountNav('messages');
const params = new URLSearchParams(location.search);
let threadId = Number(params.get('thread'));
const listingId = Number(params.get('listing'));
const inbox = document.querySelector('#inbox');
const threads = document.querySelector('#threads');
const search = document.querySelector('#thread-search');
const timeline = document.querySelector('#messages');
const composer = document.querySelector('#compose');
const input = document.querySelector('#body');
const send = composer.querySelector('button');
const status = document.querySelector('#message-status');
const jump = document.querySelector('#jump-latest');
const timeFormat = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const dayFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
let conversations = [];
let latestMessage = -1;
let lastMarked = 0;
let headerKey;
let listKey;
let loading = false;
let marking = false;
let contactAttempted = false;
let pollError = '';

function element(tag, text, className = '') {
  return Object.assign(document.createElement(tag), { textContent: text, className });
}

async function api(path, data) {
  const signal = AbortSignal.timeout(10000);
  const response = await fetch(path, data === undefined ? { signal } : {
    signal, method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data)
  });
  if (response.status === 401) location.replace('/');
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error), { status: response.status });
  return result;
}

function threadAvatar(thread) {
  const src = thread.hasAvatar ? '/api/conversations/' + thread.id + '/avatar' : null;
  return avatar(thread.participantName, src);
}

function renderThreads() {
  const filter = search.value.trim().toLowerCase();
  const visible = conversations.filter(thread =>
    (thread.participantName + ' ' + thread.listingTitle + ' ' + (thread.preview || '')).toLowerCase().includes(filter));
  const key = JSON.stringify([filter, threadId, visible]);
  if (key === listKey) return;
  listKey = key;
  const focusedUrl = threads.contains(document.activeElement) ? document.activeElement.href : undefined;
  const scroll = threads.scrollTop;
  threads.replaceChildren();
  if (!visible.length) {
    threads.append(element('p', filter ? 'No matching conversations.' :
      'No conversations yet. Open a listing and choose Message seller.', 'thread-empty'));
    return;
  }
  for (const thread of visible) {
    const link = element('a', '', 'thread-link');
    link.href = '/messages.html?thread=' + thread.id;
    if (thread.id === threadId) link.setAttribute('aria-current', 'page');
    if (thread.unread) link.setAttribute('aria-label', 'Unread: ' + thread.participantName + ', ' + thread.listingTitle);
    const preview = element('span', thread.listingTitle + (thread.preview ? ' · ' + thread.preview : ''));
    const snippet = element('div', '', 'thread-snippet');
    snippet.append(element('strong', thread.participantName));
    if (thread.lastMessageAt) snippet.append(element('time', dayFormat.format(thread.lastMessageAt * 1000)));
    snippet.append(preview);
    if (thread.unread) snippet.append(element('i', '', 'unread-dot'));
    link.append(threadAvatar(thread), snippet);
    threads.append(link);
  }
  threads.scrollTop = scroll;
  if (focusedUrl) [...threads.querySelectorAll('a')].find(link => link.href === focusedUrl)?.focus();
}

function nearBottom() {
  return timeline.scrollHeight - timeline.clientHeight - timeline.scrollTop < 32;
}

async function markRead() {
  if (marking || document.hidden || !nearBottom() || latestMessage <= lastMarked || !threadId) return;
  const messageId = latestMessage;
  marking = true;
  try {
    await api('/api/conversations/' + threadId + '/read', { messageId });
    lastMarked = messageId;
    conversations = conversations.map(thread => thread.id === threadId ? { ...thread, unread: false } : thread);
    renderThreads();
  } catch {
    // A later refresh can retry the read marker without interrupting the conversation.
  } finally { marking = false; }
}

function scrollToLatest() {
  timeline.scrollTop = timeline.scrollHeight;
  jump.hidden = true;
  void markRead();
}

function renderHeader(conversation) {
  const key = JSON.stringify(conversation);
  if (key === headerKey) return;
  headerKey = key;
  document.querySelector('#thread-title').textContent = conversation.listingTitle;
  document.querySelector('#thread-person').textContent = conversation.participantName;
  document.querySelector('#thread-avatar').replaceChildren(threadAvatar(conversation));
  const profile = document.querySelector('#thread-profile');
  profile.hidden = !conversation.participantBio;
  document.querySelector('#thread-bio').textContent = conversation.participantBio || '';
  const listing = document.querySelector('#thread-listing');
  listing.hidden = !conversation.listingId;
  if (conversation.listingId) listing.href = '/item.html?id=' + conversation.listingId;
}

function showThread({ conversation, messages }, follow = false) {
  inbox.classList.add('thread-open');
  renderHeader(conversation);
  composer.hidden = false;
  const lastId = messages.at(-1)?.id ?? 0;
  if (lastId <= latestMessage) return;
  const shouldFollow = follow || latestMessage < 0 || nearBottom();
  const previousScroll = timeline.scrollTop;
  latestMessage = lastId;
  timeline.replaceChildren();
  if (!messages.length) timeline.append(element('li', 'Start the conversation with a message.', 'chat-empty'));
  let previousDay;
  for (const message of messages) {
    const date = new Date(message.createdAt * 1000);
    const day = dayFormat.format(date);
    if (day !== previousDay) timeline.append(element('li', day, 'chat-day'));
    previousDay = day;
    const item = element('li', '', message.sentByMe ? 'message sent' : 'message');
    const time = element('time', (message.sentByMe ? 'You' : conversation.participantName) + ' · ' + timeFormat.format(date));
    time.dateTime = date.toISOString();
    item.append(element('p', message.body), time);
    timeline.append(item);
  }
  if (shouldFollow) scrollToLatest();
  else {
    timeline.scrollTop = previousScroll;
    jump.hidden = false;
  }
}

async function refresh() {
  if (loading || document.hidden || send.disabled) return;
  loading = true;
  try {
    if (listingId && !threadId && !contactAttempted) {
      try {
        const { conversation } = await api('/api/listings/' + listingId + '/contact', {});
        threadId = conversation.id;
        history.replaceState(null, '', '/messages.html?thread=' + threadId);
      } catch (error) {
        if (![400, 404].includes(error.status)) throw error;
        contactAttempted = true;
        status.textContent = error.message;
      }
    }
    ({ conversations } = await api('/api/conversations'));
    renderThreads();
    if (threadId) {
      showThread(await api('/api/conversations/' + threadId));
      void markRead();
    }
    if (status.textContent === pollError) status.textContent = '';
    pollError = '';
  } catch (error) {
    pollError = error.status ? error.message : 'Messages could not load. Retrying…';
    status.textContent = pollError;
  } finally { loading = false; }
}

composer.addEventListener('submit', async event => {
  event.preventDefault();
  const body = input.value.trim();
  if (!body || send.disabled) return;
  send.disabled = true;
  status.textContent = '';
  try {
    showThread(await api('/api/conversations/' + threadId + '/messages', { body }), true);
    if (input.value.trim() === body) input.value = '';
    input.focus();
  } catch (error) {
    status.textContent = error.status ? error.message : 'Could not send your message. Try again.';
  } finally {
    send.disabled = false;
    void refresh();
  }
});

search.addEventListener('input', renderThreads);
jump.addEventListener('click', scrollToLatest);
timeline.addEventListener('scroll', () => {
  if (nearBottom()) {
    jump.hidden = true;
    void markRead();
  }
});
document.addEventListener('visibilitychange', refresh);
void refresh();
setInterval(refresh, 5000);
