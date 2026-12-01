export function avatar(name, src, className = '') {
  const shell = document.createElement('span');
  shell.className = ['avatar', className].filter(Boolean).join(' ');
  shell.setAttribute('aria-hidden', 'true');
  shell.textContent = (name || 'Bear').trim().split(/\s+/).slice(0, 2)
    .map(word => Array.from(word)[0]?.toUpperCase()).join('');
  if (src) {
    const image = Object.assign(document.createElement('img'), { alt: '', src });
    image.addEventListener('error', () => image.remove(), { once: true });
    shell.append(image);
  }
  return shell;
}
