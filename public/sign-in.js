import { marketplaceBrand } from '/nav.mjs';

document.querySelector('#auth-header').append(marketplaceBrand('/'));
const form = document.querySelector('#credentials');
const password = document.querySelector('#password');
const submit = document.querySelector('#submit-auth');
const toggle = document.querySelector('#switch-auth');
const message = document.querySelector('#message');
let creating = false;

toggle.addEventListener('click', () => {
  creating = !creating;
  document.querySelector('#auth-title').textContent = creating ? 'Create account' : 'Sign in';
  document.querySelector('#intro').textContent = creating
    ? 'Create an account to buy, sell, or trade.' : 'Sign in to browse and post listings.';
  document.querySelector('#password-hint').hidden = !creating;
  submit.textContent = creating ? 'Create account' : 'Sign in';
  toggle.textContent = creating ? 'Already have an account? Sign in' : 'Create account';
  password.autocomplete = creating ? 'new-password' : 'current-password';
  password.minLength = creating ? 12 : 0;
  password.value = '';
  message.textContent = '';
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  submit.disabled = true;
  toggle.disabled = true;
  message.textContent = '';
  try {
    const response = await fetch(creating ? '/api/auth/register' : '/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: form.elements.email.value, password: password.value })
    });
    if (!response.ok) throw new Error((await response.json()).error);
    location.replace('/marketplace.html');
  } catch (error) {
    message.textContent = error.message;
  } finally {
    submit.disabled = false;
    toggle.disabled = false;
  }
});

fetch('/api/session').then(response => response.json()).then(session => {
  if (session.verified) location.replace('/marketplace.html');
}).catch(() => {});
