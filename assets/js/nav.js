// このファイル(assets/js/nav.js)から見た場所。dict/配下のページからでも解決できる
const UPDATED_JSON_URL = new URL('../../data/updated.json', document.currentScript.src);

document.addEventListener('DOMContentLoaded', () => {
  // 最終更新日（data-show-updated を付けた見出しに表示）
  fetch(UPDATED_JSON_URL, { cache: 'no-cache' })
    .then(r => r.ok ? r.json() : null)
    .then(data => {
      if (!data?.date) return;
      document.querySelectorAll('[data-show-updated]').forEach(target => {
        const line = document.createElement('p');
        line.className = 'site-updated';
        line.textContent = `最終更新: ${data.date.replaceAll('-', '/')}`;
        target.appendChild(line);
      });
    })
    .catch(() => {});

  // Active nav link
  const current = new URL(location.href).pathname;
  document.querySelectorAll('.site-nav a').forEach(a => {
    const target = new URL(a.getAttribute('href'), location.href).pathname;
    if (target === current) a.classList.add('active');
  });

  // Hamburger menu (SP)
  const nav = document.querySelector('.site-nav');
  const headerInner = document.querySelector('.header-inner');

  const toggle = document.createElement('button');
  toggle.className = 'nav-toggle';
  toggle.setAttribute('aria-label', 'メニューを開く');
  toggle.innerHTML = '<span></span><span></span><span></span>';
  headerInner.appendChild(toggle);

  const closeBtn = document.createElement('button');
  closeBtn.className = 'nav-close';
  closeBtn.setAttribute('aria-label', 'メニューを閉じる');
  closeBtn.textContent = '✕';
  nav.prepend(closeBtn);

  const backdrop = document.createElement('div');
  backdrop.className = 'nav-backdrop';
  document.body.appendChild(backdrop);

  const openMenu = () => {
    nav.classList.add('open');
    backdrop.classList.add('open');
    toggle.classList.add('open');
    document.body.style.overflow = 'hidden';
  };

  const closeMenu = () => {
    nav.classList.remove('open');
    backdrop.classList.remove('open');
    toggle.classList.remove('open');
    document.body.style.overflow = '';
  };

  toggle.addEventListener('click', () => nav.classList.contains('open') ? closeMenu() : openMenu());
  backdrop.addEventListener('click', closeMenu);
  closeBtn.addEventListener('click', closeMenu);
  nav.querySelectorAll('a').forEach(a => a.addEventListener('click', closeMenu));

  // Scroll reveal (presentation only; content stays visible without JS)
  if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches && 'IntersectionObserver' in window) {
    // .hero-wrap has its own entrance animation. .dict-layout itself is
    // skipped because it wraps the position:fixed .dict-sidebar (SP TOC
    // drawer) — a transformed ancestor would break that fixed positioning.
    // .dict-content is a sibling of the sidebar, not an ancestor, so it's
    // safe to reveal directly.
    const targets = document.querySelectorAll('.main-content > *:not(.hero-wrap):not(.dict-layout), .dict-content');
    const io = new IntersectionObserver(entries => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          entry.target.classList.add('revealed');
          io.unobserve(entry.target);
        }
      });
    // threshold 0: tall panels (e.g. full video grids) may never reach a
    // fractional visibility threshold, leaving them stuck at opacity 0
    }, { threshold: 0, rootMargin: '0px 0px -20px 0px' });
    targets.forEach(t => {
      t.classList.add('reveal');
      io.observe(t);
    });
  }
});
