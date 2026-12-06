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

POSTGRES_USER="${POSTGRES_USER:-eka_user}"
POSTGRES_PASSWORD="${POSTGRES_PASSWORD:-change_me_local_dev_only}"
POSTGRES_DB="${POSTGRES_DB:-enterprise_knowledge_assistant}"
CONTAINER_NAME="${CONTAINER_NAME:-eka-postgres}"

BACKUP_DIR="${ROOT_DIR}/backups"
mkdir -p "${BACKUP_DIR}"

TIMESTAMP="$(date +%Y%m%d_%H%M%S)"
OUTPUT_FILE="${1:-${BACKUP_DIR}/eka_backup_${TIMESTAMP}.dump}"
CHECKSUM_FILE="${OUTPUT_FILE}.sha256"

if command -v docker >/dev/null 2>&1 && docker ps --format '{{.Names}}' | grep -qx "${CONTAINER_NAME}"; then
  docker exec -e "PGPASSWORD=${POSTGRES_PASSWORD}" "${CONTAINER_NAME}" \
    pg_dump -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" -Fc --no-owner --no-acl >"${OUTPUT_FILE}"
elif command -v podman >/dev/null 2>&1 && podman ps --format '{{.Names}}' | grep -qx "${CONTAINER_NAME}"; then
  podman exec -e "PGPASSWORD=${POSTGRES_PASSWORD}" "${CONTAINER_NAME}" \
    pg_dump -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" -Fc --no-owner --no-acl >"${OUTPUT_FILE}"
elif command -v pg_dump >/dev/null 2>&1 && [[ -n "${DATABASE_URL:-}" ]]; then
  pg_dump "${DATABASE_URL}" -Fc --no-owner --no-acl >"${OUTPUT_FILE}"
else
  echo "Error: running Postgres container '${CONTAINER_NAME}' or local pg_dump with DATABASE_URL not found." >&2
  exit 1
fi

if [[ ! -s "${OUTPUT_FILE}" ]]; then
  echo "Error: backup file ${OUTPUT_FILE} is empty." >&2
  exit 1
fi

sha256sum "${OUTPUT_FILE}" >"${CHECKSUM_FILE}"
echo "Backup created: ${OUTPUT_FILE}"
echo "Checksum saved: ${CHECKSUM_FILE}"
