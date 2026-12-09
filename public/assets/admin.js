// Harbour access management (admins only). Roles are Entra group memberships, changed through /api/access.
const $ = (sel) => document.querySelector(sel);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ROLES = ['Viewer', 'Editor', 'Admin'];
const state = { me: null, people: [] };

async function api(path, options = {}) {
  const res = await fetch(path, { credentials: 'same-origin', ...options,
    headers: { 'X-Harbour': '1', ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...options.headers } });
  if (res.status === 401) { location.href = '/'; throw new Error('Signed out'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Something went wrong.');
  return data;
}
function toast(message, isError = false) {
  const t = $('#toast'); t.textContent = message; t.className = `toast${isError ? ' toast-error' : ''}`; t.hidden = false;
  clearTimeout(toast.timer); toast.timer = setTimeout(() => { t.hidden = true; }, 4000);
}
function confirmAction(title, text, okLabel) {
  const dlg = $('#confirmDialog');
  $('#confirmTitle').textContent = title; $('#confirmText').textContent = text; $('#confirmOk').textContent = okLabel;
  dlg.returnValue = ''; dlg.showModal();
  return new Promise((resolve) => dlg.addEventListener('close', () => resolve(dlg.returnValue === 'ok'), { once: true }));
}
const roleSelect = (id, current, label) => `<select data-id="${esc(id)}" class="role-select" aria-label="${esc(label)}">
  ${current ? '' : '<option value="" selected>Choose role…</option>'}
  ${ROLES.map((r) => `<option value="${r}"${r === current ? ' selected' : ''}>${r}</option>`).join('')}</select>`;
const isMe = (p) => state.me && p.id.toLowerCase() === state.me.toLowerCase();

async function setRole(person, role) {
  const verb = !role ? 'remove' : person.role ? 'change' : 'add';
  if (verb === 'remove' && !(await confirmAction(`Remove ${person.name}'s access?`, 'They will no longer be able to sign in to Harbour.', 'Remove access'))) return false;
  if (role === 'Admin' && person.role !== 'Admin'
    && !(await confirmAction(`Make ${person.name} an Admin?`, 'Admins can archive people, export all records, delete files and change who has access, including other admins.', 'Make Admin'))) return false;
  try {
    await api(`/api/access/${person.id}`, { method: 'PUT', body: JSON.stringify({ role: role || null }) });
    toast(verb === 'remove' ? `${person.name} no longer has access.` : `${person.name} is now ${role === 'Admin' ? 'an' : 'a'} ${role}.`);
    await load();
    return true;
  } catch (e) { toast(e.message, true); return false; }
}

function renderPeople() {
  $('#peopleCount').textContent = state.people.length;
  if (!state.people.length) { $('#peopleBody').innerHTML = '<p class="muted">No one has access yet.</p>'; return; }
  $('#peopleBody').innerHTML = `<ul class="access-list">${state.people.map((p) => `
    <li>
      <div class="who-cell"><span class="name">${esc(p.name)}${isMe(p) ? ' <span class="tag">You</span>' : ''}${p.enabled ? '' : ' <span class="tag">Account disabled</span>'}</span>
        <span class="muted small">${esc(p.email)}${p.groups.length > 1 ? ` · also in ${esc(p.groups.filter((g) => g !== p.role).join(', '))} (will be tidied when changed)` : ''}</span></div>
      ${isMe(p) ? `<span class="role">${esc(p.role)}</span><span class="muted small self-note">Ask another admin to change your access.</span>`
        : `${roleSelect(p.id, p.role, `Role for ${p.name}`)}<button type="button" class="button button-quiet remove" data-id="${esc(p.id)}">Remove</button>`}
    </li>`).join('')}</ul>`;
  $('#peopleBody').querySelectorAll('.role-select').forEach((sel) => sel.addEventListener('change', async () => {
    const p = state.people.find((x) => x.id === sel.dataset.id);
    sel.disabled = true;
    if (!(await setRole(p, sel.value))) { sel.value = p.role; sel.disabled = false; }
  }));
  $('#peopleBody').querySelectorAll('.remove').forEach((btn) => btn.addEventListener('click', async () => {
    btn.disabled = true; if (!(await setRole(state.people.find((x) => x.id === btn.dataset.id), null))) btn.disabled = false;
  }));
}

async function load() {
  try {
    const data = await api('/api/access');
    state.me = data.me; state.people = data.people;
    renderPeople();
  } catch (e) { $('#peopleBody').innerHTML = `<p class="form-error">${esc(e.message)}</p>`; }
}

let searchTimer; let searchSeq = 0;
$('#userSearch').addEventListener('input', () => {
  clearTimeout(searchTimer);
  const q = $('#userSearch').value.trim();
  if (q.length < 2) { $('#searchResults').innerHTML = ''; $('#searchStatus').textContent = ''; return; }
  $('#searchStatus').textContent = 'Searching…';
  searchTimer = setTimeout(async () => {
    const seq = ++searchSeq;
    try {
      const results = await api(`/api/access/search?q=${encodeURIComponent(q)}`);
      if (seq !== searchSeq) return;
      $('#searchStatus').textContent = results.length ? '' : 'No staff found. Try their first name, surname or email.';
      $('#searchResults').innerHTML = results.map((u) => `
        <li>
          <div class="who-cell"><span class="name">${esc(u.name)}</span><span class="muted small">${esc(u.email)}</span></div>
          ${u.role ? `<span class="muted small">Already ${esc(u.role)}</span>`
            : `${roleSelect(u.id, null, `Role for ${u.name}`)}<button type="button" class="button button-primary add" data-id="${esc(u.id)}">Add</button>`}
        </li>`).join('');
      $('#searchResults').querySelectorAll('.add').forEach((btn) => btn.addEventListener('click', async () => {
        const u = results.find((x) => x.id === btn.dataset.id);
        const role = btn.previousElementSibling.value;
        if (!role) { toast('Choose a role first.', true); btn.previousElementSibling.focus(); return; }
        btn.disabled = true;
        if (await setRole({ ...u, role: null }, role)) { $('#userSearch').value = ''; $('#searchResults').innerHTML = ''; }
        else btn.disabled = false;
      }));
    } catch (e) { if (seq === searchSeq) $('#searchStatus').textContent = e.message; }
  }, 300);
});

load();
