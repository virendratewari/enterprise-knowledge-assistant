#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
ENV_FILE="${ROOT_DIR}/.env"

if [[ -f "${ENV_FILE}" ]]; then
  set -a
  # shellcheck disable=SC1090
  source "${ENV_FILE}"
  set +a
fi

POSTGRES_USER="${POSTGRES_USER:-eka_user}"
POSTGRES_PASSWORD="${POSTGRES_PASSWORD:-change_me_local_dev_only}"
POSTGRES_DB="${POSTGRES_DB:-enterprise_knowledge_assistant}"
POSTGRES_PORT="${POSTGRES_PORT:-5432}"
CONTAINER_NAME="eka-postgres"
VOLUME_NAME="eka_postgres_data"
IMAGE="docker.io/pgvector/pgvector:pg17"
INIT_SQL="${ROOT_DIR}/infra/docker/postgres/init.sql"

ACTION="${1:-up}"

if command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
  cd "${ROOT_DIR}"
  case "${ACTION}" in
    up) docker compose up -d postgres ;;
    down) docker compose stop postgres ;;
    status) docker compose ps postgres ;;
    *)
      echo "Usage: $0 {up|down|status}" >&2
      exit 1
      ;;
  esac
  exit 0
fi

if ! command -v podman >/dev/null 2>&1; then
  echo "Error: neither docker compose nor podman is available." >&2
  exit 1
fi

case "${ACTION}" in
  up)
    if podman container exists "${CONTAINER_NAME}"; then
      podman start "${CONTAINER_NAME}" >/dev/null
    else
      podman run -d \
        --name "${CONTAINER_NAME}" \
        -e "POSTGRES_USER=${POSTGRES_USER}" \
        -e "POSTGRES_PASSWORD=${POSTGRES_PASSWORD}" \
        -e "POSTGRES_DB=${POSTGRES_DB}" \
        -p "${POSTGRES_PORT}:5432" \
        -v "${VOLUME_NAME}:/var/lib/postgresql/data" \
        -v "${INIT_SQL}:/docker-entrypoint-initdb.d/01-init.sql:ro,Z" \
        "${IMAGE}" >/dev/null
    fi

    for _ in $(seq 1 20); do
      if podman exec "${CONTAINER_NAME}" pg_isready -h 127.0.0.1 -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" >/dev/null 2>&1; then
        echo "PostgreSQL (pgvector) is ready on localhost:${POSTGRES_PORT}."
        exit 0
      fi
      sleep 1
    done
    echo "Timed out waiting for PostgreSQL readiness." >&2
    exit 1
    ;;
  down)
    if podman container exists "${CONTAINER_NAME}"; then
      podman stop "${CONTAINER_NAME}" >/dev/null
      echo "Stopped ${CONTAINER_NAME}."
    fi
    ;;
  status)
    podman ps -a --filter "name=^${CONTAINER_NAME}$"
    ;;
  *)
    echo "Usage: $0 {up|down|status}" >&2
    exit 1
    ;;
esac
