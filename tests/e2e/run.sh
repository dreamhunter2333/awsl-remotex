#!/bin/sh
set -eu

cd "$(dirname "$0")"
project="remotex-e2e-$$"
runner="$project-runner"
export E2E_APP_IMAGE="$project-app"
export E2E_TEST_IMAGE="$project-tests"
E2E_ARTIFACTS_DIR="${E2E_ARTIFACTS_DIR:-$PWD/artifacts/$project}"
mkdir -p "$E2E_ARTIFACTS_DIR"
E2E_ARTIFACTS_DIR="$(cd "$E2E_ARTIFACTS_DIR" && pwd)"

if docker compose version >/dev/null 2>&1; then
  compose() { docker compose --file compose.yaml --project-name "$project" "$@"; }
else
  compose() { docker-compose --file compose.yaml --project-name "$project" "$@"; }
fi

stage=web
collect() {
  compose logs --no-color > "$E2E_ARTIFACTS_DIR/$stage-compose.log"
  if docker container inspect "$runner" >/dev/null 2>&1; then
    docker cp "$runner:/artifacts/." "$E2E_ARTIFACTS_DIR"
    docker rm -f "$runner" >/dev/null
  fi
}

cleanup() {
  status=$?
  trap - EXIT INT TERM
  collect || status=1
  compose down --volumes --remove-orphans || true
  docker image rm "$E2E_APP_IMAGE" "$E2E_TEST_IMAGE" "$project-desktop" >/dev/null 2>&1 || true
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

compose build app desktop tests
if [ "${1:-}" != --controls ]; then
  compose up --detach --no-build --wait --wait-timeout 150 app open-app oidc-app desktop
  compose exec -T proxy curl --silent --show-error --fail --fail-early --retry 40 --retry-delay 2 --retry-all-errors \
    --cacert /test-ca/root.crt --cookie CF_Authorization=fixture-access \
    'https://{app,access,oidc,proxy-jwt}.remotex.test/api/ready' >/dev/null
  compose run --name "$runner" --no-deps tests "$@"
  collect
  compose rm -s -f -v app desktop
fi

export E2E_MCP_TOKEN="" CONTROL_POINTER_TEST=1 E2E_IDLE_TIMEOUT=3s
for stage in api mcp; do
  if [ "$stage" = mcp ]; then
    export E2E_MCP_TOKEN=fixture-mcp-token-0123456789abcdef
  fi
  compose up --detach --no-build --wait --wait-timeout 150 app open-app desktop
  compose run --name "$runner" --no-deps --entrypoint node tests controls.mjs "$stage"
  compose exec -T app sh -ec '
    for attempt in $(seq 1 50); do
      processes=$(ps -o pid,ppid,stat,comm)
      if ! echo "$processes" | grep -Eq "[[:space:]](Z|chromium|chrome)"; then
        echo "No renderer processes or zombies remain"
        exit 0
      fi
      sleep 0.2
    done
    echo "$processes" >&2
    exit 1
  '
  if [ "$stage" = api ]; then
    collect
    compose rm -s -f -v app desktop
  fi
done
