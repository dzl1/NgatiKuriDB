// Harbour API. Roles: 1 Viewer (read), 2 Editor (+ add/edit), 3 Admin (+ archive/restore/export CSV or PDF, upload/delete files).
// Every change is written to dbo.AuditLog in the same transaction as the change itself.
const crypto = require('node:crypto');
const path = require('node:path');
const sql = require('mssql');
const { peoplePdf } = require('./export-pdf');

const VIEWER = 1; const EDITOR = 2; const ADMIN = 3;
let poolPromise;
function db() {
  poolPromise ??= sql.connect({
    server: process.env.SQL_SERVER || 'sql-ngatikuri-harbour.database.windows.net',
    database: process.env.SQL_DATABASE || 'harbour',
    options: { encrypt: true },
    authentication: { type: 'azure-active-directory-default', options: {} },
    pool: { max: 5 },
  }).catch((err) => { poolPromise = undefined; throw err; });
  return poolPromise;
}

// Editable person fields: [column, SQL type, max length or kind]
const FIELDS = [
  ['FirstName', sql.NVarChar(100), 100], ['MiddleNames', sql.NVarChar(120), 120], ['LastName', sql.NVarChar(100), 100],
  ['DOB', sql.Date, 'date'], ['Gender', sql.NVarChar(2), 2],
  ['Address0', sql.NVarChar(100), 100], ['Address1', sql.NVarChar(100), 100], ['Address2', sql.NVarChar(100), 100], ['Address3', sql.NVarChar(100), 100],
  ['PhoneNumber', sql.NVarChar(40), 40], ['Mobile', sql.NVarChar(40), 40], ['Email', sql.NVarChar(200), 200],
  ['ApplicantStatusID', sql.Int, 'int'], ['Constituancy', sql.NVarChar(2), 2], ['Deceased', sql.Bit, 'bool'], ['DeceasedDate', sql.Date, 'date'], ['Notes', sql.NVarChar(sql.MAX), 20000],
];
const LABELS = { FirstName: 'First name', LastName: 'Last name', MiddleNames: 'Middle names', DOB: 'Date of birth', DeceasedDate: 'Date of death', Email: 'Email', ApplicantStatusID: 'Status', Constituancy: 'Constituency' };

class HttpError extends Error { constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; } }

function clean(body) {
  const out = {}; const errors = [];
  for (const [col, , kind] of FIELDS) {
    let v = body[col];
    if (kind === 'bool') { out[col] = Boolean(v); continue; }
    if (v === undefined || v === null || String(v).trim() === '') { out[col] = null; continue; }
    v = String(v).trim();
    if (kind === 'date') {
      const d = new Date(`${v}T00:00:00Z`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(d.getTime())) errors.push(`${LABELS[col]} is not a valid date.`);
      else if (d > new Date()) errors.push(`${LABELS[col]} can't be in the future.`);
      out[col] = v;
    } else if (kind === 'int') {
      if (!/^\d+$/.test(v)) errors.push(`${LABELS[col] || col} is not valid.`);
      out[col] = Number(v);
    } else {
      if (v.length > kind) errors.push(`${LABELS[col] || col} is too long (max ${kind} characters).`);
      out[col] = v;
    }
  }
  if (out.Email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.Email)) errors.push('Email address looks incomplete.');
  if (!out.Deceased) out.DeceasedDate = null;
  if (out.DOB && out.DOB < '1850-01-01') errors.push('Date of birth is too long ago. Check the year.');
  if (out.DOB && out.DeceasedDate && out.DeceasedDate < out.DOB) errors.push("Date of death can't be before date of birth.");
  if (errors.length) throw new HttpError(400, errors.join(' '), { errors });
  return out;
}

// Completeness rules. New people must be complete. Old (migrated) records may still be incomplete, so an edit
// is allowed as long as it doesn't clear a required field that already had a value.
const CONTACT = ['Address0', 'Address1', 'Address2', 'Address3', 'PhoneNumber', 'Mobile', 'Email'];
const PLACEHOLDER = /^(unknown|unk|not known|tbc|tba|tbd|n\/a|none|nil|test|testing|xxx+|new|baby|no name|\?+|-+|\.+)$/i;
const hasContact = (p) => CONTACT.some((c) => p[c] != null && String(p[c]).trim() !== '');
async function checkComplete(reqOrTx, data, before) {
  const errors = []; const fields = [];
  const fail = (msg, ...cols) => { errors.push(msg); fields.push(...cols); };
  const missing = (col) => data[col] == null && (!before || before[col] != null);
  for (const col of ['FirstName', 'LastName']) {
    if (missing(col)) fail(`Enter a ${LABELS[col].toLowerCase()}.`, col);
    else if (data[col] != null && (!before || data[col] !== before[col])) {
      if (!/\p{L}/u.test(data[col])) fail(`${LABELS[col]} must contain letters.`, col);
      else if (PLACEHOLDER.test(data[col])) fail(`"${data[col]}" isn't a real ${LABELS[col].toLowerCase()}. Enter their actual name.`, col);
    }
  }
  if (missing('DOB')) fail('Enter a date of birth.', 'DOB');
  if (missing('ApplicantStatusID')) fail('Choose a status.', 'ApplicantStatusID');
  if (!data.Deceased && !hasContact(data) && (!before || hasContact(before))) fail('Enter at least one way to contact them: address, phone, mobile or email.', ...CONTACT);
  // Constituency: General (G), Muriwhenua (M) or Ngāti Kuri Rohe (T). Older codes (A, B) are kept only if left unchanged.
  if (data.Constituancy != null && (!before || data.Constituancy !== before.Constituancy) && !['G', 'M', 'T'].includes(data.Constituancy)) fail('Choose a valid constituency.', 'Constituancy');
  if (data.ApplicantStatusID != null) {
    const r = await new sql.Request(reqOrTx).input('s', sql.Int, data.ApplicantStatusID).query('SELECT 1 AS ok FROM dbo.ApplicantStatus WHERE ApplicantStatusID = @s AND ApplicantStatusID > 0');
    if (!r.recordset.length) fail('Choose a valid status.', 'ApplicantStatusID');
  }
  if (errors.length) throw new HttpError(400, errors.join(' '), { errors, fields: [...new Set(fields)] });
}

// People with the same first name, last name and date of birth (archived included, so they can be restored instead).
async function findDuplicates(reqOrTx, data) {
  if (!data.FirstName || !data.LastName || !data.DOB) return [];
  const r = await new sql.Request(reqOrTx).input('f', sql.NVarChar(100), data.FirstName).input('l', sql.NVarChar(100), data.LastName).input('d', sql.Date, data.DOB)
    .query(`SELECT TOP 5 ApplicantID AS id, FirstName AS first, MiddleNames AS middle, LastName AS last, CONVERT(char(10), DOB, 23) AS dob,
      CASE WHEN DeletedAt IS NULL THEN 0 ELSE 1 END AS archived
      FROM dbo.Applicants WHERE LTRIM(RTRIM(FirstName)) = @f AND LTRIM(RTRIM(LastName)) = @l AND DOB = @d ORDER BY ApplicantID`);
  return r.recordset;
}

async function readJson(req) {
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > 100_000) throw new HttpError(413, 'Request too large.'); chunks.push(c); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { throw new HttpError(400, 'Invalid request.'); }
}

const audit = (tx, user, action, id, before, after, table = 'Applicants') => new sql.Request(tx)
  .input('by', user.email).input('action', action).input('table', table).input('id', String(id))
  .input('before', before ? JSON.stringify(before) : null).input('after', after ? JSON.stringify(after) : null)
  .query('INSERT dbo.AuditLog (ChangedBy, Action, TableName, RecordID, Before, After) VALUES (@by, @action, @table, @id, @before, @after)');

// ---------- access management (Microsoft Graph, app's managed identity) ----------
// The app may only change the three Harbour groups (Groups Administrator scoped to the "Harbour access"
// administrative unit) and read basic staff profiles to search. See infra/entra.sh.
const ROLE_GROUPS = () => ({ Admin: process.env.GROUP_ADMINS, Editor: process.env.GROUP_EDITORS, Viewer: process.env.GROUP_VIEWERS });
const ROLE_ORDER = ['Admin', 'Editor', 'Viewer'];
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
let graphCredential;
async function graph(method, pathAndQuery, body, headers = {}) {
  if (!Object.values(ROLE_GROUPS()).every(Boolean)) throw new HttpError(503, "Access management isn't set up yet.");
  if (!graphCredential) { const { DefaultAzureCredential } = require('@azure/identity'); graphCredential = new DefaultAzureCredential(); }
  const { token } = await graphCredential.getToken('https://graph.microsoft.com/.default');
  const res = await fetch(`https://graph.microsoft.com/v1.0${pathAndQuery}`, { method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(`Graph ${method} ${pathAndQuery.split('?')[0]}: ${res.status} ${data.error?.message || ''}`); e.status = res.status; e.graphMessage = data.error?.message || ''; throw e; }
  return data;
}
async function groupMembers(groupId) {
  const out = []; let next = `/groups/${groupId}/members/microsoft.graph.user?$select=id,displayName,mail,userPrincipalName,accountEnabled&$top=999`;
  while (next) { const page = await graph('GET', next); out.push(...page.value); next = page['@odata.nextLink']?.replace('https://graph.microsoft.com/v1.0', ''); }
  return out;
}
// Everyone with access, with their highest role (someone in two groups gets the higher one).
async function accessList() {
  const groups = ROLE_GROUPS(); const people = new Map();
  for (const role of [...ROLE_ORDER].reverse()) {
    for (const u of await groupMembers(groups[role])) {
      const prev = people.get(u.id);
      people.set(u.id, { id: u.id, name: u.displayName, email: u.mail || u.userPrincipalName, enabled: u.accountEnabled !== false, role, groups: [...(prev?.groups || []), role] });
    }
  }
  return people;
}
async function setRole(userId, role) {
  const groups = ROLE_GROUPS();
  if (role) {
    try { await graph('POST', `/groups/${groups[role]}/members/$ref`, { '@odata.id': `https://graph.microsoft.com/v1.0/directoryObjects/${userId}` }); }
    catch (e) { if (!(e.status === 400 && /already exist/i.test(e.graphMessage))) throw e; }
  }
  for (const other of ROLE_ORDER.filter((r) => r !== role)) {
    try { await graph('DELETE', `/groups/${groups[other]}/members/${userId}/$ref`); } catch (e) { if (e.status !== 404) throw e; }
  }
}

// ---------- person files (Azure Blob Storage, reached with the app's managed identity) ----------
const MAX_FILE = 25 * 1024 * 1024;
let container;
function files() {
  if (!container) {
    const account = process.env.FILES_ACCOUNT;
    if (!account) throw new HttpError(503, "File storage isn't set up yet.");
    const { BlobServiceClient } = require('@azure/storage-blob');
    const { DefaultAzureCredential } = require('@azure/identity');
    container = new BlobServiceClient(`https://${account}.blob.core.windows.net`, new DefaultAzureCredential())
      .getContainerClient(process.env.FILES_CONTAINER || 'person-files');
  }
  return container;
}
// The file's type comes from its contents, not its name, so a renamed file can't slip through.
const PREVIEWABLE = new Set(['application/pdf', 'image/jpeg', 'image/png']);
function detectType(buf, name) {
  const ext = path.extname(name).toLowerCase();
  const starts = (...bytes) => bytes.every((b, i) => buf[i] === b);
  if (starts(0x25, 0x50, 0x44, 0x46, 0x2d)) return 'application/pdf';
  if (starts(0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
  if (starts(0x49, 0x49, 0x2a, 0x00) || starts(0x4d, 0x4d, 0x00, 0x2a)) return 'image/tiff';
  if (buf.toString('latin1', 4, 8) === 'ftyp' && /^(heic|heix|hevc|heim|heis|mif1|msf1)$/.test(buf.toString('latin1', 8, 12))) return 'image/heic';
  if (starts(0x50, 0x4b, 0x03, 0x04) && ext === '.docx') return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  if (starts(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1) && ext === '.doc') return 'application/msword';
  return null;
}
async function readUpload(req) {
  if (Number(req.headers['content-length']) > MAX_FILE) throw new HttpError(413, 'That file is too large. The limit is 25 MB.');
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > MAX_FILE) throw new HttpError(413, 'That file is too large. The limit is 25 MB.'); chunks.push(c); }
  if (!size) throw new HttpError(400, 'That file is empty.');
  return Buffer.concat(chunks);
}
const header = (req, name, max) => {
  let v = req.headers[name]; if (!v) return null;
  try { v = decodeURIComponent(String(v)); } catch { throw new HttpError(400, 'Invalid request.'); }
  v = v.replace(/[\u0000-\u001f\u007f]/g, '').trim(); return v ? v.slice(0, max) : null;
};

// Membership group for the stats donut and list filter. Deceased people form their own group whatever their status.
const groupSql = (t = '') => `CASE WHEN ${t}Deceased = 1 THEN 'deceased' WHEN ${t}ApplicantStatusID = 30 THEN 'registered'
  WHEN ${t}ApplicantStatusID = 1 THEN 'unregistered' WHEN ${t}ApplicantStatusID IN (10, 20) THEN 'applying'
  WHEN ${t}ApplicantStatusID = 2 THEN 'nonBeneficiary' ELSE 'other' END`;

// Membership groups, in display order. Keys match groupSql(); used by the stats panel and the export.
const GROUPS = [
  { key: 'registered', label: 'Registered', detail: 'Living registered whānau members' },
  { key: 'unregistered', label: 'Unregistered', detail: 'Living unregistered whānau members' },
  { key: 'applying', label: 'Application in progress', detail: 'Living people whose application was received or needs more information' },
  { key: 'nonBeneficiary', label: 'Non-beneficiary', detail: 'Living non-beneficiary whānau members' },
  { key: 'other', label: 'Other', detail: 'Living people whose application was rejected or cancelled, or with no status set' },
  { key: 'deceased', label: 'Deceased', detail: 'Everyone recorded as deceased, whatever their status' },
];

// Constituency codes from the old Access database. A and B were always mailed as General (same as the app's profile).
const CONSTITUENCY = { G: 'General', A: 'General', B: 'General', M: 'Muriwhenua', T: 'Ngāti Kuri Rohe' };
const constituencyName = (code) => { const c = String(code ?? '').trim().toUpperCase(); return c ? CONSTITUENCY[c] || `Code ${c}` : ''; };

// Age in completed years: today (NZ date, passed as @today) for the living, the date of death for the deceased if known.
const ageSql = (t = '') => {
  const ref = `COALESCE(CASE WHEN ${t}Deceased = 1 THEN ${t}DeceasedDate END, @today)`;
  return `(DATEDIFF(year, ${t}DOB, ${ref}) - CASE WHEN DATEADD(year, DATEDIFF(year, ${t}DOB, ${ref}), ${t}DOB) > ${ref} THEN 1 ELSE 0 END)`;
};
const nzToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Pacific/Auckland' }).format(new Date()); // YYYY-MM-DD
// Optional whole-number age bound from the query string; null if blank.
function ageParam(url, name) {
  const v = (url.searchParams.get(name) || '').trim();
  if (!v) return null;
  if (!/^\d{1,3}$/.test(v) || Number(v) > 130) throw new HttpError(400, 'Ages must be whole numbers from 0 to 130.');
  return Number(v);
}
const ageLabel = (min, max) => (min != null && max != null ? (min === max ? `aged ${min}` : `aged ${min} to ${max}`)
  : min != null ? `aged ${min} and over` : max != null ? `aged ${max} and under` : '');

const PERSON_COLS = `ApplicantID, FirstName, MiddleNames, LastName, CONVERT(char(10), DOB, 23) AS DOB, Gender, Address0, Address1, Address2, Address3,
  PhoneNumber, Mobile, Email, ApplicantStatusID, Deceased, CONVERT(char(10), DeceasedDate, 23) AS DeceasedDate, Notes, DeletedAt, DeletedBy,
  Constituancy`;

async function getPerson(reqOrTx, id) {
  const r = await new sql.Request(reqOrTx).input('id', sql.Int, id)
    .query(`SELECT ${PERSON_COLS}, CONVERT(varchar(20), CAST(RowVer AS bigint)) AS Version FROM dbo.Applicants WITH (UPDLOCK) WHERE ApplicantID = @id`);
  return r.recordset[0];
}

function authorize(user, level) {
  if (!user) throw new HttpError(401, 'Please sign in.');
  if (user.level < level) throw new HttpError(403, "You don't have permission to do that.");
}

// ---------- whānau links (dbo.ApplicantRelationships: one row = parent → child) ----------
const LINK_TYPES = ['Birth', 'Whāngai', 'Adopted', 'Step'];
const linkType = (t) => { const v = t ?? 'Birth'; if (!LINK_TYPES.includes(v)) throw new HttpError(400, 'Choose a relationship type: Birth, Whāngai, Adopted or Step.'); return v; };
// Adds parent → child inside a transaction. Rejects self-links, duplicates and loops (a parent who is already the child's
// descendant); asks before a third parent unless confirmed.
async function addLink(tx, user, parentId, childId, type, { confirmExtraParent = false } = {}) {
  if (parentId === childId) throw new HttpError(400, "Someone can't be their own parent.");
  const rq = () => new sql.Request(tx).input('p', sql.Int, parentId).input('c', sql.Int, childId);
  const people = (await rq().query('SELECT ApplicantID, DeletedAt FROM dbo.Applicants WHERE ApplicantID IN (@p, @c)')).recordset;
  if (people.length !== 2 || people.some((x) => x.DeletedAt)) throw new HttpError(404, 'Person not found. Archived people can\'t be linked.');
  const existing = (await rq().query(`SELECT 1 AS x FROM dbo.ApplicantRelationships WHERE Inactive = 0
    AND ((ParentApplicantID = @p AND ChildApplicantID = @c) OR (ParentApplicantID = @c AND ChildApplicantID = @p))`)).recordset;
  if (existing.length) throw new HttpError(409, 'These two people are already linked.');
  const loop = (await rq().query(`WITH d AS (
      SELECT ChildApplicantID AS id, 1 AS depth FROM dbo.ApplicantRelationships WHERE ParentApplicantID = @c AND Inactive = 0
      UNION ALL SELECT r.ChildApplicantID, d.depth + 1 FROM dbo.ApplicantRelationships r JOIN d ON r.ParentApplicantID = d.id
        WHERE r.Inactive = 0 AND d.depth < 40)
    SELECT TOP 1 1 AS x FROM d WHERE id = @p OPTION (MAXRECURSION 50)`)).recordset;
  if (loop.length) throw new HttpError(400, "That person is already one of this person's descendants, so they can't also be their parent.");
  const parents = (await rq().query('SELECT COUNT(*) AS n FROM dbo.ApplicantRelationships WHERE ChildApplicantID = @c AND Inactive = 0')).recordset[0].n;
  if (parents >= 2 && !confirmExtraParent) throw new HttpError(409, `This person already has ${parents} parents linked.`, { extraParent: parents });
  const next = (await new sql.Request(tx).query('SELECT ISNULL(MAX(ApplicantRelationshipAutoID), 0) + 1 AS id FROM dbo.ApplicantRelationships WITH (TABLOCKX, HOLDLOCK)')).recordset[0].id;
  await rq().input('id', sql.Int, next).input('t', sql.NVarChar(20), type)
    .query(`INSERT dbo.ApplicantRelationships (ApplicantRelationshipAutoID, ApplicantRelationshipID, ParentApplicantID, ChildApplicantID, RelationshipType, CreatedDate, Inactive)
      VALUES (@id, @id, @p, @c, @t, SYSUTCDATETIME(), 0)`);
  await audit(tx, user, 'LINK_ADD', next, null, { ParentApplicantID: parentId, ChildApplicantID: childId, RelationshipType: type }, 'ApplicantRelationships');
  return next;
}

async function transaction(fn) {
  const tx = new sql.Transaction(await db());
  await tx.begin();
  try { const result = await fn(tx); await tx.commit(); return result; } catch (e) { await tx.rollback().catch(() => {}); throw e; }
}

const routes = [
  ['GET', /^\/api\/me$/, VIEWER, async ({ user }) => ({ name: user.name, email: user.email, role: user.role })],

  ['GET', /^\/api\/lookups$/, VIEWER, async () => {
    const r = await (await db()).request().query('SELECT ApplicantStatusID AS id, ApplicantStatus AS label FROM dbo.ApplicantStatus WHERE ApplicantStatusID > 0 ORDER BY ApplicantStatusID');
    return { statuses: r.recordset };
  }],

  ['GET', /^\/api\/people$/, VIEWER, async ({ user, url }) => {
    const archived = url.searchParams.get('archived') === '1';
    if (archived && user.level < ADMIN) throw new HttpError(403, 'Only admins can see archived people.');
    const r = await (await db()).request().query(`SELECT a.ApplicantID AS id, a.FirstName AS first, a.MiddleNames AS middle, a.LastName AS last,
      CONVERT(char(10), a.DOB, 23) AS dob, s.ApplicantStatus AS status, a.Deceased AS deceased, CONVERT(char(10), a.DeceasedDate, 23) AS dod, a.Email AS email, a.Mobile AS mobile, ${groupSql('a.')} AS grp
      FROM dbo.Applicants a LEFT JOIN dbo.ApplicantStatus s ON s.ApplicantStatusID = a.ApplicantStatusID
      WHERE a.DeletedAt IS ${archived ? 'NOT ' : ''}NULL`);
    return r.recordset;
  }],

  ['GET', /^\/api\/people\/(\d+)$/, VIEWER, async ({ user, id }) => {
    const pool = await db();
    const person = await getPerson(pool, id);
    if (!person || (person.DeletedAt && user.level < ADMIN)) throw new HttpError(404, 'Person not found.');
    const q = (text) => pool.request().input('id', sql.Int, id).query(text).then((r) => r.recordset);
    const [links, attachments, notes, uploads] = await Promise.all([
      q(`SELECT 'child' AS kind, r.ApplicantRelationshipAutoID AS linkId, r.RelationshipType AS type, a.ApplicantID AS id,
             a.FirstName AS first, a.MiddleNames AS middle, a.LastName AS last, CONVERT(char(10), a.DOB, 23) AS dob, a.Deceased AS deceased
           FROM dbo.ApplicantRelationships r JOIN dbo.Applicants a ON a.ApplicantID = r.ChildApplicantID
           WHERE r.ParentApplicantID = @id AND r.Inactive = 0 AND a.DeletedAt IS NULL
         UNION ALL
         SELECT 'parent', r.ApplicantRelationshipAutoID, r.RelationshipType, a.ApplicantID, a.FirstName, a.MiddleNames, a.LastName, CONVERT(char(10), a.DOB, 23), a.Deceased
           FROM dbo.ApplicantRelationships r JOIN dbo.Applicants a ON a.ApplicantID = r.ParentApplicantID
           WHERE r.ChildApplicantID = @id AND r.Inactive = 0 AND a.DeletedAt IS NULL
         ORDER BY dob`),
      q(`SELECT AttachmentDescription AS description, AttachmentAddress AS path, CONVERT(char(10), Added, 23) AS added
           FROM dbo.Attachments WHERE ApplicantID = @id ORDER BY Added DESC`),
      q('SELECT AllNotes AS text FROM dbo.Notes WHERE ApplicantID = @id ORDER BY NoteID'),
      q(`SELECT FileID AS id, FileName AS name, ContentType AS type, SizeBytes AS size, Description AS description,
           CONVERT(char(10), UploadedAt, 23) AS uploaded, UploadedBy AS uploadedBy
           FROM dbo.Files WHERE ApplicantID = @id AND DeletedAt IS NULL ORDER BY UploadedAt DESC, FileID DESC`),
    ]);
    return { person, links, attachments, notes, files: uploads };
  }],

  ['POST', /^\/api\/people$/, EDITOR, async ({ user, body }) => {
    const data = clean(body);
    return transaction(async (tx) => {
      await checkComplete(tx, data, null);
      if (body.confirmDuplicate !== true) {
        const duplicates = await findDuplicates(tx, data);
        if (duplicates.length) throw new HttpError(409, 'Someone with this name and date of birth is already in Harbour.', { duplicates });
      }
      const next = await new sql.Request(tx).query('SELECT ISNULL(MAX(ApplicantID), 0) + 1 AS id FROM dbo.Applicants WITH (TABLOCKX, HOLDLOCK)');
      const id = next.recordset[0].id;
      const req = new sql.Request(tx).input('id', sql.Int, id).input('by', user.email);
      FIELDS.forEach(([col, type]) => req.input(col, type, data[col]));
      await req.query(`INSERT dbo.Applicants (ApplicantID, ${FIELDS.map(([c]) => c).join(', ')}, UpdatedAt, UpdatedBy)
        VALUES (@id, ${FIELDS.map(([c]) => `@${c}`).join(', ')}, SYSUTCDATETIME(), @by)`);
      await audit(tx, user, 'INSERT', id, null, data);
      // Adding someone as a parent or child of an existing person: the link is made in the same transaction.
      if (body.link) {
        const relative = Number(body.link.relative);
        if (!Number.isInteger(relative) || !['parent', 'child'].includes(body.link.role)) throw new HttpError(400, 'Invalid relationship.');
        const type = linkType(body.link.type);
        if (body.link.role === 'child') await addLink(tx, user, relative, id, type);
        else await addLink(tx, user, id, relative, type, { confirmExtraParent: body.confirmExtraParent === true });
      }
      return { id };
    });
  }],

  ['PUT', /^\/api\/people\/(\d+)$/, EDITOR, async ({ user, id, body }) => {
    const data = clean(body);
    return transaction(async (tx) => {
      const before = await getPerson(tx, id);
      if (!before || before.DeletedAt) throw new HttpError(404, 'Person not found.');
      if (String(body.Version) !== before.Version) throw new HttpError(409, 'Someone else changed this person while you were editing. Reload to see their changes, then make yours again.');
      await checkComplete(tx, data, before);
      const req = new sql.Request(tx).input('id', sql.Int, id).input('by', user.email);
      FIELDS.forEach(([col, type]) => req.input(col, type, data[col]));
      await req.query(`UPDATE dbo.Applicants SET ${FIELDS.map(([c]) => `${c} = @${c}`).join(', ')}, UpdatedAt = SYSUTCDATETIME(), UpdatedBy = @by WHERE ApplicantID = @id`);
      const changedBefore = {}; const changedAfter = {};
      for (const [c] of FIELDS) if (String(before[c] ?? '') !== String(data[c] ?? '')) { changedBefore[c] = before[c]; changedAfter[c] = data[c]; }
      if (Object.keys(changedAfter).length) await audit(tx, user, 'UPDATE', id, changedBefore, changedAfter);
      return { id };
    });
  }],

  // Upload: the request body is the file itself; name and description travel in headers (URI-encoded).
  ['POST', /^\/api\/people\/(\d+)\/files$/, ADMIN, async ({ user, id, req }) => {
    const pool = await db();
    const person = (await pool.request().input('id', sql.Int, id).query('SELECT DeletedAt FROM dbo.Applicants WHERE ApplicantID = @id')).recordset[0];
    if (!person || person.DeletedAt) throw new HttpError(404, 'Person not found.');
    const fileName = header(req, 'x-file-name', 255) || 'file';
    const description = header(req, 'x-file-description', 200);
    const data = await readUpload(req);
    const type = detectType(data, fileName);
    if (!type) throw new HttpError(415, `"${fileName}" isn't a supported file. Upload a PDF, JPG, PNG, HEIC, TIFF or Word document.`);
    const blobName = `${id}/${crypto.randomUUID()}`;
    const blob = files().getBlockBlobClient(blobName);
    await blob.uploadData(data, { blobHTTPHeaders: { blobContentType: type } });
    try {
      return await transaction(async (tx) => {
        const r = await new sql.Request(tx).input('a', sql.Int, id).input('b', blobName).input('n', fileName).input('t', type)
          .input('s', sql.BigInt, data.length).input('d', description).input('by', user.email)
          .query(`INSERT dbo.Files (ApplicantID, BlobName, FileName, ContentType, SizeBytes, Description, UploadedBy)
            OUTPUT INSERTED.FileID AS id VALUES (@a, @b, @n, @t, @s, @d, @by)`);
        const fileId = r.recordset[0].id;
        await audit(tx, user, 'FILE_UPLOAD', fileId, null, { ApplicantID: id, FileName: fileName, ContentType: type, SizeBytes: data.length, Description: description }, 'Files');
        return { id: fileId };
      });
    } catch (e) { await blob.deleteIfExists().catch(() => {}); throw e; }
  }, { raw: true }],

  // Download / preview. Viewing a file is recorded in the audit log, as these are personal documents.
  ['GET', /^\/api\/files\/(\d+)$/, VIEWER, async ({ user, id, url }) => {
    const pool = await db();
    const f = (await pool.request().input('id', sql.Int, id).query(`SELECT f.ApplicantID, f.BlobName, f.FileName, f.ContentType, a.DeletedAt AS PersonArchived
      FROM dbo.Files f JOIN dbo.Applicants a ON a.ApplicantID = f.ApplicantID WHERE f.FileID = @id AND f.DeletedAt IS NULL`)).recordset[0];
    if (!f || (f.PersonArchived && user.level < ADMIN)) throw new HttpError(404, 'File not found.');
    const data = await files().getBlockBlobClient(f.BlobName).downloadToBuffer();
    await audit(pool, user, 'FILE_VIEW', id, null, { ApplicantID: f.ApplicantID }, 'Files');
    const inline = PREVIEWABLE.has(f.ContentType) && url.searchParams.get('download') !== '1';
    const ascii = f.FileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
    return { file: data, headers: {
      'Content-Type': f.ContentType,
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(f.FileName)}`,
      'Cache-Control': 'private, no-store',
      // Uploaded content runs no script in Harbour's origin; PDFs keep the browser's own viewer.
      'Content-Security-Policy': f.ContentType === 'application/pdf' ? "frame-ancestors 'none'" : "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'",
    } };
  }],

  ['GET', /^\/api\/access$/, ADMIN, async ({ user }) => {
    const people = [...(await accessList()).values()].sort((x, y) => ROLE_ORDER.indexOf(x.role) - ROLE_ORDER.indexOf(y.role) || String(x.name).localeCompare(String(y.name)));
    return { me: user.oid || null, people };
  }],

  // Search staff in the tenant (members only, no guests) to give them access.
  ['GET', /^\/api\/access\/search$/, ADMIN, async ({ url }) => {
    const q = (url.searchParams.get('q') || '').trim().slice(0, 64);
    if (q.length < 2) return [];
    const s = q.replace(/'/g, "''");
    const filter = ['displayName', 'givenName', 'surname', 'mail', 'userPrincipalName'].map((f) => `startswith(${f},'${s}')`).join(' or ');
    const r = await graph('GET', `/users?$filter=${encodeURIComponent(filter)}&$select=id,displayName,mail,userPrincipalName,userType,accountEnabled&$top=25`);
    const current = await accessList();
    return r.value.filter((u) => u.userType !== 'Guest' && u.accountEnabled !== false).slice(0, 10)
      .map((u) => ({ id: u.id, name: u.displayName, email: u.mail || u.userPrincipalName, role: current.get(u.id)?.role || null }));
  }],

  // Set someone's role (Admin / Editor / Viewer), or remove their access with role null.
  ['PUT', /^\/api\/access\/([0-9a-f-]{36})$/i, ADMIN, async ({ user, id, body }) => {
    if (!GUID.test(id)) throw new HttpError(400, 'Invalid user.');
    const role = body.role ?? null;
    if (role !== null && !ROLE_ORDER.includes(role)) throw new HttpError(400, 'Choose Admin, Editor or Viewer.');
    if (user.oid && id.toLowerCase() === user.oid.toLowerCase()) throw new HttpError(400, "You can't change your own access. Ask another admin.");
    const target = await graph('GET', `/users/${id}?$select=id,displayName,mail,userPrincipalName,userType`).catch((e) => { if (e.status === 404) throw new HttpError(404, 'User not found.'); throw e; });
    if (!user.oid && [target.mail, target.userPrincipalName].some((e) => e && e.toLowerCase() === String(user.email).toLowerCase())) throw new HttpError(400, "You can't change your own access. Ask another admin.");
    if (target.userType === 'Guest') throw new HttpError(400, 'Only Ngāti Kuri staff accounts can be given access.');
    const before = (await accessList()).get(id)?.role || null;
    await setRole(id, role);
    await audit(await db(), user, 'ACCESS', id, { role: before }, { role, name: target.displayName, email: target.mail || target.userPrincipalName }, 'Access');
    return { id, role };
  }],

  ['DELETE', /^\/api\/files\/(\d+)$/, ADMIN, async ({ user, id }) => {
    const f = await transaction(async (tx) => {
      const row = (await new sql.Request(tx).input('id', sql.Int, id)
        .query('SELECT ApplicantID, BlobName, FileName FROM dbo.Files WITH (UPDLOCK) WHERE FileID = @id AND DeletedAt IS NULL')).recordset[0];
      if (!row) throw new HttpError(404, 'File not found.');
      await new sql.Request(tx).input('id', sql.Int, id).input('by', user.email)
        .query('UPDATE dbo.Files SET DeletedAt = SYSUTCDATETIME(), DeletedBy = @by WHERE FileID = @id');
      await audit(tx, user, 'FILE_DELETE', id, { ApplicantID: row.ApplicantID, FileName: row.FileName }, null, 'Files');
      return row;
    });
    // Blob soft delete keeps the file recoverable for 30 days.
    await files().getBlockBlobClient(f.BlobName).deleteIfExists().catch((e) => console.error('[harbour files] delete', id, e.message));
    return { id };
  }],

  // Link two existing people: { relative, role: 'parent' | 'child', type } — role is what the relative is to this person.
  ['POST', /^\/api\/people\/(\d+)\/links$/, EDITOR, async ({ user, id, body }) => {
    const relative = Number(body.relative);
    if (!Number.isInteger(relative) || !['parent', 'child'].includes(body.role)) throw new HttpError(400, 'Invalid relationship.');
    const type = linkType(body.type);
    const opts = { confirmExtraParent: body.confirmExtraParent === true };
    const linkId = await transaction((tx) => (body.role === 'parent' ? addLink(tx, user, relative, id, type, opts) : addLink(tx, user, id, relative, type, opts)));
    return { linkId };
  }],

  ['PUT', /^\/api\/links\/(\d+)$/, EDITOR, async ({ user, id, body }) => transaction(async (tx) => {
    const type = linkType(body.type);
    const row = (await new sql.Request(tx).input('id', sql.Int, id)
      .query('SELECT RelationshipType FROM dbo.ApplicantRelationships WITH (UPDLOCK) WHERE ApplicantRelationshipAutoID = @id AND Inactive = 0')).recordset[0];
    if (!row) throw new HttpError(404, 'Link not found.');
    await new sql.Request(tx).input('id', sql.Int, id).input('t', sql.NVarChar(20), type)
      .query('UPDATE dbo.ApplicantRelationships SET RelationshipType = @t WHERE ApplicantRelationshipAutoID = @id');
    await audit(tx, user, 'LINK_TYPE', id, { RelationshipType: row.RelationshipType }, { RelationshipType: type }, 'ApplicantRelationships');
    return { linkId: id, type };
  })],

  // Removing a link hides it (Inactive) rather than deleting it.
  ['DELETE', /^\/api\/links\/(\d+)$/, EDITOR, async ({ user, id }) => transaction(async (tx) => {
    const row = (await new sql.Request(tx).input('id', sql.Int, id)
      .query('SELECT ParentApplicantID, ChildApplicantID, RelationshipType FROM dbo.ApplicantRelationships WITH (UPDLOCK) WHERE ApplicantRelationshipAutoID = @id AND Inactive = 0')).recordset[0];
    if (!row) throw new HttpError(404, 'Link not found.');
    await new sql.Request(tx).input('id', sql.Int, id)
      .query('UPDATE dbo.ApplicantRelationships SET Inactive = 1, SetInactiveDate = SYSUTCDATETIME() WHERE ApplicantRelationshipAutoID = @id');
    await audit(tx, user, 'LINK_REMOVE', id, row, null, 'ApplicantRelationships');
    return { linkId: id };
  })],

  ['DELETE', /^\/api\/people\/(\d+)$/, ADMIN, async ({ user, id }) => transaction(async (tx) => {
    const before = await getPerson(tx, id);
    if (!before || before.DeletedAt) throw new HttpError(404, 'Person not found.');
    await new sql.Request(tx).input('id', sql.Int, id).input('by', user.email)
      .query('UPDATE dbo.Applicants SET DeletedAt = SYSUTCDATETIME(), DeletedBy = @by WHERE ApplicantID = @id');
    await audit(tx, user, 'ARCHIVE', id, before, null);
    return { id };
  })],

  ['POST', /^\/api\/people\/(\d+)\/restore$/, ADMIN, async ({ user, id }) => transaction(async (tx) => {
    const before = await getPerson(tx, id);
    if (!before || !before.DeletedAt) throw new HttpError(404, 'Archived person not found.');
    await new sql.Request(tx).input('id', sql.Int, id)
      .query('UPDATE dbo.Applicants SET DeletedAt = NULL, DeletedBy = NULL WHERE ApplicantID = @id');
    await audit(tx, user, 'RESTORE', id, null, { ApplicantID: id });
    return { id };
  })],

  // Membership split for the stats panel (active records only; archived people excluded).
  ['GET', /^\/api\/stats$/, VIEWER, async () => {
    const pool = await db();
    const [r, d] = await Promise.all([
      pool.request().query(`SELECT ${groupSql()} AS grp, COUNT(*) AS n FROM dbo.Applicants WHERE DeletedAt IS NULL GROUP BY ${groupSql()}`),
      pool.request().query(`SELECT COALESCE(s.ApplicantStatus, 'No status') AS status, COUNT(*) AS n
        FROM dbo.Applicants a LEFT JOIN dbo.ApplicantStatus s ON s.ApplicantStatusID = a.ApplicantStatusID
        WHERE a.DeletedAt IS NULL AND a.Deceased = 1 GROUP BY COALESCE(s.ApplicantStatus, 'No status') ORDER BY COUNT(*) DESC`),
    ]);
    const counts = Object.fromEntries(r.recordset.map((x) => [x.grp, x.n]));
    const deceasedBy = d.recordset.map((x) => `${x.status}: ${x.n.toLocaleString('en-NZ')}`).join(' · ');
    return {
      total: r.recordset.reduce((s, x) => s + x.n, 0),
      groups: GROUPS.map((g) => ({ ...g, count: counts[g.key] || 0,
        ...(g.key === 'deceased' && deceasedBy ? { detail: `${g.detail}. ${deceasedBy}` } : {}) })),
    };
  }],

  // Active people, all or one membership group (?group=registered etc.), optionally by age (?ageMin=18&ageMax=), as a CSV for spreadsheets
  // (all fields) or a printable PDF list (no notes).
  ['GET', /^\/api\/export\.(csv|pdf)$/, ADMIN, async ({ user, url, id: format }) => {
    const key = url.searchParams.get('group') || 'all';
    const group = key === 'all' ? null : GROUPS.find((g) => g.key === key);
    if (key !== 'all' && !group) throw new HttpError(400, 'Unknown group to export.');
    const ageMin = ageParam(url, 'ageMin'); const ageMax = ageParam(url, 'ageMax');
    if (ageMin != null && ageMax != null && ageMin > ageMax) throw new HttpError(400, 'The "from" age must not be more than the "to" age.');
    const byAge = ageMin != null || ageMax != null;
    const req = (await db()).request().input('today', sql.Date, nzToday()); if (group) req.input('grp', group.key);
    if (ageMin != null) req.input('ageMin', sql.Int, ageMin); if (ageMax != null) req.input('ageMax', sql.Int, ageMax);
    const where = [group && `${groupSql('a.')} = @grp`, byAge && 'a.DOB IS NOT NULL',
      ageMin != null && `${ageSql('a.')} >= @ageMin`, ageMax != null && `${ageSql('a.')} <= @ageMax`].filter(Boolean).map((c) => ` AND ${c}`).join('');
    const label = Object.fromEntries(GROUPS.map((g) => [g.key, g.label]));
    const r = await req.query(`SELECT a.ApplicantID, a.LastName, a.FirstName, a.MiddleNames, CONVERT(char(10), a.DOB, 23) AS DOB,
      CASE WHEN a.DOB IS NOT NULL THEN ${ageSql('a.')} END AS Age, a.Gender,
      a.Address0, a.Address1, a.Address2, a.Address3, a.PhoneNumber, a.Mobile, a.Email, s.ApplicantStatus AS Status, a.Constituancy AS Constituency, a.Deceased,
      CONVERT(char(10), a.DeceasedDate, 23) AS DeceasedDate, a.Notes, ${groupSql('a.')} AS GroupKey
      FROM dbo.Applicants a LEFT JOIN dbo.ApplicantStatus s ON s.ApplicantStatusID = a.ApplicantStatusID
      WHERE a.DeletedAt IS NULL${where} ORDER BY a.LastName, a.FirstName`);
    const rows = r.recordset.map(({ GroupKey, ...row }) => ({ ...row, Constituency: constituencyName(row.Constituency), Group: label[GroupKey] }));
    const date = new Date().toISOString().slice(0, 10);
    const ages = ageLabel(ageMin, ageMax);
    const filename = `harbour-${group ? group.key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`) : 'all'}-people${ages ? `-${ages.replace(/ /g, '-')}` : ''}-${date}.${format}`;
    let out;
    if (format === 'pdf') {
      out = { file: await peoplePdf(rows, { exportedBy: user.name || user.email, date, group: group?.label, ages }),
        headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${filename}"`, 'Cache-Control': 'no-store' } };
    } else {
      const cols = [...Object.keys(r.recordset.columns).filter((c) => c !== 'GroupKey'), 'Group'];
      // Prefix cells that a spreadsheet would treat as a formula.
      const cell = (v) => { let s = v == null ? '' : v === true ? 'Yes' : v === false ? 'No' : String(v);
        if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
      out = { csv: '\ufeff' + [cols.join(','), ...rows.map((row) => cols.map((c) => cell(row[c])).join(','))].join('\r\n'), filename };
    }
    // Logged only once the file is built, so a failed export leaves no audit entry.
    await transaction((tx) => new sql.Request(tx).input('by', user.email).input('n', String(rows.length)).input('after', JSON.stringify({ format, group: key, ageMin, ageMax }))
      .query("INSERT dbo.AuditLog (ChangedBy, Action, TableName, RecordID, After) VALUES (@by, 'EXPORT', 'Applicants', @n, @after)"));
    return out;
  }],
];

async function handle(req, res, url, user, send) {
  const json = (status, body) => send(res, status, JSON.stringify(body), { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  try {
    // Unauthenticated health check: confirms the database is reachable, returns no data.
    if (req.method === 'GET' && url.pathname === '/api/health') {
      await (await db()).request().query('SELECT 1 AS ok');
      return json(200, { status: 'ok' });
    }
    const route = routes.find(([m, re]) => m === req.method && re.test(url.pathname));
    if (!route) throw new HttpError(404, 'Not found.');
    const [, re, level, fn, opts = {}] = route;
    authorize(user, level);
    // Changes must come from the app itself (a cross-site form can't set this header).
    if (req.method !== 'GET' && req.headers['x-harbour'] !== '1') throw new HttpError(403, 'Request blocked.');
    const match = url.pathname.match(re);
    const body = ['POST', 'PUT'].includes(req.method) && !opts.raw ? await readJson(req) : {};
    const result = await fn({ user, url, body, req, id: match[1] === undefined ? undefined : /^\d+$/.test(match[1]) ? Number(match[1]) : match[1] });
    if (result?.file) return send(res, 200, result.file, result.headers);
    if (result?.csv !== undefined) {
      return send(res, 200, result.csv, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${result.filename}"`, 'Cache-Control': 'no-store' });
    }
    json(200, result);
  } catch (err) {
    if (err instanceof HttpError) return json(err.status, { error: err.message, ...err.extra });
    console.error('[harbour api]', req.method, url.pathname, err);
    if (url.pathname.startsWith('/api/access')) return json(502, { error: "Couldn't reach Microsoft Entra to update access. Please try again." });
    json(500, { error: 'Something went wrong talking to the database. Please try again.' });
  }
}

module.exports = { handle };
