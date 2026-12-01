import { marketplaceBrand } from '/nav.mjs';

document.querySelector('#auth-header').append(marketplaceBrand('/'));

const request = document.querySelector('#request');
const verify = document.querySelector('#verify');
const logout = document.querySelector('#logout');
const message = document.querySelector('#message');
const email = document.querySelector('#email');
const code = document.querySelector('#code');
const useExistingCode = document.querySelector('#use-existing-code');
let requestedEmail;

async function api(path, body) {
  const response = await fetch(path, body === undefined ? undefined : {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

function showSession(verified) {
  request.hidden = verified;
  request.querySelector('button').textContent = 'Send sign-in code';
  email.readOnly = false;
  useExistingCode.hidden = false;
  verify.hidden = true;
  logout.hidden = !verified;
  document.querySelector('#browse').hidden = !verified;
  message.textContent = verified ? 'Your Morgan email is verified.' : '';
}

function submit(form, handler) {
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = form.querySelector('button');
    button.disabled = true;
    try {
      await handler();
    } catch (error) {
      message.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });
}

function showCodeForm(address) {
  requestedEmail = address;
  request.querySelector('button').textContent = 'Resend code';
  email.readOnly = true;
  useExistingCode.hidden = true;
  verify.hidden = false;
  message.textContent = 'Enter the six-digit code from your Morgan inbox.';
  code.value = '';
  code.focus();
}

submit(request, async () => {
  const address = email.value;
  await api('/api/auth/request-code', { email: address });
  showCodeForm(address);
});

useExistingCode.addEventListener('click', () => {
  if (email.reportValidity()) showCodeForm(email.value);
});

submit(verify, async () => {
  await api('/api/auth/verify-code', { email: requestedEmail, code: code.value });
  location.replace('/marketplace.html');
});

document.querySelector('#change-email').addEventListener('click', () => {
  requestedEmail = undefined;
  showSession(false);
  email.focus();
});

logout.addEventListener('click', async () => {
  try {
    await api('/api/auth/logout', {});
    showSession(false);
  } catch (error) {
    message.textContent = error.message;
  }
});

api('/api/session').then(({ verified }) => showSession(verified)).catch(() => {
  message.textContent = 'Account status is unavailable. Refresh the page to retry.';
});
