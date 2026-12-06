#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
ENV_FILE="${ENV_FILE:-${ROOT_DIR}/.env}"

if [[ -f "${ENV_FILE}" ]]; then
  set -a
  # shellcheck disable=SC1090
  source "${ENV_FILE}"
  set +a
fi

if [[ $# -lt 1 ]]; then
  echo "Usage: $0 <backup_file.dump> [--target-db <db_name>] [--create-db]" >&2
  exit 1
fi

BACKUP_FILE="$1"
shift

POSTGRES_USER="${POSTGRES_USER:-eka_user}"
POSTGRES_PASSWORD="${POSTGRES_PASSWORD:-change_me_local_dev_only}"
TARGET_DB="${POSTGRES_DB:-enterprise_knowledge_assistant}"
CONTAINER_NAME="${CONTAINER_NAME:-eka-postgres}"
CREATE_DB=false

while [[ $# -gt 0 ]]; do
  case "$1" in
    --target-db)
      TARGET_DB="$2"
      shift 2
      ;;
    --create-db)
      CREATE_DB=true
      shift
      ;;
    *)
      echo "Unknown option: $1" >&2
      exit 1
      ;;
  esac
done

if [[ ! -f "${BACKUP_FILE}" ]]; then
  echo "Error: backup file not found: ${BACKUP_FILE}" >&2
  exit 1
fi

CHECKSUM_FILE="${BACKUP_FILE}.sha256"
if [[ -f "${CHECKSUM_FILE}" ]]; then
  echo "Verifying SHA-256 checksum..."
  sha256sum -c "${CHECKSUM_FILE}"
fi

exec_pg() {
  if command -v docker >/dev/null 2>&1 && docker ps --format '{{.Names}}' | grep -qx "${CONTAINER_NAME}"; then
    docker exec -i -e "PGPASSWORD=${POSTGRES_PASSWORD}" "${CONTAINER_NAME}" "$@"
  elif command -v podman >/dev/null 2>&1 && podman ps --format '{{.Names}}' | grep -qx "${CONTAINER_NAME}"; then
    podman exec -i -e "PGPASSWORD=${POSTGRES_PASSWORD}" "${CONTAINER_NAME}" "$@"
  else
    echo "Error: running Postgres container '${CONTAINER_NAME}' not found." >&2
    exit 1
  fi
}

if [[ "${CREATE_DB}" == "true" ]]; then
  echo "Recreating target database '${TARGET_DB}'..."
  exec_pg psql -U "${POSTGRES_USER}" -d postgres -v ON_ERROR_STOP=1 \
    -c "DROP DATABASE IF EXISTS \"${TARGET_DB}\";" \
    -c "CREATE DATABASE \"${TARGET_DB}\";"
fi

exec_pg psql -U "${POSTGRES_USER}" -d "${TARGET_DB}" -v ON_ERROR_STOP=1 \
  -c "CREATE EXTENSION IF NOT EXISTS vector;"

echo "Restoring '${BACKUP_FILE}' into '${TARGET_DB}'..."
exec_pg pg_restore -U "${POSTGRES_USER}" -d "${TARGET_DB}" --clean --if-exists --no-owner --no-acl <"${BACKUP_FILE}"

echo "Validating restored schema and pgvector extension..."
exec_pg psql -U "${POSTGRES_USER}" -d "${TARGET_DB}" -v ON_ERROR_STOP=1 \
  -c "SELECT extname, extversion FROM pg_extension WHERE extname = 'vector';" \
  -c "SELECT count(*) AS document_count FROM documents;" \
  -c "SELECT count(*) AS chunk_count FROM document_chunks;"

echo "Database restore verification succeeded for '${TARGET_DB}'."
