#!/usr/bin/env bash
# Applies migration/schema.sql to the Harbour database from this machine.
# The database normally has public access off, so this briefly opens it to THIS machine's IP only,
# applies the schema (it only adds what is missing), then closes public access again, even if a step fails.
# Requires: az CLI signed in as davel@ngatikuri.iwi.nz (the SQL Entra admin), and `npm install` done.
set -euo pipefail

RG=rg-ngatikuri-harbour
SRV=sql-ngatikuri-harbour
RULE=temp-schema-$(date +%Y%m%d%H%M)
cd "$(dirname "$0")/.."

IP=$(curl -s -m 15 https://api.ipify.org)
[ -n "$IP" ] || { echo "Couldn't find this machine's public IP."; exit 1; }

close() {
  echo "== Closing public access"
  az sql server firewall-rule delete -g "$RG" -s "$SRV" -n "$RULE" -o none 2>/dev/null || true
  az sql server update -g "$RG" -n "$SRV" --enable-public-network false -o none
  echo "Public network access: $(az sql server show -g "$RG" -n "$SRV" --query publicNetworkAccess -o tsv)"
  echo "Firewall rules left: $(az sql server firewall-rule list -g "$RG" -s "$SRV" --query 'length(@)' -o tsv)"
}
trap close EXIT

echo "== Opening the database to $IP only"
az sql server update -g "$RG" -n "$SRV" --enable-public-network true -o none
az sql server firewall-rule create -g "$RG" -s "$SRV" -n "$RULE" --start-ip-address "$IP" --end-ip-address "$IP" -o none
sleep 30 # firewall changes take a short time to apply

echo "== Applying schema"
node migration/apply-schema.mjs
