# Harbour — Ngāti Kuri beneficiary records

Harbour is a web app for Ngāti Kuri staff to find, add and update beneficiary records. It runs in Microsoft Azure (New Zealand North) and staff sign in with their Ngāti Kuri Microsoft account.

**Live app:** https://app-ngatikuri-harbour.azurewebsites.net

## Who can do what

Access is controlled by three security groups in Microsoft Entra ID (Ngāti Kuri tenant). Add or remove people in these groups; no app change is needed. Anyone not in a group cannot sign in.

| Group | Role | Can |
|---|---|---|
| Harbour Viewers | Viewer | Search and view people; open and download their files |
| Harbour Editors | Editor | + add and edit people |
| Harbour Admins | Admin | + archive/restore people, export CSV, upload and delete files, manage who has access |

Current members (Dec 2026): **Admins** — davel@, renee@ (Renee is the database administrator). **Editors** and **Viewers** — none yet. The lists are also kept in `infra/entra.sh`.

To give someone access, an Admin opens **Manage access** (top bar, `/admin`), searches for the staff member and chooses Viewer, Editor or Admin. The same page changes or removes access. Changes apply the next time that person signs in; someone already signed in keeps their old role until their session ends, so for an urgent removal also use *Revoke sessions* on the user in the Entra admin centre. Admins can't change their own access (so there is always at least one Admin), guests can't be added, and every change is recorded in `dbo.AuditLog` (TableName `Access`).

How it works: the three groups sit in an Entra administrative unit, **Harbour access**. The app's managed identity is *Groups Administrator* for that unit only, so it can change those three groups and nothing else in the tenant. It also has Graph `User.ReadBasic.All` (read names and emails) for the staff search. Set up by `infra/entra.sh`; the group IDs are in app settings `GROUP_ADMINS`, `GROUP_EDITORS`, `GROUP_VIEWERS`.

Groups can also still be edited directly in the Entra admin centre (Groups → Harbour …) or via the lists in `infra/entra.sh`.

Sign-in permission (name, email) has been approved once for the whole organisation, so staff don't see a "needs admin approval" message. If that message ever reappears, a Global Admin can re-grant it under Enterprise applications → Harbour → Permissions → *Grant admin consent*.

Archiving hides a person from the list; admins can restore them from **Archived**. Every add, edit, archive, restore, export, file upload, file delete and file view is recorded in `dbo.AuditLog` (who, when, what changed).

## Using the app

- **Membership chart** — the donut at the top splits active (not archived) people into Registered, Unregistered, Application in progress, Non-beneficiary, Other and **Deceased**. Each person is counted once: anyone recorded as deceased is in Deceased whatever their status, so the other groups are living people only. Hover over Deceased to see how they split by status. Click a slice or legend row to filter the people list to that group; click it again or the × on the "Showing:" chip to clear it.
- **Adding people** — a new person needs a first and last name, date of birth, status, and at least one way to contact them (address, phone, mobile or email; not needed if deceased). Placeholder names such as "Unknown", "TBC", "?" or "New" are rejected. Dates of birth before 1850, and dates of death before the date of birth, are rejected.
- **Editing older records** — many migrated records are incomplete. They can still be saved (the form lists what's missing), but a required field that already has a value can't be cleared.
- **Duplicates** — if someone with the same first name, last name and date of birth already exists (including archived people), Harbour shows them and asks before adding.
- **Whānau links** — each link is one row in `dbo.ApplicantRelationships` (parent → child) with a type: Birth (whakapapa), Whāngai, Adopted or Step. Links from Access have no type ("Type not recorded") until someone sets one. Editors and Admins use **+ Add parent** / **+ Add child** on a profile to search Harbour and link an existing person, or to add a new person who is linked in the same step (all the usual required fields apply; a child can copy the parent's address). Harbour won't link someone to themselves, link two people twice, or make a loop (a parent who is already the child's descendant), and asks before adding a third parent. Removing a link hides it (`Inactive`) rather than deleting it; adding, retyping and removing links are recorded in the audit log.
- **Files** — admins add files (PDFs, JPG/PNG/HEIC/TIFF images and Word documents, up to 25 MB each, with an optional description) and mark files for removal on the **Add person** or **Edit** form; nothing changes until the form is saved, and Cancel discards it. The profile view lists files read-only. Files are checked by their contents, not just their name. Everyone with access can open (PDF, JPG, PNG) or download them; files are only reachable through Harbour, never by a public link. Deleted files can be recovered by an Azure administrator for 30 days (blob soft delete). The paths of files from the old Access database are listed separately as "Original Access attachments"; those files were not moved.

## Azure resources (resource group `rg-ngatikuri-harbour`)

| Resource | Purpose |
|---|---|
| `sql-ngatikuri-harbour` / `harbour` | Azure SQL Database (Basic). Microsoft Entra sign-in only, no public network access — reached through a private endpoint. |
| `app-ngatikuri-harbour` on `asp-ngatikuri-harbour` (Linux B1, Node 24) | The web app. Signs in via App Service Authentication; connects to SQL with its managed identity (no stored database passwords). |
| `vnet-ngatikuri-harbour`, `pe-sql-harbour`, private DNS zone | Private network between the app and the database. |
| `stngatikuriharbour` / container `person-files` | Blob Storage (Standard LRS, Hot) for uploaded person files. No public access and no access keys; only accepts traffic from the app's subnet (VNet service endpoint) and the app's managed identity (Storage Blob Data Contributor). 30-day soft delete for files and containers. |
| Entra app registration **Harbour** | Sign-in, app roles `Harbour.Admin/Editor/Viewer` assigned to the groups above. |
| Budget `harbour-monthly` | Emails davel@ when spend approaches NZ$60/month. |

The subscription runs on Microsoft nonprofit (sponsorship) credits. Check the balance and renewal date at microsoftazuresponsorships.com.

Estimated running cost is about NZ$45–50/month (App Service B1, SQL Basic, SQL private endpoint). File storage adds about NZ$0.04 per GB per month; a service endpoint was used for storage instead of a second private endpoint (about NZ$13/month) to stay within the NZ$60 budget.

**Renew before December 2028:** the sign-in client secret (setting `MICROSOFT_PROVIDER_AUTHENTICATION_SECRET`) expires two years after it was created on 1 Dec 2026.

## Project layout

```
server.js            web server: serves public/, enforces sign-in, routes /api
api.js               API (people list, profile, add, edit, archive, restore, export, stats, files),
                     validation rules + audit log
public/              home page, app page, admin (manage access) page, styles and browser code
infra/provision.sh   creates the Azure resources (re-runnable)
infra/entra.sh       creates groups, app registration, roles and sign-in (re-runnable)
infra/apply-schema.sh  applies migration/schema.sql (briefly opens SQL to your IP, then closes it)
migration/           schema and one-off import from the old Access database
```

## Running locally

```sh
npm install
npm run dev          # http://localhost:8765, simulated Admin sign-in
```

Without a database connection the app loads but shows errors. The database only accepts connections from the app's private network, and file storage only from the app's subnet, so neither can be reached from a laptop by default.

### Changing the database schema

Add the change to `migration/schema.sql` (each statement must be re-runnable, e.g. `IF OBJECT_ID(...) IS NULL`), then run:

```sh
bash infra/apply-schema.sh
```

It opens the SQL server to your current IP only, applies the schema, and closes public access again even if something fails. Check the last lines say `Public network access: Disabled` and `Firewall rules left: 0`. Apply schema changes **before** deploying code that depends on them.

## Deploying

Build the package in a clean folder so only the app and its production dependencies are included:

```sh
rm -rf /tmp/harbour && mkdir -p /tmp/harbour/app
cp -R server.js api.js package.json package-lock.json public /tmp/harbour/app/
(cd /tmp/harbour/app && npm ci --omit=dev && zip -qr ../harbour.zip .)
az webapp deploy -g rg-ngatikuri-harbour -n app-ngatikuri-harbour --src-path /tmp/harbour/harbour.zip --type zip --clean true
curl https://app-ngatikuri-harbour.azurewebsites.net/api/health   # {"status":"ok"}
```

App settings used by the app (set by `infra/provision.sh`): `SQL_SERVER`, `SQL_DATABASE`, `FILES_ACCOUNT`, `FILES_CONTAINER`.

Never include `data/` in a deployment: it holds the original Access file and clean-up lists with personal information, and is ignored by git.

## Data migration (Dec 2026)

Copied from `BMSData.accdb`: 5,316 people (48 placeholder/blank entries removed — see `data/cleanup-review.csv`), 3,607 whānau links, 1,682 attachment records and 47 notes. Attachment *files* were not moved; their original paths are kept. Old import lists (Beneficaries, Pending) were not copied; names not found in the main table are in `data/unmatched-legacy-names.csv`.
