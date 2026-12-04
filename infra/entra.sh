#!/usr/bin/env bash
# Creates the Entra ID groups, app registration and role assignments for Harbour,
# then turns on App Service sign-in. Safe to re-run.
# Requires: az CLI signed in to the Ngāti Kuri tenant as a Global Administrator.
set -euo pipefail

RG=rg-ngatikuri-harbour
APP=app-ngatikuri-harbour
APP_NAME=Harbour
HOST="https://$APP.azurewebsites.net"
TENANT=$(az account show --query tenantId -o tsv)
ADMINS=(davel@ngatikuri.iwi.nz renee@ngatikuri.iwi.nz)
EDITORS=()
VIEWERS=()

step() { printf '\n== %s\n' "$*"; }

group_id() { # name description
  local id; id=$(az ad group list --display-name "$1" --query "[0].id" -o tsv)
  [ -n "$id" ] || id=$(az ad group create --display-name "$1" --mail-nickname "${1// /-}" --description "$2" --query id -o tsv)
  echo "$id"
}
add_members() { # group-id upn...
  local gid=$1; shift
  for upn in "$@"; do
    local uid; uid=$(az ad user show --id "$upn" --query id -o tsv)
    [ "$(az ad group member check -g "$gid" --member-id "$uid" --query value -o tsv)" = true ] || \
      az ad group member add -g "$gid" --member-id "$uid"
  done
}

step "Security groups"
G_ADMIN=$(group_id "Harbour Admins" "Harbour: full access, manages access")
G_EDIT=$(group_id "Harbour Editors" "Harbour: view, export and edit beneficiary records")
G_VIEW=$(group_id "Harbour Viewers" "Harbour: view and export beneficiary records")
add_members "$G_ADMIN" "${ADMINS[@]}"
[ ${#EDITORS[@]} -eq 0 ] || add_members "$G_EDIT" "${EDITORS[@]}"
[ ${#VIEWERS[@]} -eq 0 ] || add_members "$G_VIEW" "${VIEWERS[@]}"

step "App registration with roles"
ROLES=$(cat <<JSON
[
 {"allowedMemberTypes":["User"],"displayName":"Admin","description":"Full access to Harbour","value":"Harbour.Admin","isEnabled":true,"id":"6d3a2b9e-1f0a-4c3e-9a51-0a1d6c1e0001"},
 {"allowedMemberTypes":["User"],"displayName":"Editor","description":"View, export and edit records","value":"Harbour.Editor","isEnabled":true,"id":"6d3a2b9e-1f0a-4c3e-9a51-0a1d6c1e0002"},
 {"allowedMemberTypes":["User"],"displayName":"Viewer","description":"View and export records","value":"Harbour.Viewer","isEnabled":true,"id":"6d3a2b9e-1f0a-4c3e-9a51-0a1d6c1e0003"}
]
JSON
)
APP_ID=$(az ad app list --display-name "$APP_NAME" --query "[0].appId" -o tsv)
if [ -z "$APP_ID" ]; then
  APP_ID=$(az ad app create --display-name "$APP_NAME" --sign-in-audience AzureADMyOrg \
    --web-redirect-uris "$HOST/.auth/login/aad/callback" --enable-id-token-issuance true \
    --app-roles "$ROLES" --query appId -o tsv)
fi
az ad sp show --id "$APP_ID" -o none 2>/dev/null || az ad sp create --id "$APP_ID" -o none
SP_ID=$(az ad sp show --id "$APP_ID" --query id -o tsv)

step "Only assigned staff may sign in"
az ad sp update --id "$SP_ID" --set appRoleAssignmentRequired=true

step "Assign groups to roles"
assign() { # group-id role-id
  local existing; existing=$(az rest --method get --url "https://graph.microsoft.com/v1.0/servicePrincipals/$SP_ID/appRoleAssignedTo" \
    --query "value[?principalId=='$1' && appRoleId=='$2'] | length(@)" -o tsv)
  [ "$existing" != 0 ] || az rest --method post --url "https://graph.microsoft.com/v1.0/servicePrincipals/$SP_ID/appRoleAssignedTo" \
    --body "{\"principalId\":\"$1\",\"resourceId\":\"$SP_ID\",\"appRoleId\":\"$2\"}" -o none
}
assign "$G_ADMIN" 6d3a2b9e-1f0a-4c3e-9a51-0a1d6c1e0001
assign "$G_EDIT"  6d3a2b9e-1f0a-4c3e-9a51-0a1d6c1e0002
assign "$G_VIEW"  6d3a2b9e-1f0a-4c3e-9a51-0a1d6c1e0003

step "App Service sign-in (Microsoft Entra ID)"
if [ -z "$(az webapp config appsettings list -g "$RG" -n "$APP" --query "[?name=='MICROSOFT_PROVIDER_AUTHENTICATION_SECRET'].name" -o tsv)" ]; then
  SECRET=$(az ad app credential reset --id "$APP_ID" --display-name "app-service-auth" --years 2 --append --query password -o tsv)
  az webapp config appsettings set -g "$RG" -n "$APP" -o none --settings MICROSOFT_PROVIDER_AUTHENTICATION_SECRET="$SECRET"
  unset SECRET
fi
az webapp auth microsoft update -g "$RG" -n "$APP" --client-id "$APP_ID" \
  --client-secret-setting-name MICROSOFT_PROVIDER_AUTHENTICATION_SECRET \
  --issuer "https://login.microsoftonline.com/$TENANT/v2.0" --yes -o none
[ "$(az webapp auth config-version show -g "$RG" -n "$APP" --query configVersion -o tsv)" = v2 ] || \
  az webapp auth config-version upgrade -g "$RG" -n "$APP" -o none
# AllowAnonymous so the public home page (with its sign-in button) loads without a login.
# This does not open the data: server.js redirects /people to / and the API returns 401
# unless Easy Auth supplies a signed-in principal with a Harbour role. Azure strips any
# X-MS-CLIENT-PRINCIPAL header sent by a client, so it cannot be forged.
az webapp auth update -g "$RG" -n "$APP" --enabled true --require-https true \
  --unauthenticated-client-action AllowAnonymous --redirect-provider azureactivedirectory -o none

echo
echo "Done. App ID: $APP_ID"
