# Harbour — Ngāti Kuri beneficiary records

Harbour is a web app for Ngāti Kuri staff to find, add and update beneficiary records. It runs in Microsoft Azure (New Zealand North) and staff sign in with their Ngāti Kuri Microsoft account.

**Live app:** https://app-ngatikuri-harbour.azurewebsites.net

## Who can do what

Access is controlled by three security groups in Microsoft Entra ID (Ngāti Kuri tenant). Add or remove people in these groups; no app change is needed. Anyone not in a group cannot sign in.

| Group | Role | Can |
|---|---|---|
| Harbour Viewers | Viewer | Search and view people |
| Harbour Editors | Editor | + add and edit people |
| Harbour Admins | Admin | + archive/restore people, export CSV |

Archiving hides a person from the list; admins can restore them from **Archived**. Every add, edit, archive, restore and export is recorded in `dbo.AuditLog` (who, when, what changed).

## Azure resources (resource group `rg-ngatikuri-harbour`)

| Resource | Purpose |
|---|---|
| `sql-ngatikuri-harbour` / `harbour` | Azure SQL Database (Basic). Microsoft Entra sign-in only, no public network access — reached through a private endpoint. |
| `app-ngatikuri-harbour` on `asp-ngatikuri-harbour` (Linux B1, Node 24) | The web app. Signs in via App Service Authentication; connects to SQL with its managed identity (no stored database passwords). |
| `vnet-ngatikuri-harbour`, `pe-sql-harbour`, private DNS zone | Private network between the app and the database. |
| Entra app registration **Harbour** | Sign-in, app roles `Harbour.Admin/Editor/Viewer` assigned to the groups above. |
| Budget `harbour-monthly` | Emails davel@ when spend approaches NZ$60/month. |

The subscription runs on Microsoft nonprofit (sponsorship) credits. Check the balance and renewal date at microsoftazuresponsorships.com.

**Renew before December 2028:** the sign-in client secret (setting `MICROSOFT_PROVIDER_AUTHENTICATION_SECRET`) expires two years after it was created on 1 Dec 2026.

## Project layout

```
server.js            web server: serves public/, enforces sign-in, routes /api
api.js               API (people list, profile, add, edit, archive, restore, export) + audit log
public/              home page, app page, styles and browser code
infra/provision.sh   creates the Azure resources (re-runnable)
infra/entra.sh       creates groups, app registration, roles and sign-in (re-runnable)
migration/           schema and one-off import from the old Access database
```

## Running locally

```sh
npm install
npm run dev          # http://localhost:8765, simulated Admin sign-in
```

The database only accepts connections from the app's private network. To work against it from your computer, an Owner must temporarily allow public access with a firewall rule for your IP, and remove it afterwards (see `migration/` scripts, which assume this).

## Deploying

```sh
npm ci --omit=dev
zip -qr ../harbour.zip server.js api.js package.json package-lock.json public node_modules
az webapp deploy -g rg-ngatikuri-harbour -n app-ngatikuri-harbour --src-path ../harbour.zip --type zip
```

Never include `data/` in a deployment: it holds the original Access file and clean-up lists with personal information, and is ignored by git.

## Data migration (Dec 2026)

Copied from `BMSData.accdb`: 5,316 people (48 placeholder/blank entries removed — see `data/cleanup-review.csv`), 3,607 whānau links, 1,682 attachment records and 47 notes. Attachment *files* were not moved; their original paths are kept. Old import lists (Beneficaries, Pending) were not copied; names not found in the main table are in `data/unmatched-legacy-names.csv`.
