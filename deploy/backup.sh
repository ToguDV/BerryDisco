#!/usr/bin/env bash
#
# Backs up the two things that cannot be regenerated from each other:
#   - a custom-format pg_dump of the index, sessions and play history;
#   - the library tree (the payload).
#
# Two destinations, same content:
#
#   restic (default when RESTIC_REPOSITORY is set; DEPLOYMENT.md §9)
#     ./backup.sh
#     restic itself runs in a container, so the host needs no restic install. The
#     library is mounted at its own absolute host path, so snapshot paths are the
#     same strings the database and RUNBOOK §7 use:
#       /srv/berrydisco/deploy/data/library/AlbumArtist/Album/01 Title.flac
#
#   directory (fallback when RESTIC_REPOSITORY is unset)
#     ./backup.sh                     # writes backups/<UTC timestamp>/
#     BACKUP_DIR=/mnt/nas/berry ./backup.sh
#
# Configuration (environment, or the values already in deploy/.env):
#   RESTIC_REPOSITORY    repo path or backend URL (s3:…, sftp:…). Unset = directory mode.
#   RESTIC_PASSWORD_FILE host path to the repo password (mode 600). Or RESTIC_PASSWORD.
#   DATA_DIR             host directory that contains library/ (default ./data).
#   COMPOSE_PROJECT_NAME / COMPOSE_FILE
#                        Compose reads these itself; set them when the stack does not use
#                        the file and project name in this directory.
#
# Restore (RUNBOOK §5 and §7): restore the snapshot, then pg_restore the dump.
# A library restore with an empty database is valid: run `cli rescan`.

set -euo pipefail

cd "$(dirname "$0")"

# Host-side knobs are read before .env is sourced: .env is the container's
# environment, where DATA_DIR=/data is a path inside the image, not on the host.
HOST_DATA_DIR="${DATA_DIR:-}"
HOST_RESTIC_REPOSITORY="${RESTIC_REPOSITORY:-}"
HOST_RESTIC_PASSWORD_FILE="${RESTIC_PASSWORD_FILE:-}"

set -a
# shellcheck disable=SC1091
source .env
set +a

DATA_DIR="${HOST_DATA_DIR:-./data}"
RESTIC_REPOSITORY="${HOST_RESTIC_REPOSITORY:-}"
RESTIC_PASSWORD_FILE="${HOST_RESTIC_PASSWORD_FILE:-}"

: "${POSTGRES_PASSWORD:?POSTGRES_PASSWORD missing from deploy/.env}"
: "${POSTGRES_USER:=berrydisco}"
: "${POSTGRES_DB:=berrydisco}"

RESTIC_IMAGE="${RESTIC_IMAGE:-restic/restic:0.17.3}"
DATA_DIR="$(cd "$DATA_DIR" && pwd)"
LIBRARY_DIR="$DATA_DIR/library"
[ -d "$LIBRARY_DIR" ] || { echo "no library at $LIBRARY_DIR" >&2; exit 1; }

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"

now_ms() { date +%s%3N; }

# ---------------------------------------------------------------------------
# restic in a container
# ---------------------------------------------------------------------------
restic_run() {
  # The cache lives in a tmpfs: a fixed host cache directory would have to match
  # the container's uid, and the cost of a cold cache is re-reading the index once
  # per run, not re-reading the library.
  # RESTIC_RUN_USER overrides the container user (default: the invoking uid).
  # Some images' ssh dies with "No user exists for uid" when the uid has no
  # passwd entry; `0:0` is the entry every image ships.
  local args=(--rm -i --user "${RESTIC_RUN_USER:-$(id -u):$(id -g)}" -e RESTIC_CACHE_DIR=/tmp/restic-cache -e USER="$(id -un)" --tmpfs /tmp)
  # The library keeps its absolute host path inside the container so a snapshot
  # can be restored to the exact path tracks.file_path records.
  args+=(-v "$LIBRARY_DIR:$LIBRARY_DIR:ro")
  # A local (file) repository needs its directory bind-mounted, and it must be
  # creatable by this user before Docker will mount it.
  case "${RESTIC_REPOSITORY:-}" in
    /*)
      mkdir -p "$RESTIC_REPOSITORY"
      args+=(-v "$RESTIC_REPOSITORY:$RESTIC_REPOSITORY")
      ;;
    file:*)
      local path="${RESTIC_REPOSITORY#file:}"
      mkdir -p "$path"
      args+=(-v "$path:$path")
      ;;
  esac
  if [ -n "${RESTIC_PASSWORD_FILE:-}" ]; then
    args+=(-v "$RESTIC_PASSWORD_FILE:$RESTIC_PASSWORD_FILE:ro")
    args+=(-e RESTIC_PASSWORD_FILE)
  fi
  # An sftp: repository is reached by the ssh subprocess restic spawns inside
  # the container, so it needs a network and a key: RESTIC_DOCKER_NETWORK picks
  # the container network (host included) and RESTIC_SSH_DIR is a host directory
  # holding .ssh/config + the identity file, mounted read-only as the
  # container's HOME. Both are inert for local/s3: repositories when unset.
  if [ -n "${RESTIC_DOCKER_NETWORK:-}" ]; then
    args+=(--network "$RESTIC_DOCKER_NETWORK")
  fi
  if [ -n "${RESTIC_SSH_DIR:-}" ]; then
    args+=(-v "$RESTIC_SSH_DIR:/ssh:ro" -e HOME=/ssh)
    # OpenSSH reads the user config from the passwd home, not $HOME; when the
    # container runs as root (RESTIC_RUN_USER=0:0, the uid whose entry every
    # image ships) that home is /root, so mount the .ssh directory there too.
    if [ "${RESTIC_RUN_USER:-}" = "0:0" ]; then
      args+=(-v "$RESTIC_SSH_DIR/.ssh:/root/.ssh:ro")
    fi
  fi
  args+=(-e RESTIC_REPOSITORY -e RESTIC_PASSWORD)
  # Cloud backends authenticate with these; pass them through when they are set.
  local passthrough
  for passthrough in AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_DEFAULT_REGION \
                     B2_ACCOUNT_ID B2_ACCOUNT_KEY RESTIC_CACERT RESTIC_INSECURE_TLS; do
    if [ -n "${!passthrough:-}" ]; then args+=(-e "$passthrough"); fi
  done
  docker run "${args[@]}" "$RESTIC_IMAGE" "$@"
}

dump_db() {
  local target="$1"
  docker compose exec -T postgres \
    pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom --no-owner > "$target"
}

if [ -n "${RESTIC_REPOSITORY:-}" ]; then
  if [ -z "${RESTIC_PASSWORD_FILE}" ] && [ -z "${RESTIC_PASSWORD:-}" ]; then
    echo "set RESTIC_PASSWORD_FILE or RESTIC_PASSWORD" >&2
    exit 1
  fi

  echo "==> restic repository $RESTIC_REPOSITORY"
  # `cat config` is the cheapest existence probe. If the repository exists but the
  # password is wrong, `init` below fails with "config file already exists" — the
  # repository is not touched, and the message points at the password file.
  if ! restic_run cat config > /dev/null 2>&1; then
    echo "==> initialising repository"
    restic_run init
  fi

  DB_START=$(now_ms)
  echo "==> pg_dump ($POSTGRES_DB) -> restic --stdin berrydisco.dump"
  # Straight through stdin: no temporary copy of the dump on either host (pipefail
  # makes a failed pg_dump fail the backup instead of storing a short snapshot).
  docker compose exec -T postgres \
    pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom --no-owner \
    | restic_run backup --stdin --stdin-filename berrydisco.dump --tag db --host berrydisco
  DB_MS=$(( $(now_ms) - DB_START ))

  LIB_START=$(now_ms)
  echo "==> library $LIBRARY_DIR -> restic"
  # derived/ and inbox/ are excluded: rebuildable and transient (DEPLOYMENT §9).
  restic_run backup "$LIBRARY_DIR" --tag library --host berrydisco --exclude-caches
  LIB_MS=$(( $(now_ms) - LIB_START ))

  echo "==> restic check"
  restic_run check

  echo "Backup complete in $(( DB_MS + LIB_MS )) ms (db ${DB_MS} ms; library ${LIB_MS} ms)."
  restic_run snapshots --compact --latest 2
  echo "Forgetting old snapshots is a separate step: restic forget --keep-daily 7 --keep-weekly 4 --keep-monthly 6 --prune"
  exit 0
fi

# ---------------------------------------------------------------------------
# directory fallback
# ---------------------------------------------------------------------------
OUT="${BACKUP_DIR:-./backups}/${STAMP}"
mkdir -p "$OUT"

echo "==> pg_dump to $OUT/db.dump"
dump_db "$OUT/db.dump"

echo "==> library to $OUT/library.tar.gz"
tar -C "$DATA_DIR" -czf "$OUT/library.tar.gz" library

echo "==> checksums"
(cd "$OUT" && sha256sum db.dump library.tar.gz > SHA256SUMS)

echo "Backup complete: $OUT"
echo "Copy it off this host; a backup on the same disk is a second copy of the failure."
