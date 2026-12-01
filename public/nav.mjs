// Shared site navigation for signed-in pages.
// Usage on any page: <header class="site-header" id="site-header"></header>
//   import { mountNav } from '/nav.mjs'; mountNav('sell');
// Active keys: browse, free, mine, sell (any other value highlights nothing).

const svgNS = 'http://www.w3.org/2000/svg';

const iconPaths = {
  home: ['M3 10.5 12 3l9 7.5V21h-6v-6H9v6H3z'],
  message: ['M4 4h16v13H9l-5 4z', 'M8 9h8', 'M8 12h5'],
  gift: ['M4 11h16v10H4z', 'M2.5 7h19v4h-19z', 'M12 7v14', 'M12 7S10.5 3 8 3a2 2 0 0 0 0 4', 'M12 7s1.5-4 4-4a2 2 0 0 1 0 4'],
  list: ['M8 6h13', 'M8 12h13', 'M8 18h13', 'M3.5 6h.01', 'M3.5 12h.01', 'M3.5 18h.01'],
  plus: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18', 'M12 8v8', 'M8 12h8'],
  logout: ['M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4', 'M10 17l5-5-5-5', 'M15 12H3'],
  search: ['M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14', 'M20 20l-4-4'],
  pin: ['M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z', 'M12 7.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5'],
  shield: ['M12 3l8 3v6c0 4.5-3.4 8.2-8 9-4.6-.8-8-4.5-8-9V6z', 'M8.5 12l2.5 2.5 4.5-5'],
  image: ['M4 5h16v14H4z', 'M4 16l5-5 4 4 2-2 5 5', 'M15.5 8.5h.01'],
  refresh: ['M20 11a8 8 0 1 0-2.3 5.7', 'M20 4v7h-7']
};

export function icon(name, className = 'icon') {
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', className);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  for (const d of iconPaths[name] ?? []) {
    const path = document.createElementNS(svgNS, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function logoMark() {
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('viewBox', '0 0 32 32');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'logo-paw');
  for (const [cx, cy, r] of [[16, 19.5, 6], [9, 12, 2.6], [14, 8.5, 2.6], [19.5, 9, 2.6], [24, 13, 2.6]]) {
    const c = document.createElementNS(svgNS, 'circle');
    c.setAttribute('cx', cx);
    c.setAttribute('cy', cy);
    c.setAttribute('r', r);
    svg.append(c);
  }
  return svg;
}

export const navLinks = [
  { key: 'browse', href: '/marketplace.html', text: 'Browse', icon: 'home' },
  { key: 'free', href: '/marketplace.html?view=free', text: 'Free & Donate', icon: 'gift' },
  { key: 'mine', href: '/marketplace.html?view=mine', text: 'My listings', icon: 'list' },
  { key: 'messages', href: '/messages.html', text: 'Messages', icon: 'message' },
  { key: 'sell', href: '/seller.html', text: 'Sell an item', icon: 'plus' }
];

export function mountNav(active, header = document.querySelector('#site-header')) {
  if (!header) return;
  const brand = el('a', { className: 'brand', href: '/marketplace.html' },
    el('span', { className: 'brand-mark' }, logoMark()),
    el('span', { className: 'brand-name', textContent: 'Bear Marketplace' }));

  const list = el('ul', { className: 'nav-links' });
  for (const link of navLinks) {
    const a = el('a', { href: link.href }, icon(link.icon), el('span', { textContent: link.text }));
    if (link.key === active) a.setAttribute('aria-current', 'page');
    list.append(el('li', {}, a));
  }

  const signOut = el('button', { type: 'button', className: 'btn btn-quiet sign-out' },
    icon('logout'), el('span', { textContent: 'Sign out' }));
  const status = el('p', { hidden: true });
  status.setAttribute('role', 'status');
  signOut.addEventListener('click', async () => {
    signOut.disabled = true;
    try {
      const response = await fetch('/api/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      if (!response.ok) throw new Error('Sign-out failed');
      location.assign('/');
    } catch {
      status.hidden = false;
      status.textContent = 'Could not sign out. Try again.';
      signOut.disabled = false;
    }
  });

  const nav = el('nav', { className: 'site-nav' }, list);
  nav.setAttribute('aria-label', 'Main');
  header.replaceChildren(brand, nav, signOut, status);
}
