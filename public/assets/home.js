// Signed-in staff go straight to Continue; locally there is no /.auth, so link to the app directly.
(async () => {
  const link = document.getElementById('signIn');
  let label;
  link.addEventListener('click', () => {
    label = link.querySelector('span').textContent;
    link.classList.add('is-loading'); link.setAttribute('aria-disabled', 'true');
    link.querySelector('span').textContent = link.href.endsWith('/people') ? 'Opening Harbour…' : 'Signing in…';
  });
  window.addEventListener('pageshow', (e) => { if (e.persisted && label) { link.classList.remove('is-loading'); link.removeAttribute('aria-disabled'); link.querySelector('span').textContent = label; } });
  const local = ['localhost', '127.0.0.1'].includes(location.hostname);
  if (local) link.href = '/people';
  try {
    const res = await fetch('/api/me', { credentials: 'same-origin' });
    if (res.ok) { link.href = '/people'; link.querySelector('span').textContent = 'Continue to Harbour'; }
  } catch { /* stay on sign-in */ }
})();
