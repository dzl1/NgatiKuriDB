// Copies beneficiary data from BMSData.accdb into Azure SQL, applying clean-up decisions.
// Usage: node migration/migrate.mjs [--dry-run] [--replace]
//   --dry-run  show what would be copied, write nothing
//   --replace  empty the Harbour tables first (needed for a second run)
// Sign-in: uses your az CLI login (DefaultAzureCredential). Needs network access to the SQL server.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import MDBReader from 'mdb-reader';
import sql from 'mssql';
import { classify, readDecisions } from './cleanup.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const args = new Set(process.argv.slice(2));
const DRY = args.has('--dry-run');
const SERVER = process.env.SQL_SERVER || 'sql-ngatikuri-harbour.database.windows.net';
const DATABASE = process.env.SQL_DATABASE || 'harbour';

const reader = new MDBReader(fs.readFileSync(path.join(root, 'data/BMSData.accdb')));
const rows = (n) => reader.getTable(n).getData();
const s = (v) => (v == null || String(v).trim() === '' ? null : String(v).trim());
const d = (v) => (v ? v.toISOString().slice(0, 10) : null);
const dt = (v) => (v ? v.toISOString().slice(0, 19).replace('T', ' ') : null);
const b = (v) => (v ? 1 : 0);

// Clean-up: REMOVE rows by default, plus anything marked REMOVE in the Decision column.
const decisionsFile = path.join(root, 'data/cleanup-review.csv');
const decisions = readDecisions(decisionsFile);
const classified = classify(reader);
for (const c of classified) if (!decisions.has(c.ApplicantID)) decisions.set(c.ApplicantID, c.Action === 'REMOVE' ? 'REMOVE' : 'KEEP');
const removed = new Set([...decisions].filter(([, v]) => v === 'REMOVE').map(([k]) => k));

const applicants = rows('Applicants').filter((a) => !removed.has(a.ApplicantID));
const kept = new Set(applicants.map((a) => a.ApplicantID));
const allRel = rows('ApplicantRelationships');
const relationships = allRel.filter((r) => kept.has(r.ParentApplicantID) && kept.has(r.ChildApplicantID));
const allAtt = rows('Attachments');
const attachments = allAtt.filter((r) => kept.has(r.ApplicantID));
const allNotes = rows('Notes');
const notes = allNotes.filter((r) => kept.has(r.ApplicantID));

const plan = {
  applicants: { source: applicants.length + removed.size, removed: removed.size, copied: applicants.length },
  relationships: { source: allRel.length, skipped: allRel.length - relationships.length, copied: relationships.length },
  attachments: { source: allAtt.length, skipped: allAtt.length - attachments.length, copied: attachments.length },
  notes: { source: allNotes.length, skipped: allNotes.length - notes.length, copied: notes.length },
};
console.table(plan);
if (DRY) { console.log('Dry run – nothing written.'); process.exit(0); }

const pool = await sql.connect({ server: SERVER, database: DATABASE, options: { encrypt: true },
  authentication: { type: 'azure-active-directory-default', options: {} }, requestTimeout: 120000 });

const schema = fs.readFileSync(path.join(here, 'schema.sql'), 'utf8').split(/\n\s*\n/).map((x) => x.replace(/^--.*$/gm, '').trim()).filter(Boolean);
for (const stmt of schema) await pool.request().batch(stmt);

const existing = (await pool.request().query('SELECT COUNT(*) n FROM dbo.Applicants')).recordset[0].n;
if (existing && !args.has('--replace')) { console.error(`dbo.Applicants already has ${existing} rows. Re-run with --replace to reload.`); process.exit(1); }

const tx = new sql.Transaction(pool);
await tx.begin();
try {
  if (args.has('--replace')) for (const t of ['Notes', 'Attachments', 'ApplicantRelationships', 'Applicants', 'Staff', 'Hapu', 'ApplicantStatus'])
    await new sql.Request(tx).batch(`DELETE FROM dbo.${t}`);

  // Loads rows with INSERT … SELECT FROM OPENJSON, in chunks (simpler and more predictable than TDS bulk copy).
  const bulk = async (name, columns, data) => {
    const cols = columns.map(([c]) => `[${c}]`).join(', ');
    const withClause = columns.map(([c, type]) => `[${c}] ${type} '$."${c}"'`).join(', ');
    for (let i = 0; i < data.length; i += 1000) {
      const json = JSON.stringify(data.slice(i, i + 1000).map((r) => Object.fromEntries(columns.map(([c], k) => [c, r[k] ?? null]))));
      await new sql.Request(tx).input('j', sql.NVarChar(sql.MAX), json)
        .query(`INSERT dbo.${name} (${cols}) SELECT ${cols} FROM OPENJSON(@j) WITH (${withClause})`);
    }
  };
  const N = (n) => `nvarchar(${n})`; const MAX = 'nvarchar(max)';
  const INT = 'int', BIT = 'bit', DATE = 'date', DT = 'datetime2(0)';

  await bulk('ApplicantStatus', [['ApplicantStatusID', INT], ['ApplicantStatus', N(100)], ['StatusType', N(2)]],
    rows('ApplicantStatus').map((r) => [r.ApplicantStatusID, s(r.ApplicantStatus), s(r.StatusType)]));
  await bulk('Hapu', [['HapuID', INT], ['HapuName', N(100)]], rows('Hapu').map((r) => [r.HapuID, s(r.HapuName)]));
  await bulk('Staff', [['StaffID', INT], ['StaffName', N(100)], ['EmailAddress', N(200)], ['Inactive', BIT]],
    rows('Staff').map((r) => [r.StaffID, s(r.StaffName), s(r.EmailAddress), b(r.Inactive)]));

  await bulk('Applicants', [
    ['ApplicantID', INT], ['LastName', N(100)], ['FirstName', N(100)], ['MiddleNames', N(120)], ['DOB', DATE], ['Gender', N(2)],
    ['Address0', N(100)], ['Address1', N(100)], ['Address2', N(100)], ['Address3', N(100)], ['PhoneNumber', N(40)], ['Mobile', N(40)],
    ['FaxNumber', N(40)], ['Email', N(200)], ['ApplicantStatusID', INT], ['Inactive', BIT], ['SetInactiveBy', INT],
    ['SetInactiveDate', DT], ['SetInactiveReasonID', INT], ['FollowupDateTime', DT], ['FollowupDate', DATE],
    ['FollowupTime', N(30)], ['Notes', MAX], ['NoteAddedDate', DT], ['NoteAddedBy', INT], ['AddressLocked', BIT],
    ['AddressLockedToApplicantID', INT], ['ApprovedDate', DT], ['RejectedDate', DT], ['HapuID', INT],
    ['Constituancy', N(2)], ['Deceased', BIT], ['DeceasedDate', DATE]],
  applicants.map((a) => [a.ApplicantID, s(a.LastName), s(a.FirstName), s(a.MiddleNames), d(a.DOB), s(a.Gender), s(a.Address0), s(a.Address1),
    s(a.Address2), s(a.Address3), s(a.PhoneNumber), s(a.Mobile), s(a.FaxNumber), s(a.Email), a.ApplicantStatusID, b(a.Inactive), a.SetInactiveBy,
    dt(a.SetInactiveDate), a.SetInactiveReasonID, dt(a.FollowupDateTime), d(a.FollowupDate), s(a.FollowupTime), s(a.Notes), dt(a.NoteAddedDate),
    a.NoteAddedBy, b(a.AddressLocked), a.AddressLockedToApplicantID, dt(a.ApprovedDate), dt(a.RejectedDate), a.HapuID, s(a.Constituancy),
    b(a.Deceased), d(a.DeceasedDate)]));

  await bulk('ApplicantRelationships', [['ApplicantRelationshipAutoID', INT], ['ApplicantRelationshipID', INT], ['ParentApplicantID', INT],
    ['ChildApplicantID', INT], ['RelationshipType', N(20)], ['CreatedDate', DT], ['CreatedBy', INT], ['Inactive', BIT],
    ['SetInactiveBy', INT], ['SetInactiveDate', DT], ['SetInactiveReasonID', INT]],
  relationships.map((r) => [r.ApplicantRelationshipAutoID, r.ApplicantRelationshipID, r.ParentApplicantID, r.ChildApplicantID, s(r.RelationshipType),
    dt(r.CreatedDate), r.CreatedBy, b(r.Inactive), r.SetInactiveBy, dt(r.SetInactiveDate), r.SetInactiveReasonID]));

  await bulk('Attachments', [['AttachmentID', INT], ['ApplicantID', INT], ['ProjectID', INT], ['AttachmentAddress', MAX],
    ['AttachmentDescription', N(100)], ['Added', DT], ['AddedBy', INT], ['ApprovedApplicationForm', BIT], ['WordMergeDoc', BIT],
    ['FundApplicationID', INT]],
  attachments.map((r) => [r.AttachmentID, r.ApplicantID, r.ProjectID, s(r.AttachmentAddress), s(r.AttachmentDescription), dt(r.Added), r.AddedBy,
    b(r.ApprovedApplicationForm), b(r.WordMergeDoc), r.FundApplicationID]));

  await bulk('Notes', [['ApplicantID', INT], ['AllNotes', MAX], ['FundApplicationID', INT]],
    notes.map((r) => [r.ApplicantID, s(r.AllNotes), r.FundApplicationID]));

  const who = (await new sql.Request(tx).query('SELECT SUSER_SNAME() AS u')).recordset[0].u;
  await new sql.Request(tx).input('who', who).input('after', JSON.stringify({ plan, removedIds: [...removed].sort((x, y) => x - y) }))
    .query(`INSERT dbo.AuditLog (ChangedBy, Action, TableName, After) VALUES (@who, 'MIGRATE', 'Applicants', @after)`);
  await tx.commit();
} catch (e) {
  console.error('Migration failed, rolling back:', e.message, e.originalError?.info?.message ?? '', e.precedingErrors?.map((x) => x.message).join(' | ') ?? '');
  await tx.rollback().catch(() => {});
  process.exit(1);
}

const check = (await pool.request().query(`SELECT
  (SELECT COUNT(*) FROM dbo.Applicants) applicants, (SELECT COUNT(*) FROM dbo.ApplicantRelationships) relationships,
  (SELECT COUNT(*) FROM dbo.Attachments) attachments, (SELECT COUNT(*) FROM dbo.Notes) notes`)).recordset[0];
const ok = check.applicants === plan.applicants.copied && check.relationships === plan.relationships.copied
  && check.attachments === plan.attachments.copied && check.notes === plan.notes.copied;
console.log('In Azure SQL:', check, ok ? '✓ counts match' : '✗ COUNT MISMATCH');
await pool.close();
process.exit(ok ? 0 : 1);
