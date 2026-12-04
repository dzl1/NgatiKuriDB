// Classifies Applicants rows for clean-up before migration.
//   REMOVE             – placeholder / blank entry with no details and no linked records
//   REVIEW             – placeholder or missing name, but has some details or links
//   POSSIBLE DUPLICATE – same first name, last name and DOB as another row
// Usage: node migration/cleanup.mjs data/BMSData.accdb data/cleanup-review.csv
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import MDBReader from 'mdb-reader';

const s = (v) => (v == null ? '' : String(v).trim());
const isoDate = (v) => (v ? v.toISOString().slice(0, 10) : '');
const fullName = (a) => [s(a.FirstName), s(a.LastName)].filter(Boolean).join(' ');
const PLACEHOLDER = /^(new|nil|noname|no|name|n\/a|na|-+|\.+|\?+|unknown|test|tba|tbc)$/i;
const hasRealName = (v) => s(v).split(/[\s()]+/).filter(Boolean).some((t) => !PLACEHOLDER.test(t));
const DETAIL_FIELDS = ['DOB', 'Address0', 'Address1', 'Address2', 'Address3', 'PhoneNumber', 'Mobile', 'Email', 'Notes'];

export function classify(reader) {
  const rows = (n) => reader.getTable(n).getData();
  const applicants = rows('Applicants');
  const byId = new Map(applicants.map((a) => [a.ApplicantID, a]));
  const links = new Map();
  const linkedTo = new Map();
  const bump = (id, k) => { const m = links.get(id) || { rel: 0, att: 0, note: 0 }; m[k]++; links.set(id, m); };
  const describe = (id, text) => { if (!linkedTo.has(id)) linkedTo.set(id, []); linkedTo.get(id).push(text); };
  for (const r of rows('ApplicantRelationships')) {
    bump(r.ParentApplicantID, 'rel'); bump(r.ChildApplicantID, 'rel');
    const p = byId.get(r.ParentApplicantID); const c = byId.get(r.ChildApplicantID);
    describe(r.ChildApplicantID, `${s(r.RelationshipType) || 'linked'} of ${p ? fullName(p) || '#' + r.ParentApplicantID : 'missing #' + r.ParentApplicantID}`);
    describe(r.ParentApplicantID, `has ${s(r.RelationshipType) || 'link'} ${c ? fullName(c) || '#' + r.ChildApplicantID : 'missing #' + r.ChildApplicantID}`);
  }
  rows('Attachments').forEach((r) => bump(r.ApplicantID, 'att'));
  rows('Notes').forEach((r) => bump(r.ApplicantID, 'note'));

  const entry = (a, action, reason) => {
    const c = links.get(a.ApplicantID) || { rel: 0, att: 0, note: 0 };
    return { Decision: '', Action: action, Reason: reason, ApplicantID: a.ApplicantID, FirstName: s(a.FirstName), LastName: s(a.LastName),
      DOB: isoDate(a.DOB), Gender: s(a.Gender), Details: DETAIL_FIELDS.filter((f) => s(a[f]) !== '').join(' '),
      Status: a.ApplicantStatusID, Relationships: c.rel, Attachments: c.att, Notes: c.note,
      LinkedTo: (linkedTo.get(a.ApplicantID) || []).slice(0, 4).join('; ') };
  };

  const out = [];
  for (const a of applicants) {
    const c = links.get(a.ApplicantID) || { rel: 0, att: 0, note: 0 };
    const linked = c.rel + c.att + c.note > 0;
    const details = DETAIL_FIELDS.filter((f) => s(a[f]) !== '');
    if (!hasRealName(a.FirstName) && !hasRealName(a.LastName)) {
      if (!details.length && !linked) out.push(entry(a, 'REMOVE', 'No real name, no details, no linked records'));
      else out.push(entry(a, 'REVIEW', `No real name ("${fullName(a)}") but has ${[...details, linked ? 'linked records' : null].filter(Boolean).join(', ')}`));
    } else if (/^new$/i.test(s(a.FirstName))) {
      if (!details.length && !linked) out.push(entry(a, 'REMOVE', 'First name "New", only a surname, no details, no linked records'));
      else out.push(entry(a, 'REVIEW', `First name is "New" (surname + ${details.join(', ')}) – started entry, possibly a household address`));
    }
  }
  const norm = (v) => s(v).toLowerCase().replace(/[^a-z]/g, '');
  const groups = new Map();
  for (const a of applicants) {
    if (!hasRealName(a.FirstName) || !hasRealName(a.LastName)) continue;
    const k = `${norm(a.FirstName)}|${norm(a.LastName)}|${isoDate(a.DOB)}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(a);
  }
  for (const g of groups.values()) if (g.length > 1) for (const a of g)
    out.push(entry(a, 'POSSIBLE DUPLICATE', `Same name and DOB as ID ${g.filter((x) => x !== a).map((x) => x.ApplicantID).join(', ')}`));
  return out;
}

const csvCell = (v) => { v = String(v ?? ''); return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };
export const toCsv = (items) => { const cols = Object.keys(items[0]); return [cols.join(','), ...items.map((o) => cols.map((c) => csvCell(o[c])).join(','))].join('\n'); };

// Reads the Decision column back: KEEP or REMOVE (blank = default for the Action).
export function readDecisions(csvPath) {
  if (!fs.existsSync(csvPath)) return new Map();
  const text = fs.readFileSync(csvPath, 'utf8').replace(/^﻿/, '');
  const parse = (line) => { const out = []; let cur = '', q = false; for (let i = 0; i < line.length; i++) { const ch = line[i];
    if (q) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
    else if (ch === '"') q = true; else if (ch === ',') { out.push(cur); cur = ''; } else cur += ch; } out.push(cur); return out; };
  const [head, ...lines] = text.split(/\r?\n/).filter(Boolean);
  const cols = parse(head); const di = cols.indexOf('Decision'); const ai = cols.indexOf('Action'); const ii = cols.indexOf('ApplicantID');
  const map = new Map();
  for (const l of lines) { const c = parse(l); const id = Number(c[ii]); const d = s(c[di]).toUpperCase();
    const prev = map.get(id); const decision = d || (c[ai] === 'REMOVE' ? 'REMOVE' : 'KEEP');
    map.set(id, prev === 'REMOVE' ? prev : decision); }
  return map;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [, , db = 'data/BMSData.accdb', out = 'data/cleanup-review.csv', flag] = process.argv;
  if (fs.existsSync(out) && flag !== '--force') {
    console.error(`${out} already exists and may hold Decision entries. Pass --force as the third argument to overwrite it.`);
    process.exit(1);
  }
  const items = classify(new MDBReader(fs.readFileSync(db)));
  fs.writeFileSync(out, toCsv(items));
  const tally = {}; items.forEach((o) => { tally[o.Action] = (tally[o.Action] || 0) + 1; });
  console.log(`Wrote ${out}`, tally);
}
