// Harbour people app. Routes (hash): #/person/ID, #/person/ID/edit, #/new
const $ = (sel) => document.querySelector(sel);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const LEVEL = { Viewer: 1, Editor: 2, Admin: 3 };
const PAGE = 200;

const state = { me: null, people: [], statuses: [], shown: PAGE, archived: false, current: null, group: null, groups: [] };
const can = (role) => LEVEL[state.me?.role] >= LEVEL[role];

async function api(path, options = {}) {
  const res = await fetch(path, { credentials: 'same-origin', ...options,
    headers: { 'X-Harbour': '1', ...(typeof options.body === 'string' ? { 'Content-Type': 'application/json' } : {}), ...options.headers } });
  if (res.status === 401) { location.href = '/'; throw new Error('Signed out'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || 'Something went wrong.'), { status: res.status, data });
  return data;
}

function toast(message, isError = false) {
  const t = $('#toast'); t.textContent = message; t.className = `toast${isError ? ' toast-error' : ''}`; t.hidden = false;
  clearTimeout(toast.timer); toast.timer = setTimeout(() => { t.hidden = true; }, 4000);
}

// Fetch an export and save it, so an error shows as a message instead of being saved as the file.
async function downloadExport(link) {
  const kind = link.querySelector('strong').textContent;
  if (downloadExport.busy) return; downloadExport.busy = true;
  toast(`Preparing the ${kind} export. This can take a few seconds…`);
  try {
    const min = $('#exportAgeMin').value.trim(); const max = $('#exportAgeMax').value.trim();
    if ((min && ageBound($('#exportAgeMin')) == null) || (max && ageBound($('#exportAgeMax')) == null)) throw new Error('Ages must be whole numbers from 0 to 130.');
    if (min && max && Number(min) > Number(max)) throw new Error('The "from" age must not be more than the "to" age.');
    const qs = new URLSearchParams({ group: $('#exportGroup').value, ageMin: min, ageMax: max });
    const res = await fetch(`${link.getAttribute('href')}?${qs}`, { credentials: 'same-origin' });
    if (!res.ok) { const data = await res.json().catch(() => ({})); throw new Error(data.error || 'The export failed. Please try again.'); }
    const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') || '')?.[1] || `harbour-people.${kind.toLowerCase()}`;
    const url = URL.createObjectURL(await res.blob());
    const a = Object.assign(document.createElement('a'), { href: url, download: name }); document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    toast(`${kind} export downloaded.`);
  } catch (e) { toast(e.message, true); } finally { downloadExport.busy = false; }
}

function confirmAction(title, text, okLabel) {
  const dlg = $('#confirmDialog');
  $('#confirmTitle').textContent = title; $('#confirmText').textContent = text; $('#confirmOk').textContent = okLabel;
  dlg.returnValue = ''; dlg.showModal();
  return new Promise((resolve) => dlg.addEventListener('close', () => resolve(dlg.returnValue === 'ok'), { once: true }));
}

// ---------- formatting ----------
const fullName = (p) => [p.first ?? p.FirstName, p.middle ?? p.MiddleNames, p.last ?? p.LastName].filter(Boolean).join(' ') || 'No name recorded';
const listName = (p) => (p.last ? `${p.last}, ${p.first || ''}` : p.first || 'No name recorded');
const nzDate = (iso) => { if (!iso) return ''; const [y, m, d] = iso.split('-'); return `${Number(d)}/${Number(m)}/${y}`; };
function age(iso, until) {
  if (!iso) return null; const b = new Date(`${iso}T00:00:00`); const e = until ? new Date(`${until}T00:00:00`) : new Date();
  let a = e.getFullYear() - b.getFullYear(); if (e < new Date(e.getFullYear(), b.getMonth(), b.getDate())) a--; return a >= 0 && a < 130 ? a : null;
}
// Constituency codes (from the old Access database). A and B were always mailed as General; new choices are G, M and T.
const CONSTITUENCY = { G: 'General', A: 'General', B: 'General', M: 'Muriwhenua', T: 'Ngāti Kuri Rohe' };
const constituency = (code) => (code ? CONSTITUENCY[String(code).trim().toUpperCase()] || `Code ${String(code).trim()}` : '');
// Form choices. An older code (A, B, lower-case m) stays selected as its own option so saving doesn't change it.
function constituencyOptions(current) {
  const code = current ? String(current).trim() : '';
  const opts = [['', 'Not recorded'], ['G', 'General'], ['M', 'Muriwhenua'], ['T', 'Ngāti Kuri Rohe']];
  if (code && !opts.some(([c]) => c === code)) opts.splice(1, 0, [code, `${constituency(code)} (old code ${code})`]);
  return opts.map(([c, label]) => `<option value="${esc(c)}"${c === code ? ' selected' : ''}>${esc(label)}</option>`).join('');
}
const fold = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// Age box value: a whole number 0–130, or null when blank or invalid.
const ageBound = (el) => { const v = el.value.trim(); return /^\d{1,3}$/.test(v) && Number(v) <= 130 ? Number(v) : null; };
const personAge = (p) => p._age !== undefined ? p._age : (p._age = age(p.dob, p.deceased ? p.dod : null));

// ---------- list ----------
function filtered() {
  const q = fold($('#search').value.trim());
  const terms = q.split(/\s+/).filter(Boolean);
  let list = state.people;
  if (state.group) list = list.filter((p) => p.grp === state.group);
  const min = ageBound($('#ageMin')); const max = ageBound($('#ageMax'));
  state.noDob = 0;
  if (min != null || max != null) {
    list = list.filter((p) => { const a = personAge(p); if (a == null) { state.noDob += 1; return false; }
      return (min == null || a >= min) && (max == null || a <= max); });
  }
  if (terms.length) list = list.filter((p) => { const hay = p._hay ??= fold(`${p.first} ${p.middle} ${p.last} ${p.email} ${p.mobile} ${p.id}`); return terms.every((t) => hay.includes(t)); });
  const by = $('#sort').value;
  const key = (v) => (v || '').replace(/^[^\p{L}\p{N}]+/u, ''); // ignore leading "(", "-", spaces when sorting
  const cmp = (a, b) => key(a).localeCompare(key(b), 'en', { sensitivity: 'base' });
  const sorted = [...list];
  if (by === 'dob') sorted.sort((a, b) => (a.dob ? 0 : 1) - (b.dob ? 0 : 1) || cmp(a.dob, b.dob) || cmp(a.last, b.last));
  else sorted.sort((a, b) => (key(a.last) ? 0 : 1) - (key(b.last) ? 0 : 1) || cmp(a.last, b.last) || cmp(a.first, b.first));
  if (by === 'za') sorted.reverse();
  return sorted;
}

function renderList() {
  const list = filtered();
  const selected = currentId();
  $('#listCount').textContent = `${list.length.toLocaleString()} ${state.archived ? 'archived ' : ''}${list.length === 1 ? 'person' : 'people'}`
    + (state.noDob ? ` (${state.noDob.toLocaleString()} with no date of birth left out)` : '');
  const g = state.groups.find((x) => x.key === state.group);
  $('#groupFilter').hidden = !g; if (g) $('#groupFilterName').textContent = g.label;
  $('#peopleList').innerHTML = list.slice(0, state.shown).map((p) => `
    <li><a href="#/person/${p.id}" class="${p.id === selected ? 'active' : ''}">
      <span class="name">${esc(listName(p))}${p.deceased ? ' <span class="tag">Deceased</span>' : ''}</span>
      <span class="sub">${esc([p.dob ? nzDate(p.dob) : 'No DOB', p.status].filter(Boolean).join(' · '))}</span>
    </a></li>`).join('') || '<li class="none">No one matches your search.</li>';
  $('#moreButton').hidden = list.length <= state.shown;
  $('#moreButton').textContent = `Show more (${(list.length - state.shown).toLocaleString()} left)`;
}

async function loadPeople() {
  $('#listCount').textContent = 'Loading…';
  $('#peopleList').innerHTML = '<li class="none loading"><span class="spinner spinner-sm" aria-hidden="true"></span>Loading people…</li>';
  $('#moreButton').hidden = true;
  state.people = await api(`/api/people${state.archived ? '?archived=1' : ''}`);
  state.activeCache = null;
  state.shown = PAGE;
  $('#listHeading').textContent = state.archived ? 'Archived' : 'People';
  renderList();
  loadStats(); // counts change after add/edit/archive/restore
}

// ---------- membership stats (donut) ----------
const pct = (n, total) => (total ? (n / total) * 100 : 0);
const pctText = (n, total) => { const p = pct(n, total); return p > 0 && p < 0.1 ? '<0.1%' : `${p.toFixed(1)}%`; };

async function loadStats() {
  try { renderStats(await api('/api/stats')); } catch { $('#statsNote').textContent = 'Membership figures are unavailable right now.'; }
}

// Clicking a slice or legend row filters the list to that group; clicking it again (or ×) clears the filter.
function setGroup(key) {
  state.group = key && key !== state.group ? key : null;
  if (state.group && state.archived) { state.archived = false; $('#showArchived').checked = false; loadPeople(); }
  state.shown = PAGE;
  markSelected();
  if (state.group && /^#\/(person|new)/.test(location.hash) && matchMedia('(max-width: 760px)').matches) location.hash = '#/';
  renderList();
}
function markSelected() {
  $('#donut').classList.toggle('has-selection', Boolean(state.group));
  $('#donut').querySelectorAll('.seg').forEach((p) => { const on = p.dataset.key === state.group; p.classList.toggle('sel', on); });
  $('#statsLegend').querySelectorAll('li').forEach((li) => { const on = li.dataset.key === state.group; li.classList.toggle('sel', on); li.setAttribute('aria-pressed', String(on)); });
}

function renderStats({ total, groups }) {
  const svg = $('#donut'); const tip = $('#donutTip');
  state.groups = groups;
  // Export menu: one choice per group, with its size.
  $('#exportGroup').innerHTML = `<option value="all">All people (${total.toLocaleString('en-NZ')})</option>`
    + groups.map((g) => `<option value="${g.key}">${esc(g.label)} (${g.count.toLocaleString('en-NZ')})</option>`).join('');
  $('#statsTotal').textContent = total.toLocaleString();
  $('#statsNote').textContent = 'Each person is counted once: deceased people are in Deceased, whatever their status. Archived records are not counted. Click a group to filter the list.';

  // Ring geometry (viewBox 120×120). Segments drawn clockwise from 12 o'clock in legend order.
  const C = 60; const R = 56; const r = 40; const MIN_DEG = 2.5; // tiny groups get a sliver so they stay visible; legend has true figures
  const shown = groups.filter((g) => g.count > 0);
  const raw = shown.map((g) => (g.count / total) * 360);
  const boost = raw.reduce((s, d) => s + Math.max(0, MIN_DEG - d), 0);
  const big = raw.reduce((s, d) => s + (d > MIN_DEG ? d : 0), 0);
  const degs = raw.map((d) => (d < MIN_DEG ? MIN_DEG : d - (boost * d) / big));
  const pt = (rad, deg) => { const a = ((deg - 90) * Math.PI) / 180; return `${(C + rad * Math.cos(a)).toFixed(3)} ${(C + rad * Math.sin(a)).toFixed(3)}`; };
  let start = 0;
  const paths = shown.map((g, i) => {
    const end = start + degs[i]; const large = degs[i] > 180 ? 1 : 0;
    const d = shown.length === 1
      ? `M ${pt(R, 0)} A ${R} ${R} 0 1 1 ${pt(R, 359.99)} L ${pt(r, 359.99)} A ${r} ${r} 0 1 0 ${pt(r, 0)} Z`
      : `M ${pt(R, start)} A ${R} ${R} 0 ${large} 1 ${pt(R, end)} L ${pt(r, end)} A ${r} ${r} 0 ${large} 0 ${pt(r, start)} Z`;
    const mid = start + degs[i] / 2; start = end;
    const slot = groups.indexOf(g) + 1; // colour follows the group, not its rank
    return `<path class="seg series-${slot}" data-key="${g.key}" data-mid="${mid}" d="${d}"><title>${esc(g.label)}: ${g.count.toLocaleString()} (${pctText(g.count, total)})</title></path>`;
  });
  svg.innerHTML = `<title id="donutTitle">Membership by status</title>${paths.join('')}`;

  $('#statsLegend').innerHTML = groups.map((g, i) => `
    <li tabindex="0" role="button" aria-pressed="false" data-key="${g.key}" title="${esc(g.detail)}">
      <span class="swatch series-${i + 1}" aria-hidden="true"></span>
      <span class="lg-label">${esc(g.label)}</span>
      <span class="lg-count">${g.count.toLocaleString()}</span>
      <span class="lg-pct">${pctText(g.count, total)}</span>
    </li>`).join('');

  const focus = (key) => {
    svg.classList.toggle('has-focus', Boolean(key));
    svg.querySelectorAll('.seg').forEach((p) => p.classList.toggle('on', p.dataset.key === key));
    $('#statsLegend').querySelectorAll('li').forEach((li) => li.classList.toggle('on', li.dataset.key === key));
    const g = groups.find((x) => x.key === key); const seg = key && svg.querySelector(`.seg[data-key="${key}"]`);
    if (!g || !seg) { tip.hidden = true; return; }
    tip.innerHTML = `<strong>${esc(g.label)}</strong><span>${g.count.toLocaleString()} · ${pctText(g.count, total)}</span>`;
    const a = ((Number(seg.dataset.mid) - 90) * Math.PI) / 180; const box = svg.getBoundingClientRect(); const s = box.width / 120;
    tip.style.left = `${(C + (R + 6) * Math.cos(a)) * s}px`; tip.style.top = `${(C + (R + 6) * Math.sin(a)) * s}px`;
    tip.classList.toggle('left', Math.cos(a) < 0); tip.hidden = false;
    // Keep the popup on screen: flip it to the other side of the ring if it would run off either edge.
    const t = tip.getBoundingClientRect();
    if (t.right > window.innerWidth - 8) tip.classList.add('left');
    else if (t.left < 8) tip.classList.remove('left');
  };
  svg.querySelectorAll('.seg').forEach((p) => {
    p.addEventListener('pointerenter', () => focus(p.dataset.key)); p.addEventListener('pointerleave', () => focus(null));
    p.addEventListener('click', () => setGroup(p.dataset.key));
  });
  $('#statsLegend').querySelectorAll('li').forEach((li) => {
    li.addEventListener('click', () => setGroup(li.dataset.key));
    li.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setGroup(li.dataset.key); } });
    li.addEventListener('pointerenter', () => focus(li.dataset.key)); li.addEventListener('pointerleave', () => focus(null));
    li.addEventListener('focus', () => focus(li.dataset.key)); li.addEventListener('blur', () => focus(null));
  });
  if (state.group && !groups.some((g) => g.key === state.group && g.count)) state.group = null;
  markSelected(); renderList();
}

function setupStatsToggle() {
  const btn = $('#statsToggle'); const body = $('#statsBody');
  const apply = (open) => { body.hidden = !open; btn.textContent = open ? 'Hide' : 'Show'; btn.setAttribute('aria-expanded', String(open)); $('#stats').classList.toggle('collapsed', !open); };
  let open = true; try { open = localStorage.getItem('harbour.stats') !== 'hidden'; } catch { /* storage unavailable */ }
  apply(open);
  btn.addEventListener('click', () => { open = !open; apply(open); try { localStorage.setItem('harbour.stats', open ? 'shown' : 'hidden'); } catch { /* ignore */ } });
}

// ---------- detail ----------
const currentId = () => { const m = location.hash.match(/^#\/person\/(\d+)/); return m ? Number(m[1]) : null; };

function field(label, value) { return value ? `<div class="field"><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>` : ''; }

// ---------- files ----------
const FILE_EXT = ['pdf', 'jpg', 'jpeg', 'png', 'heic', 'heif', 'tif', 'tiff', 'doc', 'docx'];
const MAX_FILE = 25 * 1024 * 1024;
const PREVIEW = new Set(['application/pdf', 'image/jpeg', 'image/png']);
const fileSize = (n) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
const fileKind = (t) => ({ 'application/pdf': 'PDF', 'image/jpeg': 'JPG', 'image/png': 'PNG', 'image/heic': 'HEIC', 'image/tiff': 'TIFF', 'application/msword': 'DOC' }[t] || (t.includes('word') ? 'DOCX' : 'FILE'));

const fileItem = (f, { removable = false } = {}) => `<li data-id="${f.id}">
  <span class="thumb file-kind" aria-hidden="true">${fileKind(f.type)}</span>
  <div class="file-main"><span class="file-name">${esc(f.name)}</span>
    ${f.description ? `<span>${esc(f.description)}</span>` : ''}
    <span class="muted small">${esc([fileSize(f.size), `added ${nzDate(f.uploaded)}`, f.uploadedBy].filter(Boolean).join(' · '))}</span>
    ${removable ? '<span class="remove-note small">Will be removed when you save</span>' : ''}</div>
  <div class="file-actions">
    ${PREVIEW.has(f.type) ? `<a class="button" href="/api/files/${f.id}" target="_blank" rel="noopener">Open</a>` : ''}
    <a class="button" href="/api/files/${f.id}?download=1">Download</a>
    ${removable ? `<button type="button" class="button button-quiet file-remove" aria-pressed="false" aria-label="Remove ${esc(f.name)}">Remove</button>` : ''}
  </div></li>`;

// Profile view: files are read-only here; admins add and remove them through Edit.
function filesSection(p, files) {
  const hint = can('Admin') && !p.DeletedAt ? `<p class="muted small">To add or remove files, click <a href="#/person/${p.ApplicantID}/edit">Edit</a>.</p>` : '';
  return `<section id="filesSection"><h3>Files <span class="count">${files.length}</span></h3>
    ${files.length ? `<ul class="files">${files.map((f) => fileItem(f)).join('')}</ul>` : '<p class="muted">No files yet.</p>'}
    ${hint}
  </section>`;
}

// File chooser for the Add person and Edit forms: validates type and size before anything is sent.
const pickerHtml = () => `<div class="picker">
  <label class="drop"><input type="file" multiple accept=".${FILE_EXT.join(',.')}">
    <strong>Choose files</strong> or drag them here
    <span class="muted small">PDF, JPG, PNG, HEIC, TIFF or Word · up to 25 MB each</span></label>
  <ul class="pending"></ul>
  <p class="form-error picker-error" role="alert" hidden></p></div>`;
function filePicker(root, onChange = () => {}) {
  let chosen = [];
  const errBox = root.querySelector('.picker-error');
  const error = (m) => { errBox.textContent = m || ''; errBox.hidden = !m; };
  const list = root.querySelector('.pending');
  const show = () => {
    list.innerHTML = chosen.map((f, i) => `<li><span>${esc(f.name)}</span><span class="muted small">${fileSize(f.size)}</span>
      <button type="button" class="button button-quiet" data-i="${i}" aria-label="Remove ${esc(f.name)}">×</button></li>`).join('');
    list.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => { chosen.splice(Number(b.dataset.i), 1); show(); }));
    onChange(chosen);
  };
  const add = (files) => {
    const bad = [];
    for (const f of files) {
      const ext = f.name.split('.').pop().toLowerCase();
      if (!FILE_EXT.includes(ext)) bad.push(`${f.name} isn't a supported type.`);
      else if (f.size > MAX_FILE) bad.push(`${f.name} is larger than 25 MB.`);
      else if (!f.size) bad.push(`${f.name} is empty.`);
      else if (!chosen.some((c) => c.name === f.name && c.size === f.size)) chosen.push(f);
    }
    error(bad.join(' ')); show();
  };
  const input = root.querySelector('input[type=file]');
  input.addEventListener('change', () => { add(input.files); input.value = ''; });
  const zone = root.querySelector('.drop');
  zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('over'); });
  zone.addEventListener('dragleave', () => zone.classList.remove('over'));
  zone.addEventListener('drop', (e) => { e.preventDefault(); zone.classList.remove('over'); add(e.dataTransfer.files); });
  return { get files() { return chosen; }, set files(v) { chosen = [...v]; show(); }, error };
}
async function uploadFiles(personId, files, description, progress = () => {}) {
  const failed = []; let done = 0;
  for (const f of files) {
    progress(done + failed.length + 1, files.length);
    try {
      await api(`/api/people/${personId}/files`, { method: 'POST', body: f,
        headers: { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(f.name), ...(description ? { 'X-File-Description': encodeURIComponent(description) } : {}) } });
      done++;
    } catch (ex) { failed.push({ file: f, message: ex.message }); }
  }
  return { done, failed };
}
const spinnerLabel = (text) => `<span class="spinner spinner-sm spinner-light" aria-hidden="true"></span>${esc(text)}`;

// ---------- whānau links ----------
const LINK_TYPES = ['Birth', 'Whāngai', 'Adopted', 'Step'];
const typeSelect = (current, attrs = '') => `<select ${attrs}>${current ? '' : '<option value="" selected disabled>Type not recorded</option>'}
  ${LINK_TYPES.map((t) => `<option value="${t}"${t === current ? ' selected' : ''}>${t === 'Birth' ? 'Birth (whakapapa)' : t}</option>`).join('')}</select>`;
// Active (not archived) people, for searching when linking. Reuses the list when it's already the active one.
async function activePeople() {
  if (!state.archived) return state.people;
  state.activeCache ??= await api('/api/people');
  return state.activeCache;
}

// Read-only on the profile; links are added, changed and removed on the Edit form (edit = true).
function linksSection(p, links, edit = false) {
  const group = (kind, title) => {
    const items = links.filter((l) => l.kind === kind);
    return `<div class="link-group"><h4>${title} <span class="count">${items.length}</span></h4>
      ${items.length ? `<ul class="links">${items.map((l) => `<li>
        <div class="link-main"><a href="#/person/${l.id}">${esc(fullName(l))}</a>
          <span class="muted small">${esc([l.dob ? nzDate(l.dob) : 'No DOB', l.deceased ? 'Deceased' : null].filter(Boolean).join(' · '))}</span></div>
        ${edit ? `${typeSelect(l.type, `class="link-type" data-link="${l.linkId}" aria-label="Relationship type for ${esc(fullName(l))}"`)}
          <button type="button" class="button button-quiet link-remove" data-link="${l.linkId}" data-name="${esc(fullName(l))}">Remove</button>`
          : `<span class="tag">${esc(l.type || 'Type not recorded')}</span>`}
      </li>`).join('')}</ul>` : `<p class="muted small">No ${title.toLowerCase()} linked.</p>`}
      ${edit ? `<button type="button" class="button add-link" data-role="${kind}">+ Add ${kind}</button>` : ''}
    </div>`;
  };
  const groups = `<div class="link-groups">${group('parent', 'Parents')}${group('child', 'Children')}</div>`;
  if (!edit) {
    return `<section id="linksSection"><h3>Whānau links <span class="count">${links.length}</span></h3>${groups}
      ${can('Editor') && !p.DeletedAt ? '<p class="muted small">To add, change or remove parents and children, click Edit.</p>' : ''}</section>`;
  }
  return `<fieldset id="linksSection"><legend>Whānau links <span class="count">${links.length}</span></legend>
    <p class="muted small">Changes to links are saved straight away. You don't need to click Save.</p>
    ${groups}<div id="linkPanel" class="link-panel" hidden></div>
  </fieldset>`;
}

// Redraw only the links on the Edit form, so unsaved changes to the other fields are kept.
async function refreshLinks(p) {
  try {
    const { links } = await api(`/api/people/${p.ApplicantID}`);
    const el = $('#linksSection'); if (!el) return;
    el.outerHTML = linksSection(p, links, true);
    wireLinks(p);
  } catch (e) { toast(e.message, true); }
}

function wireLinks(p) {
  document.querySelectorAll('.link-type').forEach((sel) => sel.addEventListener('change', async () => {
    sel.disabled = true;
    try { await api(`/api/links/${sel.dataset.link}`, { method: 'PUT', body: JSON.stringify({ type: sel.value }) }); toast('Relationship type updated.'); }
    catch (e) { toast(e.message, true); }
    await refreshLinks(p);
  }));
  document.querySelectorAll('.link-remove').forEach((btn) => btn.addEventListener('click', async () => {
    if (!(await confirmAction(`Remove the link to ${btn.dataset.name}?`, `${fullName(p)} and ${btn.dataset.name} will no longer be linked. Neither person is deleted, and the change is recorded in the audit log.`, 'Remove link'))) return;
    try { await api(`/api/links/${btn.dataset.link}`, { method: 'DELETE' }); toast('Link removed.'); await refreshLinks(p); } catch (e) { toast(e.message, true); }
  }));
  document.querySelectorAll('.add-link').forEach((btn) => btn.addEventListener('click', () => openLinkPanel(p, btn.dataset.role)));
}

// Find an existing person to link, or go on to add a new one.
function openLinkPanel(p, role) {
  const panel = $('#linkPanel'); const linked = new Set([...document.querySelectorAll('#linksSection .links a')].map((a) => Number(a.getAttribute('href').split('/').pop())));
  panel.hidden = false;
  panel.innerHTML = `<div class="link-panel-head"><h4>Add a ${role} for ${esc(fullName(p))}</h4>
      <button type="button" class="button button-quiet" id="linkPanelClose" aria-label="Close">×</button></div>
    <p class="muted small">Search Harbour first. If they're not here yet, add them as a new person.</p>
    <input type="search" id="linkSearch" placeholder="Search by name, ID or date of birth" autocomplete="off" aria-label="Search people">
    <ul id="linkResults" class="link-results"></ul>
    <a class="button" id="linkNewPerson" href="#/new?${role === 'child' ? 'childOf' : 'parentOf'}=${p.ApplicantID}">+ Add a new person as ${role}</a>`;
  $('#linkPanelClose').addEventListener('click', () => { panel.hidden = true; panel.innerHTML = ''; });
  // Adding a new person leaves the Edit form, so check first if it has unsaved changes.
  $('#linkNewPerson').addEventListener('click', async (e) => {
    if ($('#personForm')?.dataset.dirty !== '1') return;
    e.preventDefault(); const href = e.currentTarget.getAttribute('href');
    if (await confirmAction('Leave without saving?', `You have unsaved changes to ${fullName(p)}. Leave the form and lose them, or cancel and click Save first.`, 'Leave without saving')) location.hash = href;
  });
  const search = $('#linkSearch'); search.focus();
  search.addEventListener('keydown', (e) => { if (e.key === 'Enter') e.preventDefault(); }); // don't submit the Edit form
  let seq = 0;
  search.addEventListener('input', async () => {
    const mine = ++seq; const terms = fold(search.value.trim()).split(/\s+/).filter(Boolean);
    if (!terms.length) { $('#linkResults').innerHTML = ''; return; }
    const people = await activePeople(); if (mine !== seq) return;
    const hits = people.filter((x) => x.id !== p.ApplicantID && !linked.has(x.id) && terms.every((t) => (x._hay2 ??= fold(`${x.first} ${x.middle} ${x.last} ${x.id} ${x.dob ? nzDate(x.dob) : ''}`)).includes(t))).slice(0, 8);
    $('#linkResults').innerHTML = hits.map((x) => `<li>
      <div class="link-main"><span>${esc(fullName(x))}</span><span class="muted small">${esc([x.dob ? `Born ${nzDate(x.dob)}` : 'No DOB', x.status, `ID ${x.id}`].filter(Boolean).join(' · '))}</span></div>
      ${typeSelect('Birth', 'class="new-link-type" aria-label="Relationship type"')}
      <button type="button" class="button button-primary link-pick" data-id="${x.id}">Link as ${role}</button></li>`).join('')
      || '<li class="muted small">No one matches. Add them as a new person below.</li>';
    $('#linkResults').querySelectorAll('.link-pick').forEach((b) => b.addEventListener('click', () => linkExisting(p, role, Number(b.dataset.id), b.previousElementSibling.value, b)));
  });
}
async function linkExisting(p, role, relative, type, btn, confirmExtraParent = false) {
  if (btn) btn.disabled = true;
  try {
    await api(`/api/people/${p.ApplicantID}/links`, { method: 'POST', body: JSON.stringify({ relative, role, type, confirmExtraParent }) });
    toast(`${role === 'parent' ? 'Parent' : 'Child'} linked.`); await refreshLinks(p);
  } catch (e) {
    if (e.data?.extraParent && await confirmAction('Add another parent?', `${e.message} Add this person as another parent (for example a whāngai or step-parent)?`, 'Add parent')) return linkExisting(p, role, relative, type, btn, true);
    toast(e.message, true); if (btn) btn.disabled = false;
  }
}

// Files that failed to upload, carried to the reopened Edit form so they can be retried. { personId, files, message }
let pendingRetry = null;

function renderProfile({ person: p, links, attachments, notes, files = [] }) {
  const a = age(p.DOB, p.Deceased ? p.DeceasedDate : null);
  const status = state.statuses.find((s) => s.id === p.ApplicantStatusID)?.label;
  const address = [p.Address0, p.Address1, p.Address2, p.Address3].filter(Boolean).join('\n');
  const allNotes = [p.Notes, ...notes.map((n) => n.text)].filter(Boolean);
  $('#detail').innerHTML = `
    <div class="detail-head">
      <a href="#/" class="back">← People</a>
      ${p.DeletedAt ? `<div class="banner">Archived ${esc(nzDate(String(p.DeletedAt).slice(0, 10)))}${p.DeletedBy ? ` by ${esc(p.DeletedBy)}` : ''}. Hidden from the people list.
        ${can('Admin') ? '<button class="button" id="restoreBtn">Restore</button>' : ''}</div>` : ''}
      <div class="title-row">
        <div>
          <h2>${esc(fullName(p))}</h2>
          <p class="muted">${esc([p.DOB ? `Born ${nzDate(p.DOB)}` : 'No date of birth', a !== null ? `${p.Deceased ? 'aged' : 'age'} ${a}` : null].filter(Boolean).join(' · '))}
            ${status ? `<span class="tag tag-status">${esc(status)}</span>` : ''}${p.Deceased ? `<span class="tag">Deceased${p.DeceasedDate ? ` ${esc(nzDate(p.DeceasedDate))}` : ''}</span>` : ''}</p>
        </div>
        ${can('Editor') && !p.DeletedAt ? `<a class="button button-primary" href="#/person/${p.ApplicantID}/edit">Edit</a>` : ''}
      </div>
    </div>
    <div class="detail-body">
      <section><h3>Contact details</h3>
        <dl class="fields">
          ${field('Address', address)}${field('Phone', p.PhoneNumber)}${field('Mobile', p.Mobile)}${field('Email', p.Email)}${field('Gender', { F: 'Female', M: 'Male' }[String(p.Gender).toUpperCase()] || p.Gender)}${field('Constituency', constituency(p.Constituancy))}${field('Record ID', String(p.ApplicantID))}
        </dl>
        ${!address && !p.PhoneNumber && !p.Mobile && !p.Email ? '<p class="muted">No contact details recorded.</p>' : ''}
      </section>
      ${linksSection(p, links)}
      <section><h3>Notes</h3>
        ${allNotes.length ? allNotes.map((n) => `<p class="note">${esc(n)}</p>`).join('') : '<p class="muted">No notes.</p>'}
      </section>
      ${filesSection(p, files)}
      ${attachments.length ? `<section><h3>Original Access attachments <span class="count">${attachments.length}</span></h3>
        ${attachments.length ? `<ul class="attachments">${attachments.map((x) => `<li><span>${esc(x.description || 'Attachment')}</span>
          <span class="muted">${esc(nzDate(x.added))}</span><code>${esc(x.path)}</code></li>`).join('')}</ul>
          <p class="muted small">These files weren't moved to Harbour; the path shows where the original was stored. Upload a copy above if it's needed.</p>` : ''}
      </section>` : ''}
      ${can('Admin') && !p.DeletedAt ? `<section class="danger"><h3>Archive person</h3>
        <p class="muted">Removes ${esc(fullName(p))} from the people list. Admins can restore them later from Archived.</p>
        <button class="button button-danger" id="archiveBtn">Archive person</button></section>` : ''}
    </div>`;
  wireLinks(p);
  $('#archiveBtn')?.addEventListener('click', async () => {
    if (!(await confirmAction(`Archive ${fullName(p)}?`, 'They will no longer appear in the people list. An admin can restore them from Archived.', 'Archive'))) return;
    try { await api(`/api/people/${p.ApplicantID}`, { method: 'DELETE' }); toast(`${fullName(p)} archived.`); location.hash = '#/'; await loadPeople(); }
    catch (e) { toast(e.message, true); }
  });
  $('#restoreBtn')?.addEventListener('click', async () => {
    try { await api(`/api/people/${p.ApplicantID}/restore`, { method: 'POST' }); toast(`${fullName(p)} restored.`); await loadPeople(); route(); }
    catch (e) { toast(e.message, true); }
  });
}

// ---------- form ----------
const REQ = '<abbr class="req" title="Required">*</abbr>';
function input(name, label, value, { type = 'text', max, cls = '', req = false } = {}) {
  return `<label class="${cls}"><span>${esc(label)}${req ? REQ : ''}</span><input name="${name}" type="${type}" value="${esc(value)}"${max ? ` maxlength="${max}"` : ''}${type === 'date' ? ` max="${new Date().toISOString().slice(0, 10)}"` : ''}></label>`;
}

// ctx (new person only): { role: 'child' | 'parent', relative } — adding this person as relative's child or parent.
function renderForm(p, files = [], ctx = null, links = null) {
  const isNew = !p;
  p ??= {};
  const genders = ['', 'F', 'M']; if (p.Gender && !genders.includes(p.Gender)) genders.push(p.Gender);
  // New people must be complete. Old records may be incomplete: say what's missing rather than blocking the save.
  const contactCols = ['Address0', 'Address1', 'Address2', 'Address3', 'PhoneNumber', 'Mobile', 'Email'];
  const gaps = isNew ? [] : [['FirstName', 'first name'], ['LastName', 'last name'], ['DOB', 'date of birth'], ['ApplicantStatusID', 'status']]
    .filter(([c]) => p[c] == null || p[c] === '').map(([, l]) => l)
    .concat(!p.Deceased && !contactCols.some((c) => p[c]) ? ['contact details'] : []);
  const req = (col) => isNew || (p[col] != null && p[col] !== '');
  const cancelHref = ctx ? `#/person/${ctx.relative.ApplicantID}` : isNew ? '#/' : `#/person/${p.ApplicantID}`;
  if (ctx?.role === 'child' && ctx.relative.LastName) p.LastName = ctx.relative.LastName; // a starting point; can be changed
  const relHasAddress = ctx && ['Address0', 'Address1', 'Address2', 'Address3'].some((c) => ctx.relative[c]);
  $('#detail').innerHTML = `
    <div class="detail-head">
      <a href="${cancelHref}" class="back">← Cancel</a>
      <h2>${ctx ? `Add a ${ctx.role} for ${esc(fullName(ctx.relative))}` : isNew ? 'Add person' : `Edit ${esc(fullName(p))}`}</h2>
    </div>
    <form id="personForm" class="detail-body form" novalidate>
      ${gaps.length ? `<p class="form-note">This record is missing: ${esc(gaps.join(', '))}. Add them if you can. You can still save other changes without them.</p>` : ''}
      <div id="formError" class="form-error" role="alert" tabindex="-1" hidden></div>
      ${ctx ? `<fieldset><legend>Relationship</legend>
        <p class="muted small">${esc(fullName(ctx.relative))} will be linked as this person's ${ctx.role === 'child' ? 'parent' : 'child'}. All the usual details are required.</p>
        <label class="link-type-field"><span>${ctx.role === 'child' ? 'This person is their' : 'They are this person\'s'} …</span>${typeSelect('Birth', 'id="ctxLinkType"')}</label>
      </fieldset>` : ''}
      <fieldset><legend>Name</legend>
        <div class="grid3">${input('FirstName', 'First name', p.FirstName, { max: 100, req: req('FirstName') })}${input('MiddleNames', 'Middle names', p.MiddleNames, { max: 120 })}${input('LastName', 'Last name', p.LastName, { max: 100, req: req('LastName') })}</div>
      </fieldset>
      <fieldset><legend>Details</legend>
        <div class="grid3">
          ${input('DOB', 'Date of birth', p.DOB, { type: 'date', req: req('DOB') })}
          <label><span>Gender</span><select name="Gender">${genders.map((g) => `<option value="${esc(g)}"${g === (p.Gender || '') ? ' selected' : ''}>${{ '': 'Not recorded', F: 'Female', M: 'Male' }[g] ?? esc(g)}</option>`).join('')}</select></label>
          <label><span>Status${req('ApplicantStatusID') ? REQ : ''}</span><select name="ApplicantStatusID"><option value="">Not set</option>${state.statuses.map((s) => `<option value="${s.id}"${s.id === p.ApplicantStatusID ? ' selected' : ''}>${esc(s.label)}</option>`).join('')}</select></label>
        </div>
        <div class="grid3">
          <label><span>Constituency</span><select name="Constituancy">${constituencyOptions(p.Constituancy)}</select></label>
          <label class="check"><input type="checkbox" name="Deceased"${p.Deceased ? ' checked' : ''}> Deceased</label>
          ${input('DeceasedDate', 'Date of death', p.DeceasedDate, { type: 'date', cls: 'deceased-date' })}
        </div>
      </fieldset>
      <fieldset><legend>Contact</legend>
        ${relHasAddress ? `<button type="button" class="button" id="copyAddress">Use ${esc(fullName(ctx.relative))}'s address</button>` : ''}
        ${isNew || contactCols.some((c) => p[c]) ? '<p class="muted small contact-hint">Enter at least one of address, phone, mobile or email (not needed if deceased).</p>' : ''}
        <div class="grid2">
          ${input('Address0', 'Address line 1', p.Address0, { max: 100 })}${input('Address1', 'Address line 2', p.Address1, { max: 100 })}
          ${input('Address2', 'Suburb / town', p.Address2, { max: 100 })}${input('Address3', 'City / postcode', p.Address3, { max: 100 })}
        </div>
        <div class="grid3">${input('PhoneNumber', 'Phone', p.PhoneNumber, { type: 'tel', max: 40 })}${input('Mobile', 'Mobile', p.Mobile, { type: 'tel', max: 40 })}${input('Email', 'Email', p.Email, { type: 'email', max: 200 })}</div>
      </fieldset>
      <fieldset><legend>Notes</legend>
        <label><span class="sr-only">Notes</span><textarea name="Notes" rows="5" maxlength="20000">${esc(p.Notes)}</textarea></label>
      </fieldset>
      ${links ? linksSection(p, links, true) : ''}
      ${can('Admin') ? `<fieldset id="formFiles"><legend>Files <span class="muted small">(optional)</span></legend>
        ${files.length ? `<ul class="files">${files.map((f) => fileItem(f, { removable: true })).join('')}</ul>` : ''}
        <p class="muted small">Birth certificates, application forms, photos and so on. Changes to files happen when you ${isNew ? 'add the person' : 'save'}.</p>
        ${pickerHtml()}
        <label class="new-files-desc" hidden><span>Description for the new files (optional)</span><input type="text" id="newFilesDescription" maxlength="200" placeholder="e.g. Birth certificate"></label>
      </fieldset>` : ''}
      <div class="actions">
        <a class="button" href="${cancelHref}">Cancel</a>
        <button class="button button-primary" type="submit">${isNew ? 'Add person' : 'Save changes'}</button>
      </div>
    </form>`;
  const form = $('#personForm');
  const syncDeceased = () => { form.querySelector('.deceased-date').hidden = !form.Deceased.checked; };
  form.Deceased.addEventListener('change', syncDeceased); syncDeceased();
  form.querySelector('input').focus();
  const showErrors = (html, fields = []) => {
    form.querySelectorAll('[aria-invalid]').forEach((el) => el.removeAttribute('aria-invalid'));
    fields.forEach((f) => form.elements[f]?.setAttribute('aria-invalid', 'true'));
    const box = $('#formError'); box.innerHTML = html; box.hidden = !html;
    if (html) { box.scrollIntoView({ block: 'nearest' }); box.focus({ preventScroll: true }); }
  };
  form.addEventListener('input', (e) => { if (e.target.hasAttribute('aria-invalid')) e.target.removeAttribute('aria-invalid'); });
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const toRemove = new Set();
  let newFiles = null;
  const submitLabel = () => {
    const base = isNew ? 'Add person' : 'Save changes';
    const extras = [newFiles?.files.length && `upload ${plural(newFiles.files.length, 'file')}`, toRemove.size && `remove ${plural(toRemove.size, 'file')}`].filter(Boolean);
    return extras.length ? `${base} and ${extras.join(' and ')}` : base;
  };
  const refreshLabel = () => { form.querySelector('[type=submit]').textContent = submitLabel(); };
  if ($('#formFiles')) {
    newFiles = filePicker($('#formFiles'), (chosen) => { $('#formFiles .new-files-desc').hidden = !chosen.length; refreshLabel(); });
    if (pendingRetry && pendingRetry.personId === p.ApplicantID) { newFiles.files = pendingRetry.files; newFiles.error(pendingRetry.message); }
    form.querySelectorAll('.file-remove').forEach((b) => b.addEventListener('click', () => {
      const li = b.closest('li'); const id = Number(li.dataset.id);
      const on = !toRemove.has(id); if (on) toRemove.add(id); else toRemove.delete(id);
      li.classList.toggle('removing', on); b.textContent = on ? 'Undo' : 'Remove'; b.setAttribute('aria-pressed', String(on)); refreshLabel();
    }));
  }
  pendingRetry = null;
  $('#copyAddress')?.addEventListener('click', () => {
    for (const c of ['Address0', 'Address1', 'Address2', 'Address3']) form.elements[c].value = ctx.relative[c] || '';
    toast('Address copied. You can still change it.');
  });
  const save = async (confirmDuplicate = false, confirmExtraParent = false) => {
    const data = Object.fromEntries(new FormData(form)); data.Deceased = form.Deceased.checked;
    if (!isNew) data.Version = p.Version;
    if (confirmDuplicate) data.confirmDuplicate = true;
    if (ctx) { data.link = { role: ctx.role, relative: ctx.relative.ApplicantID, type: $('#ctxLinkType').value }; if (confirmExtraParent) data.confirmExtraParent = true; }
    const btn = form.querySelector('[type=submit]'); btn.disabled = true;
    try {
      btn.innerHTML = spinnerLabel(isNew ? 'Adding person…' : 'Saving…');
      const { id } = await api(isNew ? '/api/people' : `/api/people/${p.ApplicantID}`, { method: isNew ? 'POST' : 'PUT', body: JSON.stringify(data) });
      // The person is saved now, so file problems don't undo that: they're reported and failed uploads can be retried.
      const problems = []; let removed = 0; let uploaded = 0;
      for (const fileId of toRemove) {
        btn.innerHTML = spinnerLabel('Removing files…');
        try { await api(`/api/files/${fileId}`, { method: 'DELETE' }); removed++; } catch (e) { problems.push(`A file couldn't be removed: ${e.message}`); }
      }
      if (newFiles?.files.length) {
        const { done, failed } = await uploadFiles(id, newFiles.files, $('#newFilesDescription').value.trim(),
          (n, total) => { btn.innerHTML = spinnerLabel(`Uploading file ${n} of ${total}…`); });
        uploaded = done;
        if (failed.length) pendingRetry = { personId: id, files: failed.map((f) => f.file), message: failed.map((f) => `${f.file.name}: ${f.message}`).join(' ') };
      }
      const what = [isNew ? 'Person added' : 'Changes saved', uploaded && `${plural(uploaded, 'file')} uploaded`, removed && `${plural(removed, 'file')} removed`].filter(Boolean).join(', ');
      if (pendingRetry) toast(`${what}, but some files couldn't be uploaded. Try them again below.`, true);
      else if (problems.length) toast(`${what}. ${problems.join(' ')}`, true);
      else toast(`${what}.`);
      await loadPeople();
      // Failed uploads reopen the Edit form (with fresh data) so they can be retried; otherwise show the profile.
      const target = pendingRetry ? `#/person/${id}/edit` : ctx ? `#/person/${ctx.relative.ApplicantID}` : `#/person/${id}`;
      if (location.hash === target) await route(); else location.hash = target;
    } catch (err) {
      btn.disabled = false; btn.textContent = submitLabel();
      const d = err.data || {};
      if (d.extraParent) {
        if (await confirmAction('Add another parent?', `${fullName(ctx.relative)} already has ${d.extraParent} parents linked. Add this person as another parent (for example a whāngai or step-parent)?`, 'Add parent')) return save(confirmDuplicate, true);
        showErrors(`<p>${esc(err.message)}</p>`);
      } else if (d.duplicates?.length) {
        showErrors(`<p><strong>${esc(err.message)}</strong> Check this isn't the same person:</p>
          <ul>${d.duplicates.map((x) => `<li><a href="#/person/${x.id}" target="_blank" rel="noopener">${esc(fullName(x))}</a>, born ${esc(nzDate(x.dob))}${x.archived ? ' (archived)' : ''}
            ${ctx && !x.archived ? ` <button type="button" class="button use-existing" data-id="${x.id}">Link this person instead</button>` : ''}</li>`).join('')}</ul>
          <button type="button" class="button" id="addAnyway">They're a different person. Add anyway</button>`);
        $('#addAnyway').addEventListener('click', () => save(true));
        form.querySelectorAll('.use-existing').forEach((b) => b.addEventListener('click', async () => {
          // Link the existing record instead of creating a new one (from the relative's side).
          const other = ctx.role === 'child' ? 'child' : 'parent';
          b.disabled = true;
          try {
            await api(`/api/people/${ctx.relative.ApplicantID}/links`, { method: 'POST', body: JSON.stringify({ relative: Number(b.dataset.id), role: other, type: $('#ctxLinkType').value }) });
            toast(`${other === 'parent' ? 'Parent' : 'Child'} linked.`); location.hash = `#/person/${ctx.relative.ApplicantID}`;
          } catch (e2) {
            if (e2.data?.extraParent && await confirmAction('Add another parent?', `${e2.message} Add this person as another parent?`, 'Add parent')) {
              await api(`/api/people/${ctx.relative.ApplicantID}/links`, { method: 'POST', body: JSON.stringify({ relative: Number(b.dataset.id), role: other, type: $('#ctxLinkType').value, confirmExtraParent: true }) })
                .then(() => { toast('Parent linked.'); location.hash = `#/person/${ctx.relative.ApplicantID}`; }).catch((e3) => toast(e3.message, true));
            } else toast(e2.message, true);
            b.disabled = false;
          }
        }));
      } else if (d.errors?.length > 1) {
        showErrors(`<p><strong>Please fix the following:</strong></p><ul>${d.errors.map((m) => `<li>${esc(m)}</li>`).join('')}</ul>`, d.fields);
      } else showErrors(`<p>${esc(err.message)}</p>`, d.fields);
    }
  };
  // Unsaved-changes flag (link controls don't count: they save straight away).
  const markDirty = (e) => { if (!e.target.closest('#linksSection')) form.dataset.dirty = '1'; };
  form.addEventListener('input', markDirty); form.addEventListener('change', markDirty);
  form.addEventListener('submit', (e) => { e.preventDefault(); save(); });
}

// ---------- routing ----------
async function route() {
  const hash = location.hash;
  document.body.classList.toggle('showing-detail', /^#\/(person|new)/.test(hash));
  renderList();
  const newMatch = hash.match(/^#\/new(?:\?(childOf|parentOf)=(\d+))?$/);
  if (newMatch) {
    if (!can('Editor')) return;
    if (!newMatch[1]) { renderForm(null); return; }
    $('#detail').innerHTML = '<div class="empty"><span class="spinner" aria-hidden="true"></span><p class="muted">Loading…</p></div>';
    try {
      const { person } = await api(`/api/people/${newMatch[2]}`);
      if (location.hash !== hash) return;
      if (person.DeletedAt) throw new Error("Archived people can't be linked.");
      renderForm(null, [], { role: newMatch[1] === 'childOf' ? 'child' : 'parent', relative: person });
    } catch (e) { $('#detail').innerHTML = `<div class="empty"><p>${esc(e.message)}</p><a href="#/">Back to people</a></div>`; }
    return;
  }
  const id = currentId();
  if (!id) { $('#detail').innerHTML = '<div class="empty"><p>Select a person to see their details.</p></div>'; return; }
  $('#detail').innerHTML = '<div class="empty"><span class="spinner" aria-hidden="true"></span><p class="muted">Loading…</p></div>';
  try {
    const data = await api(`/api/people/${id}`);
    if (currentId() !== id) return;
    if (/\/edit$/.test(hash) && can('Editor') && !data.person.DeletedAt) renderForm(data.person, data.files, null, data.links); else renderProfile(data);
    $('#detail').scrollTop = 0;
  } catch (e) { $('#detail').innerHTML = `<div class="empty"><p>${esc(e.message)}</p><a href="#/">Back to people</a></div>`; }
}

function hideLoader() { const l = $('#loader'); l.classList.add('done'); setTimeout(() => { l.hidden = true; }, 250); }

async function start() {
  try {
    [state.me, { statuses: state.statuses }] = await Promise.all([api('/api/me'), api('/api/lookups')]);
  } catch (e) { hideLoader(); $('#detail').innerHTML = `<div class="empty"><p>${esc(e.message)}</p></div>`; return; }
  $('#loaderText').textContent = `Kia ora ${state.me.name?.split(' ')[0] || ''}, loading records…`.replace(' ,', ',');
  $('#userName').textContent = state.me.name; $('#userRole').textContent = state.me.role;
  $('#addButton').hidden = !can('Editor');
  $('#exportMenu').hidden = !can('Admin');
  // Close the Export menu after a choice, or on a click elsewhere or Escape.
  const menu = $('#exportMenu');
  const ageNote = () => { $('#exportAgeNote').hidden = !$('#exportAgeMin').value.trim() && !$('#exportAgeMax').value.trim(); };
  // Start from the list's filters: group and age.
  menu.addEventListener('toggle', () => { if (!menu.open) return; $('#exportGroup').value = state.group || 'all';
    $('#exportAgeMin').value = $('#ageMin').value; $('#exportAgeMax').value = $('#ageMax').value; ageNote(); });
  ['#exportAgeMin', '#exportAgeMax'].forEach((id) => $(id).addEventListener('input', ageNote));
  ['#ageMin', '#ageMax'].forEach((id) => $(id).addEventListener('input', () => { state.shown = PAGE; renderList(); }));
  menu.querySelectorAll('a').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); menu.open = false; downloadExport(a); }));
  document.addEventListener('click', (e) => { if (menu.open && !menu.contains(e.target)) menu.open = false; });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && menu.open) { menu.open = false; menu.querySelector('summary').focus(); } });
  $('#accessLink').hidden = !can('Admin');
  $('#archivedToggle').hidden = !can('Admin');
  $('#addButton').addEventListener('click', () => { location.hash = '#/new'; });
  $('#search').addEventListener('input', () => { state.shown = PAGE; renderList(); });
  $('#sort').addEventListener('change', renderList);
  $('#moreButton').addEventListener('click', () => { state.shown += PAGE; renderList(); });
  $('#showArchived').addEventListener('change', async (e) => { state.archived = e.target.checked; if (state.archived) { state.group = null; markSelected(); } location.hash = '#/'; await loadPeople(); });
  $('#groupFilterClear').addEventListener('click', () => setGroup(null));
  window.addEventListener('hashchange', route);
  setupStatsToggle();
  try { await loadPeople(); } catch (e) { $('#peopleList').innerHTML = `<li class="none">${esc(e.message)}</li>`; $('#listCount').textContent = ''; }
  hideLoader();
  route();
}
start();
