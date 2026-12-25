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

cleanup() {
  status=$?
  trap - EXIT INT TERM
  compose logs --no-color > "$E2E_ARTIFACTS_DIR/compose.log" || true
  if docker container inspect "$runner" >/dev/null 2>&1; then
    docker cp "$runner:/artifacts/." "$E2E_ARTIFACTS_DIR" || true
    docker rm -f "$runner" >/dev/null || true
  fi
  if [ "${MCP_POINTER_TEST:-0}" = 1 ]; then
    compose cp mcp:/tmp/screens "$E2E_ARTIFACTS_DIR/screens" || true
  fi
  compose down --volumes --remove-orphans || true
  docker image rm "$E2E_APP_IMAGE" "$E2E_TEST_IMAGE" "$project-desktop" "$project-mcp" >/dev/null 2>&1 || true
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

if [ "${1:-}" = --mcp ]; then
  export MCP_POINTER_TEST=1
  compose build app desktop mcp
  compose up --detach --no-build --wait --wait-timeout 150 app desktop mcp
  compose exec -T mcp node --input-type=module < mcp.mjs
  exit 0
fi

compose build app desktop tests
compose up --detach --no-build --wait --wait-timeout 150 app open-app oidc-app desktop
compose run --name "$runner" --no-deps tests "$@"
