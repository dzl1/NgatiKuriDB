#!/usr/bin/env bash
# Provisions the Harbour Azure environment (New Zealand North).
# Safe to re-run: each step checks for, or tolerates, existing resources.
# Requires: az CLI signed in to the Ngāti Kuri tenant as an Owner of the subscription.
set -euo pipefail

SUBSCRIPTION=b2fdd2fb-829c-435e-8fe3-195afec0b392
LOCATION=newzealandnorth
RG=rg-ngatikuri-harbour
VNET=vnet-ngatikuri-harbour
SQL_SERVER=sql-ngatikuri-harbour
SQL_DB=harbour
PLAN=asp-ngatikuri-harbour
APP=app-ngatikuri-harbour
STORAGE=stngatikuriharbour
FILES_CONTAINER=person-files
SQL_ADMIN_UPN=davel@ngatikuri.iwi.nz
TAGS=(project=harbour owner=ngatikuri data=personal)

az account set --subscription "$SUBSCRIPTION"
step() { printf '\n== %s\n' "$*"; }

step "Resource group"
az group create -n "$RG" -l "$LOCATION" --tags "${TAGS[@]}" -o none

step "Virtual network (app subnet + private endpoint subnet)"
az network vnet create -g "$RG" -n "$VNET" -l "$LOCATION" --address-prefixes 10.40.0.0/16 \
  --subnet-name snet-app --subnet-prefixes 10.40.1.0/24 --tags "${TAGS[@]}" -o none
az network vnet subnet update -g "$RG" --vnet-name "$VNET" -n snet-app \
  --delegations Microsoft.Web/serverFarms -o none
az network vnet subnet show -g "$RG" --vnet-name "$VNET" -n snet-pe -o none 2>/dev/null || \
  az network vnet subnet create -g "$RG" --vnet-name "$VNET" -n snet-pe --address-prefixes 10.40.2.0/24 -o none

step "Azure SQL server (Entra-only auth, admin $SQL_ADMIN_UPN)"
ADMIN_OID=$(az ad user show --id "$SQL_ADMIN_UPN" --query id -o tsv)
if ! az sql server show -g "$RG" -n "$SQL_SERVER" -o none 2>/dev/null; then
  az sql server create -g "$RG" -n "$SQL_SERVER" -l "$LOCATION" \
    --enable-ad-only-auth --external-admin-principal-type User \
    --external-admin-name "$SQL_ADMIN_UPN" --external-admin-sid "$ADMIN_OID" \
    --minimal-tls-version 1.2 -o none
fi
az sql server update -g "$RG" -n "$SQL_SERVER" --set tags.project=harbour tags.data=personal -o none

step "Database ($SQL_DB, Basic, 2 GB, local backup redundancy)"
az sql db show -g "$RG" -s "$SQL_SERVER" -n "$SQL_DB" -o none 2>/dev/null || \
  az sql db create -g "$RG" -s "$SQL_SERVER" -n "$SQL_DB" --edition Basic --capacity 5 \
    --max-size 2GB --backup-storage-redundancy Local --tags "${TAGS[@]}" -o none

step "Private endpoint + private DNS for SQL"
SQL_ID=$(az sql server show -g "$RG" -n "$SQL_SERVER" --query id -o tsv)
az network private-endpoint show -g "$RG" -n pe-sql-harbour -o none 2>/dev/null || \
  az network private-endpoint create -g "$RG" -n pe-sql-harbour -l "$LOCATION" \
    --vnet-name "$VNET" --subnet snet-pe --private-connection-resource-id "$SQL_ID" \
    --group-id sqlServer --connection-name sql-harbour -o none
az network private-dns zone show -g "$RG" -n privatelink.database.windows.net -o none 2>/dev/null || \
  az network private-dns zone create -g "$RG" -n privatelink.database.windows.net -o none
az network private-dns link vnet show -g "$RG" -z privatelink.database.windows.net -n link-harbour -o none 2>/dev/null || \
  az network private-dns link vnet create -g "$RG" -z privatelink.database.windows.net -n link-harbour \
    --virtual-network "$VNET" --registration-enabled false -o none
# (list, not show: show can succeed without the group existing, which skipped this step on the first run)
[ "$(az network private-endpoint dns-zone-group list -g "$RG" --endpoint-name pe-sql-harbour --query 'length(@)' -o tsv)" != 0 ] || \
  az network private-endpoint dns-zone-group create -g "$RG" --endpoint-name pe-sql-harbour -n default \
    --private-dns-zone privatelink.database.windows.net --zone-name sql -o none

step "Close public access to SQL"
az sql server update -g "$RG" -n "$SQL_SERVER" --enable-public-network false -o none

step "App Service plan (Linux B1) + web app (Node 24 LTS)"
az appservice plan show -g "$RG" -n "$PLAN" -o none 2>/dev/null || \
  az appservice plan create -g "$RG" -n "$PLAN" -l "$LOCATION" --is-linux --sku B1 --tags "${TAGS[@]}" -o none
az webapp show -g "$RG" -n "$APP" -o none 2>/dev/null || \
  az webapp create -g "$RG" -p "$PLAN" -n "$APP" --runtime "NODE:24-lts" --tags "${TAGS[@]}" -o none
az webapp update -g "$RG" -n "$APP" --https-only true -o none
az webapp config set -g "$RG" -n "$APP" --min-tls-version 1.2 --ftps-state Disabled --always-on true -o none
az webapp identity assign -g "$RG" -n "$APP" -o none
az webapp vnet-integration list -g "$RG" -n "$APP" --query "[0].name" -o tsv | grep -q . || \
  az webapp vnet-integration add -g "$RG" -n "$APP" --vnet "$VNET" --subnet snet-app -o none
az webapp config appsettings set -g "$RG" -n "$APP" -o none --settings \
  SQL_SERVER="$SQL_SERVER.database.windows.net" SQL_DATABASE="$SQL_DB" WEBSITE_VNET_ROUTE_ALL=1

step "Storage for person files (private; reachable only from the app subnet; Entra auth only, no keys)"
az provider register -n Microsoft.Storage --wait -o none
az network vnet subnet update -g "$RG" --vnet-name "$VNET" -n snet-app --service-endpoints Microsoft.Storage -o none
az storage account show -g "$RG" -n "$STORAGE" -o none 2>/dev/null || \
  az storage account create -g "$RG" -n "$STORAGE" -l "$LOCATION" --sku Standard_LRS --kind StorageV2 --access-tier Hot \
    --min-tls-version TLS1_2 --https-only true --allow-blob-public-access false --allow-shared-key-access false \
    --default-action Deny --bypass None --tags "${TAGS[@]}" -o none
az storage account network-rule list -g "$RG" -n "$STORAGE" --query "virtualNetworkRules[].virtualNetworkResourceId" -o tsv | grep -qi "/subnets/snet-app$" || \
  az storage account network-rule add -g "$RG" -n "$STORAGE" --vnet-name "$VNET" --subnet snet-app -o none
az storage account blob-service-properties update -g "$RG" -n "$STORAGE" \
  --enable-delete-retention true --delete-retention-days 30 \
  --enable-container-delete-retention true --container-delete-retention-days 30 -o none
az storage container-rm show -g "$RG" --storage-account "$STORAGE" -n "$FILES_CONTAINER" -o none 2>/dev/null || \
  az storage container-rm create -g "$RG" --storage-account "$STORAGE" -n "$FILES_CONTAINER" --public-access off -o none
APP_PRINCIPAL=$(az webapp identity show -g "$RG" -n "$APP" --query principalId -o tsv)
STORAGE_ID=$(az storage account show -g "$RG" -n "$STORAGE" --query id -o tsv)
[ "$(az role assignment list --assignee "$APP_PRINCIPAL" --scope "$STORAGE_ID" --role "Storage Blob Data Contributor" --query 'length(@)' -o tsv)" != 0 ] || \
  az role assignment create --assignee-object-id "$APP_PRINCIPAL" --assignee-principal-type ServicePrincipal \
    --role "Storage Blob Data Contributor" --scope "$STORAGE_ID" -o none
az webapp config appsettings set -g "$RG" -n "$APP" -o none --settings \
  FILES_ACCOUNT="$STORAGE" FILES_CONTAINER="$FILES_CONTAINER"

echo
echo "Done. Web app: https://$APP.azurewebsites.net"
