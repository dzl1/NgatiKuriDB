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

step "Organisation-wide consent for sign-in (openid profile email), so staff aren't asked for admin approval"
GRAPH_SP=$(az rest --method get --url "https://graph.microsoft.com/v1.0/servicePrincipals?\$filter=appId eq '00000003-0000-0000-c000-000000000000'&\$select=id" --query "value[0].id" -o tsv)
az ad app permission add --id "$APP_ID" --api 00000003-0000-0000-c000-000000000000 --api-permissions \
  37f7f235-527c-4136-accd-4a02d197296e=Scope 14dad69e-099b-42c9-810b-d002981feec1=Scope 64a6cdd6-aeab-4d8a-ae8d-0e6ea6a5aa1e=Scope -o none 2>/dev/null || true
[ -n "$(az rest --method get --url "https://graph.microsoft.com/v1.0/oauth2PermissionGrants?\$filter=clientId eq '$SP_ID' and consentType eq 'AllPrincipals'" --query "value[0].id" -o tsv)" ] || \
  az rest --method post --url https://graph.microsoft.com/v1.0/oauth2PermissionGrants --headers Content-Type=application/json \
    --body "{\"clientId\":\"$SP_ID\",\"consentType\":\"AllPrincipals\",\"resourceId\":\"$GRAPH_SP\",\"scope\":\"openid profile email\"}" -o none

step "Let the app manage ONLY the three Harbour groups (admin page)"
# The groups go in an administrative unit; the app's managed identity is Groups Administrator for that unit only,
# so it can change those groups' members and nothing else. It may also read basic staff profiles (name, email) to search.
AU_NAME="Harbour access"
AU_ID=$(az rest --method get --url "https://graph.microsoft.com/v1.0/directory/administrativeUnits?\$filter=displayName eq '$AU_NAME'&\$select=id" --query "value[0].id" -o tsv)
[ -n "$AU_ID" ] || AU_ID=$(az rest --method post --url https://graph.microsoft.com/v1.0/directory/administrativeUnits --headers Content-Type=application/json \
  --body "{\"displayName\":\"$AU_NAME\",\"description\":\"Groups that control access to Harbour. The Harbour app manages their members.\"}" --query id -o tsv)
for G in "$G_ADMIN" "$G_EDIT" "$G_VIEW"; do
  [ "$(az rest --method get --url "https://graph.microsoft.com/v1.0/directory/administrativeUnits/$AU_ID/members?\$select=id" --query "value[?id=='$G'] | length(@)" -o tsv)" != 0 ] || \
    az rest --method post --url "https://graph.microsoft.com/v1.0/directory/administrativeUnits/$AU_ID/members/\$ref" --headers Content-Type=application/json \
      --body "{\"@odata.id\":\"https://graph.microsoft.com/v1.0/groups/$G\"}" -o none
done
MI=$(az webapp identity show -g "$RG" -n "$APP" --query principalId -o tsv)
GROUPS_ADMIN_ROLE=fdd7a751-b60b-444a-984c-02652fe8fa1c
[ "$(az rest --method get --url "https://graph.microsoft.com/v1.0/roleManagement/directory/roleAssignments?\$filter=principalId eq '$MI' and roleDefinitionId eq '$GROUPS_ADMIN_ROLE'" --query "value[?directoryScopeId=='/administrativeUnits/$AU_ID'] | length(@)" -o tsv)" != 0 ] || \
  az rest --method post --url https://graph.microsoft.com/v1.0/roleManagement/directory/roleAssignments --headers Content-Type=application/json \
    --body "{\"principalId\":\"$MI\",\"roleDefinitionId\":\"$GROUPS_ADMIN_ROLE\",\"directoryScopeId\":\"/administrativeUnits/$AU_ID\"}" -o none
USER_READBASIC_ALL=97235f07-e226-4f63-ace3-39588e11d3a1
[ "$(az rest --method get --url "https://graph.microsoft.com/v1.0/servicePrincipals/$MI/appRoleAssignments" --query "value[?appRoleId=='$USER_READBASIC_ALL'] | length(@)" -o tsv)" != 0 ] || \
  az rest --method post --url "https://graph.microsoft.com/v1.0/servicePrincipals/$MI/appRoleAssignments" --headers Content-Type=application/json \
    --body "{\"principalId\":\"$MI\",\"resourceId\":\"$GRAPH_SP\",\"appRoleId\":\"$USER_READBASIC_ALL\"}" -o none
az webapp config appsettings set -g "$RG" -n "$APP" -o none --settings \
  GROUP_ADMINS="$G_ADMIN" GROUP_EDITORS="$G_EDIT" GROUP_VIEWERS="$G_VIEW"

echo
echo "Done. App ID: $APP_ID"
