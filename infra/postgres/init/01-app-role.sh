#!/bin/sh
# Membuat role runtime pusara_app pada inisialisasi pertama PostgreSQL di Docker.
# Role owner (POSTGRES_USER, default pusara_owner) dipakai untuk migrasi, seed, dan reset.
set -eu

if [ -z "${PUSARA_APP_PASSWORD:-}" ]; then
  echo "PUSARA_APP_PASSWORD wajib diisi untuk membuat role pusara_app." >&2
  exit 1
fi

exists="$(psql -tAc "SELECT 1 FROM pg_roles WHERE rolname = 'pusara_app'" --username "$POSTGRES_USER" --dbname "$POSTGRES_DB")"
if [ "$exists" = "1" ]; then
  echo "Role pusara_app sudah ada."
  exit 0
fi

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" -v app_pw="$PUSARA_APP_PASSWORD" <<'EOSQL'
CREATE ROLE pusara_app LOGIN PASSWORD :'app_pw';
EOSQL

echo "Role pusara_app dibuat."
