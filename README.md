# Harbour — Ngāti Kuri beneficiary records

Harbour is a web app for Ngāti Kuri staff to find, add and update beneficiary records, their whakapapa links and their documents. It replaced the old Access database (BMSData) in December 2026. It runs in Microsoft Azure in New Zealand North (Auckland), and staff sign in with their Ngāti Kuri Microsoft account.

**Live app:** https://app-ngatikuri-harbour.azurewebsites.net

- [Part 1 — Using Harbour](#part-1--using-harbour) (for staff)
- [Part 2 — Running Harbour](#part-2--running-harbour) (for whoever maintains it)

---

# Part 1 — Using Harbour

## Signing in

Open the live app and click **Sign in with Microsoft**, using your @ngatikuri.iwi.nz account. Only staff who have been given a Harbour role can get in. Anyone else is stopped by Microsoft before reaching Harbour. If you can't sign in, ask a Harbour Admin to give you access (see [Managing access](#managing-access)).

A loading screen shows while your records load. Your name and role appear in the top bar. **Sign out** is at the top right.

## Roles

| Role | Can |
|---|---|
| **Viewer** | Search and view people, their whānau links and files; open and download files |
| **Editor** | Everything a Viewer can do, plus add and edit people, set constituency, and add, change and remove whānau links |
| **Admin** | Everything an Editor can do, plus archive and restore people, see archived people, export (CSV or PDF), add and remove files, and manage who has access |

Current members (December 2026): **Admins**: davel@ and renee@ (Renee is the database administrator). **Editors** and **Viewers**: none yet.

## The main screen

### Membership chart

The donut at the top splits everyone who isn't archived into **Registered, Unregistered, Application in progress, Non-beneficiary, Other** and **Deceased**.

- Each person is counted once. Anyone recorded as deceased is in **Deceased**, whatever their status, so the other groups count living people only.
- Hover over a slice or legend row to see its count and percentage. Hover over Deceased to see how deceased people split by status.
- **Click a slice or legend row to filter the people list** to that group. Click it again, or the × on the "Showing:" chip, to clear the filter.
- **Hide** / **Show** collapses the chart. Harbour remembers your choice.

### People list

- **Search** by first, middle or last name, email, mobile number or record ID. Macrons are optional, so "ngati" finds "Ngāti".
- **Sort** by last name (A–Z or Z–A) or by date of birth.
- The list shows 200 people at a time. Click **Show more** for the next 200.
- Admins can tick **Archived** to see archived people instead.

### A person's profile

Click a person to open their profile:

- **Name, date of birth and age**, status and a Deceased tag if relevant. An archived person shows a banner, and Admins get a **Restore** button.
- **Contact details**: address, phone, mobile, email, gender, **constituency** and record ID.
- **Whānau links**: their Parents and Children (see [Whānau links](#whānau-links-whakapapa)).
- **Notes**.
- **Files**: uploaded documents, with **Open** (PDF, JPG, PNG) and **Download**.
- **Original Access attachments**: where files were stored in the old system. The files themselves weren't moved.

## Adding and editing people

Editors and Admins click **+ Add person**, or **Edit** on a profile. Harbour checks everything before saving. If something is wrong, the field is outlined in red and the problem is listed at the top of the form.

**A new person must have:**
- first name and last name (placeholders like "Unknown", "TBC", "N/A", "?" or "New" are rejected)
- date of birth (not in the future and not before 1850)
- status
- at least one way to contact them (address, phone, mobile or email), unless they're deceased

Constituency, gender, middle names and notes are optional. A date of death can't be before the date of birth.

**Older records** brought across from Access are often incomplete. They can still be edited and saved, and the form lists what's missing. But a required field that already has a value can't be cleared. All *new* records must be complete.

**Duplicates:** if someone with the same first name, last name and date of birth already exists (including archived people), Harbour shows them before adding. You can open them to check, or click **They're a different person. Add anyway**.

**Constituency** is chosen from **General**, **Muriwhenua** or **Ngāti Kuri Rohe**. In Access it was a one-letter code. G, A and B show as General, M as Muriwhenua and T as Ngāti Kuri Rohe. An existing A or B code is kept, shown as "General (old code A)", unless someone chooses a new value.

## Whānau links (whakapapa)

Each link says **this person is the parent of that person**, with a relationship type:

| Type | Meaning |
|---|---|
| **Birth (whakapapa)** | Birth parent. This is the default |
| **Whāngai** | Whāngai parent |
| **Adopted** | Adoptive parent |
| **Step** | Step-parent |

The 3,607 links brought from Access have no type. They show **Type not recorded** until someone chooses one from the dropdown.

**On a profile, Editors and Admins can:**
- **change a link's type** with the dropdown next to the relative
- **Remove** a link. The link is hidden, not deleted, and neither person is deleted
- click **+ Add parent** or **+ Add child**, then:
  1. **search Harbour** by name, record ID or date of birth, and click **Link as parent/child** to link someone who's already there, or
  2. click **Add a new person as parent/child**. This opens the Add person form with a Relationship section, and **all the usual required fields apply**. A new child's surname starts as the parent's, and **Use [name]'s address** copies the relative's address. The person and the link are saved together, and you return to the relative's profile, ready to add the next one. If the duplicate check finds a match, **Link this person instead** links the existing record rather than creating a second one.

**Harbour won't:**
- link someone to themselves
- link the same two people twice
- create a loop (making someone the parent of their own ancestor)

It asks before adding a **third parent**, for example a whāngai parent alongside two birth parents.

## Files

Admins add files on the **Add person** or **Edit** form, under **Files**:

- Choose files or drag them in. **PDF, JPG, PNG, HEIC, TIFF and Word** documents are accepted, up to **25 MB each**, with an optional description (for example "Birth certificate").
- To remove a file, click **Remove**. The file is marked "Will be removed when you save", and **Undo** takes it back.
- **Nothing changes until you save.** **Cancel** discards new files and removals.
- When adding a person, the files upload once the person has been saved. If an upload fails, the person is still saved, and the Edit form reopens with the failed files ready to try again.

Files are checked by their actual contents, so a renamed file of another type is rejected. Files can only be opened through Harbour by someone signed in, never through a public link. A removed file can be recovered by an Azure administrator for 30 days.

## Archiving, restoring and exporting (Admins)

- **Archive person**, at the bottom of a profile, hides someone from the list and the chart. Nothing is deleted.
- Tick **Archived** in the list to find archived people, then click **Restore** on their profile.
- **Export** in the top bar downloads active people. First choose **who**: all people, or one membership group (Registered, Unregistered, Application in progress, Non-beneficiary, Other, Deceased; the same groups as the Membership chart). Optionally set an **age** range (from, to, or both; for example from 18 with "to" blank for 18 and over). It starts on the group and ages the list is filtered to. Then choose a format:
  - **CSV**: every field, including notes, for use in a spreadsheet.
  - **PDF**: a printable A4 landscape list (ID, name, date of birth, gender, status, address, phones, email, date of death) marked confidential on every page. Notes are left out.

  Each export is recorded in the audit log with its format, group, ages and the number of people. Both formats include Age and Constituency (shown as General, Muriwhenua or Ngāti Kuri Rohe; old codes A and B as General), and the CSV also has a Group column.

  **Age** is in completed years as of today (NZ time). For deceased people it is their age at death when the date of death is recorded. When an age filter is set, people with no date of birth are left out. The people list has the same **Age from / to** boxes, which combine with the Membership group filter and search, and the list count says how many were left out for having no date of birth.

## Managing access

Admins click **Manage access** in the top bar (`/admin`):

- **Give someone access:** search Ngāti Kuri staff by name or email, choose **Viewer, Editor or Admin**, and click **Add**.
- **People with access:** change someone's role with the dropdown, or click **Remove**. Making someone an Admin, or removing access, asks for confirmation.
- **You can't change your own access**, so there's always at least one Admin. Guest or external accounts can't be added.
- Changes take effect **the next time that person signs in**. For an urgent removal, also choose **Revoke sessions** on the person in the Microsoft Entra admin centre, so they're signed out straight away.

## What's recorded

Every change is written to the audit log (`dbo.AuditLog`): who did it, when, and the before and after values. This covers adding, editing, archiving, restoring and exporting people, adding, retyping and removing whānau links, uploading, removing and **opening** files, and access changes.

---

# Part 2 — Running Harbour

## How it fits together

```
Staff browser ──► App Service sign-in (Microsoft Entra ID, role from group membership)
                     │
                     ▼
                app-ngatikuri-harbour (Node 24: server.js + api.js)
                     │  managed identity, no stored passwords
        ┌────────────┼──────────────────────────┬───────────────────────────┐
        ▼            ▼                          ▼                           ▼
   Azure SQL      Blob Storage               Microsoft Graph            Audit log
   (private       (person-files; app         (the 3 Harbour groups      (dbo.AuditLog
    endpoint)      subnet only)               only, plus staff search)   in Azure SQL)
```

- **Sign-in:** App Service Authentication (Easy Auth) handles Microsoft sign-in and passes the user to the app in the `X-MS-CLIENT-PRINCIPAL` header. Azure removes any copy of that header a browser sends, so it can't be faked. The app reads the `Harbour.Viewer/Editor/Admin` role from it. The Harbour app registration has *assignment required* switched on, so only members of the three groups can sign in.
- **Database:** Azure SQL accepts Microsoft Entra authentication only. Public network access is off, and the app connects through a private endpoint inside the virtual network.
- **Files:** Blob Storage has public access and access keys switched off. It only accepts traffic from the app's subnet (VNet service endpoint), authenticated as the app's managed identity.
- **Access management:** the three groups sit in an Entra administrative unit, **Harbour access**. The app's managed identity is *Groups Administrator* for that unit only, so it can change those three groups and nothing else in the tenant. It also has the Graph `User.ReadBasic.All` permission (names and emails) for the staff search.
- **Sign-in consent:** basic sign-in permissions (openid, profile, email) have been approved once for the whole organisation, so staff don't see a "needs admin approval" message. If that message ever appears, a Global Admin can approve again in the Entra admin centre: Enterprise applications → Harbour → Permissions → **Grant admin consent**.

## Azure resources (resource group `rg-ngatikuri-harbour`, New Zealand North)

| Resource | Purpose |
|---|---|
| `app-ngatikuri-harbour` on `asp-ngatikuri-harbour` (Linux B1, Node 24 LTS) | The web app. Has a managed identity and VNet integration, and routes all outbound traffic through the virtual network. |
| `sql-ngatikuri-harbour` / database `harbour` (Basic, 2 GB) | All records. Entra authentication only, no public network access. |
| `vnet-ngatikuri-harbour` (subnets `snet-app`, `snet-pe`), `pe-sql-harbour`, private DNS zone `privatelink.database.windows.net` | Private network between the app and the database. `snet-app` also has the Microsoft.Storage service endpoint. |
| `stngatikuriharbour` / container `person-files` (Standard LRS, Hot) | Uploaded files. 30-day soft delete for files and containers. The app has *Storage Blob Data Contributor* on this account. |
| Entra app registration **Harbour** | Sign-in. App roles `Harbour.Admin/Editor/Viewer` are assigned to the groups **Harbour Admins / Editors / Viewers**. |
| Entra administrative unit **Harbour access** | Holds the three groups. The app's identity is Groups Administrator for this unit only. |
| Budget `harbour-monthly` | Emails davel@ when spending approaches NZ$60 a month. |

**Cost:** about NZ$45–50 a month (App Service B1, SQL Basic, SQL private endpoint). File storage adds about NZ$0.04 per GB per month. Storage uses a service endpoint rather than a second private endpoint (about NZ$13 a month) to stay under the NZ$60 budget. The subscription runs on Microsoft nonprofit (sponsorship) credits. Check the balance and renewal date at microsoftazuresponsorships.com.

**Renew before December 2028:** the sign-in client secret (app setting `MICROSOFT_PROVIDER_AUTHENTICATION_SECRET`) was created on 1 December 2026 and expires after two years.

### App settings

| Setting | Set by | Used for |
|---|---|---|
| `SQL_SERVER`, `SQL_DATABASE` | `infra/provision.sh` | Database connection |
| `FILES_ACCOUNT`, `FILES_CONTAINER` | `infra/provision.sh` | File storage |
| `GROUP_ADMINS`, `GROUP_EDITORS`, `GROUP_VIEWERS` | `infra/entra.sh` | Group IDs for Manage access |
| `MICROSOFT_PROVIDER_AUTHENTICATION_SECRET` | `infra/entra.sh` | Sign-in (Easy Auth) |
| `WEBSITE_VNET_ROUTE_ALL=1` | `infra/provision.sh` | Send outbound traffic through the virtual network |

## Project layout

```
server.js               web server: serves public/, reads the signed-in user, protects /people and /admin, routes /api
api.js                  API: people, validation, whānau links, files, stats, export, access management, audit log
export-pdf.js           Builds the PDF export (PDFKit)
fonts/                  Noto Sans (OFL licence), embedded in the PDF so macrons display
public/index.html       home page (Sign in with Microsoft)
public/app.html         main app (list, chart, profile, forms)      → public/assets/app.js
public/admin.html       Manage access (Admins)                       → public/assets/admin.js
public/no-access.html   shown to a signed-in user with no Harbour role
public/assets/          styles.css, home.js, favicon
infra/provision.sh      creates the Azure resources (re-runnable)
infra/entra.sh          groups, app registration, roles, sign-in, consent, admin unit (re-runnable)
infra/apply-schema.sh   applies migration/schema.sql (briefly opens SQL to your IP, then closes it)
migration/              schema.sql, the one-off Access import (migrate.mjs, cleanup.mjs), apply-schema.mjs
data/                   original Access file and clean-up lists — personal information, ignored by git
```

## API

Every route needs a signed-in user with at least the role shown. Requests that change data must also send the header `X-Harbour: 1`, which blocks forms submitted from other websites.

| Route | Role | Purpose |
|---|---|---|
| `GET /api/health` | none | Checks the database is reachable (no data) |
| `GET /api/me`, `GET /api/lookups` | Viewer | Current user; status list |
| `GET /api/people[?archived=1]` | Viewer (archived: Admin) | People list |
| `GET /api/people/:id` | Viewer | Profile with links, notes, files and old attachments |
| `GET /api/stats` | Viewer | Membership chart counts |
| `POST /api/people` | Editor | Add a person, optionally linked to a relative (`link: {role, relative, type}`) |
| `PUT /api/people/:id` | Editor | Edit a person (checks `Version` so two people editing at once don't overwrite each other) |
| `POST /api/people/:id/links` | Editor | Link an existing person as parent or child |
| `PUT /api/links/:id`, `DELETE /api/links/:id` | Editor | Change a link's type; remove a link (sets `Inactive`) |
| `GET /api/files/:id[?download=1]` | Viewer | Open or download a file (recorded in the audit log) |
| `POST /api/people/:id/files`, `DELETE /api/files/:id` | Admin | Upload a file (the request body is the file); remove a file |
| `DELETE /api/people/:id`, `POST /api/people/:id/restore` | Admin | Archive; restore |
| `GET /api/export.csv?group=&ageMin=&ageMax=` | Admin | CSV export (`group`: `all` or a group key such as `registered`; ages optional, 0–130) |
| `GET /api/export.pdf?group=&ageMin=&ageMax=` | Admin | PDF export (same choices) |
| `GET /api/access`, `GET /api/access/search?q=`, `PUT /api/access/:userId` | Admin | Manage access |

## Main database tables

| Table | Holds |
|---|---|
| `Applicants` | People. `ApplicantStatusID` → `ApplicantStatus`. `Constituancy` (Access spelling) holds G/M/T, or A/B from Access. `DeletedAt/DeletedBy` = archived. `RowVer` stops two editors overwriting each other. |
| `ApplicantRelationships` | Whānau links: `ParentApplicantID` → `ChildApplicantID`, `RelationshipType`, `Inactive` (removed) |
| `Files` | Uploaded files (stored in Blob Storage under `BlobName`). `DeletedAt` = removed |
| `Attachments` | File paths from Access (read-only) |
| `Notes` | Notes from Access (read-only, shown with the person's notes) |
| `AuditLog` | Every change and file view: who, when, action, table, record, before/after JSON |

## Running locally

```sh
npm install
npm run dev          # http://localhost:8765, simulated Admin sign-in
```

The pages load, but data won't: the database only accepts connections from the app's private network, and file storage only from the app's subnet.

## Deploying

Build the package in a clean folder, so only the app and its production dependencies are included:

```sh
rm -rf /tmp/harbour && mkdir -p /tmp/harbour/app
cp -R server.js api.js export-pdf.js fonts package.json package-lock.json public /tmp/harbour/app/
(cd /tmp/harbour/app && npm ci --omit=dev && zip -qr ../harbour.zip .)
az webapp deploy -g rg-ngatikuri-harbour -n app-ngatikuri-harbour --src-path /tmp/harbour/harbour.zip --type zip --clean true
curl https://app-ngatikuri-harbour.azurewebsites.net/api/health   # {"status":"ok"}
```

The startup command is `node server.js`. Never include `data/` in a deployment: it holds the original Access file and clean-up lists with personal information.

## Changing the database schema

Add the change to `migration/schema.sql`. Each statement must be safe to run again (for example `IF OBJECT_ID(...) IS NULL`), and statements are separated by a blank line. Then run:

```sh
bash infra/apply-schema.sh
```

It opens the SQL server to your current IP address only, applies the schema, and closes public access again even if something fails. Check that the last lines say `Public network access: Disabled` and `Firewall rules left: 0`. Apply schema changes **before** deploying code that depends on them.

## Re-running the setup scripts

`infra/provision.sh` (Azure resources) and `infra/entra.sh` (groups, sign-in, consent, administrative unit) check what already exists before changing anything, so they're safe to run again. They need the Azure CLI signed in as a Global Admin / subscription Owner in the Ngāti Kuri tenant. The `ADMINS`, `EDITORS` and `VIEWERS` lists at the top of `entra.sh` only *add* people. Use Manage access to change or remove roles.

## Data migration (December 2026)

Copied from `BMSData.accdb`:
- 5,316 people (48 blank or placeholder entries removed; see `data/cleanup-review.csv`)
- 3,607 whānau links
- 1,682 attachment records (the files themselves weren't moved; their original paths are kept)
- 47 notes

The old import lists (Beneficaries, Pending) weren't copied. Names that weren't found in the main table are in `data/unmatched-legacy-names.csv`.

### Known data issues

- **Incomplete records:** many people from Access have no date of birth, status or contact details. Harbour allows these to stay but doesn't let new records be incomplete.
- **Possible duplicates:** 23 possible duplicate pairs and 38 unnamed linked children were kept for review. There's no merge feature yet.
- **Relationship types:** every link from Access is "Type not recorded".
- **Self-link:** person ID **4712** is linked as their own parent (link 1687). Remove it from their profile.
- **Constituency codes A and B** (258 people) are always labelled General in the old electoral mailing list. What they meant is unknown, so they're shown as General and kept as recorded.
- **Hapū:** the Access `HapuID` field was copied, but the hapū list in Access was empty, so Harbour doesn't show it.
