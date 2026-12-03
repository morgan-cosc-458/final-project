import { mountNav } from '/nav.mjs';
import { avatar } from '/avatar.mjs';

mountNav('account');
const form = document.querySelector('#profile-form');
const passwordForm = document.querySelector('#legacy-password-form');
const name = document.querySelector('#profile-name');
const bio = document.querySelector('#profile-bio');
const email = document.querySelector('#profile-email');
const file = document.querySelector('#profile-photo');
const remove = document.querySelector('#remove-photo');
const status = document.querySelector('#account-status');
const preview = document.querySelector('#profile-avatar');
let savedPhoto;
let previewUrl;
let removePhoto = false;
let photoVersion = 0;

function announce(text, error = false) {
  status.textContent = text;
  status.toggleAttribute('data-error', error);
}

function renderPhoto() {
  const source = previewUrl || (!removePhoto && savedPhoto ? savedPhoto + '?v=' + photoVersion : null);
  preview.replaceChildren(avatar(name.value, source));
  remove.hidden = !source;
}

function clearSelection() {
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = undefined;
  file.value = '';
}

function countBio() {
  document.querySelector('#bio-count').textContent = bio.value.length + ' / 300';
}

function populate(profile) {
  name.value = profile.name;
  bio.value = profile.bio;
  email.value = profile.email;
  savedPhoto = profile.photoUrl;
  passwordForm.hidden = profile.hasPassword;
  countBio();
  renderPhoto();
}

async function request(options) {
  const response = await fetch('/api/account', options);
  if (response.status === 401) location.replace('/');
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data.profile;
}

file.addEventListener('change', () => {
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = undefined;
  const image = file.files[0];
  if (image && (image.size > 1_048_576 || !['image/jpeg', 'image/png', 'image/webp'].includes(image.type))) {
    file.value = '';
    announce('Choose a JPEG, PNG, or WebP photo up to 1 MB.', true);
  } else if (image) {
    removePhoto = false;
    previewUrl = URL.createObjectURL(image);
    announce('');
  }
  renderPhoto();
});

remove.addEventListener('click', () => {
  clearSelection();
  removePhoto = true;
  renderPhoto();
});

name.addEventListener('input', renderPhoto);
bio.addEventListener('input', countBio);

function readPhoto(image) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ mime: image.type, base64: String(reader.result).split(',')[1] });
    reader.onerror = () => reject(new Error('Could not read your profile photo.'));
    reader.readAsDataURL(image);
  });
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  const controls = [...form.elements].filter(element => !element.disabled);
  controls.forEach(element => { element.disabled = true; });
  announce('Saving profile…');
  try {
    const body = { name: name.value, bio: bio.value };
    if (file.files[0]) body.photo = await readPhoto(file.files[0]);
    else if (removePhoto) body.photo = null;
    const profile = await request({
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    clearSelection();
    removePhoto = false;
    photoVersion++;
    populate(profile);
    announce('Profile saved.');
  } catch (error) {
    announce(error.message || 'Could not save your profile.', true);
  } finally {
    controls.forEach(element => { element.disabled = false; });
  }
});

request().then(profile => {
  populate(profile);
  form.hidden = false;
  announce('');
}).catch(error => announce(error.message || 'Could not load your profile.', true));

passwordForm.addEventListener('submit', async event => {
  event.preventDefault();
  const password = document.querySelector('#legacy-password');
  const submit = passwordForm.querySelector('button');
  const result = document.querySelector('#legacy-password-status');
  submit.disabled = true;
  try {
    const response = await fetch('/api/auth/set-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: password.value })
    });
    if (!response.ok) throw new Error((await response.json()).error);
    passwordForm.reset();
    passwordForm.hidden = true;
    announce('Your password has been saved.');
  } catch (error) {
    result.textContent = error.message;
  } finally {
    submit.disabled = false;
  }
});
