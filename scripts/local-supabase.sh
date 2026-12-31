#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
CLI="$ROOT/node_modules/.bin/supabase"
CONFIG_ROOT="$ROOT/backend"
STATE_HOME="$ROOT/.cache/faithscroll-supabase-home"
NAMESPACE="fs-$(printf '%s' "$ROOT" | sha256sum | cut -c1-8)"

fail() { printf 'local-supabase: %s\n' "$*" >&2; exit 1; }

check_checkout() {
  [[ -x "$CLI" ]] || fail "Supabase CLI is not installed. Run pnpm install --frozen-lockfile."
  [[ -f "$ROOT/backend/supabase/config.jsonc" ]] || fail "Local Supabase config is missing."
  [[ ! -e "$ROOT/backend/supabase/.temp/project-ref" ]] || fail "A linked project reference exists; refusing to proceed."
  if compgen -G "$ROOT/backend/supabase/.env*" >/dev/null; then
    fail "Supabase project env files are present; remove or review them before local testing."
  fi
  [[ "$(id -u)" -ne 0 ]] || fail "Run this wrapper as the unprivileged checkout owner, not as root."
}

cli_env() {
  export SUPABASE_HOME="$STATE_HOME"
  export DO_NOT_TRACK=1 SUPABASE_TELEMETRY_DISABLED=1 SUPABASE_NO_UPDATE_NOTIFIER=1
  export SUPABASE_EXPERIMENTAL_STACK_ENABLED=1 SUPABASE_EXPERIMENTAL_STACK=1
  unset SUPABASE_ACCESS_TOKEN SUPABASE_PROJECT_ID SUPABASE_URL SUPABASE_DB_PASSWORD \
    SUPABASE_ANON_KEY SUPABASE_SERVICE_ROLE_KEY SUPABASE_SECRET_KEY SUPABASE_PUBLISHABLE_KEY || true
}

namespace_exists() {
  ip netns list | awk '{print $1}' | grep -Fxq "$NAMESPACE"
}

ensure_namespace() {
  check_checkout
  if ! namespace_exists; then
    sudo -n ip netns add "$NAMESPACE" || fail "Could not create a network namespace with sudo. No test command was run."
    sudo -n ip -n "$NAMESPACE" link set lo up
  fi

  local links
  links="$(sudo -n ip -n "$NAMESPACE" -o link show | awk -F': ' '{print $2}' | cut -d'@' -f1 | sort -u)"
  [[ "$links" == "lo" ]] || fail "The named namespace has unexpected interfaces; refusing to run."
  [[ -z "$(sudo -n ip -n "$NAMESPACE" route show default)" ]] || fail "The namespace has an IPv4 default route; refusing to run."
  [[ -z "$(sudo -n ip -n "$NAMESPACE" -6 route show default)" ]] || fail "The namespace has an IPv6 default route; refusing to run."
}

run_in_namespace() {
  ensure_namespace
  local user_name user_home safe_path
  user_name="$(id -un)"
  user_home="$HOME"
  safe_path="$(dirname -- "$(command -v node)"):$(dirname -- "$(command -v pnpm)"):/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:$HOME/.local/share/pnpm"
  sudo -n ip netns exec "$NAMESPACE" runuser -u "$user_name" -- env \
    -u SUPABASE_ACCESS_TOKEN -u SUPABASE_PROJECT_ID -u SUPABASE_URL -u SUPABASE_DB_PASSWORD \
    -u SUPABASE_ANON_KEY -u SUPABASE_SERVICE_ROLE_KEY -u SUPABASE_SECRET_KEY -u SUPABASE_PUBLISHABLE_KEY \
    -u VITE_SUPABASE_URL -u VITE_SUPABASE_PUBLISHABLE_KEY -u VITE_FAITHSCROLL_LOCAL_ONLY \
    -u EXPO_PUBLIC_SUPABASE_URL -u EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY -u EXPO_PUBLIC_FAITHSCROLL_LOCAL_ONLY \
    -u DATABASE_URL -u DIRECT_URL -u DRIZZLE_DATABASE_URL -u SENTRY_DSN -u SENTRY_AUTH_TOKEN \
    HOME="$user_home" PATH="$safe_path" SUPABASE_HOME="$STATE_HOME" \
    DO_NOT_TRACK=1 SUPABASE_TELEMETRY_DISABLED=1 SUPABASE_NO_UPDATE_NOTIFIER=1 \
    SUPABASE_EXPERIMENTAL_STACK_ENABLED=1 SUPABASE_EXPERIMENTAL_STACK=1 \
    "$@"
}

run_cli_host() {
  cli_env
  mkdir -p "$STATE_HOME"
  "$CLI" --workdir "$CONFIG_ROOT" "$@"
}

sanitize_stack_json() {
  node "$ROOT/scripts/sanitize-local-supabase-json.mjs" "$1"
}

capture_local_json_command() {
  local temp_file rc
  mkdir -p "$ROOT/.cache"
  temp_file="$(mktemp "$ROOT/.cache/local-supabase-output.XXXXXX")"
  chmod 600 "$temp_file"
  if run_in_namespace "$CLI" --workdir "$CONFIG_ROOT" "$@" --output-format json >"$temp_file" 2>&1; then
    if sanitize_stack_json "$temp_file"; then
      rm -f "$temp_file"
    else
      rc=$?
      rm -f "$temp_file"
      fail "Could not safely parse local status (exit code $rc); raw output was discarded."
    fi
  else
    rc=$?
    rm -f "$temp_file"
    fail "Local Supabase command failed with exit code $rc. Raw output was discarded to avoid logging keys."
  fi
}

start_local_stack() {
  local temp_file rc
  mkdir -p "$ROOT/.cache"
  temp_file="$(mktemp "$ROOT/.cache/local-supabase-start.XXXXXX")"
  chmod 600 "$temp_file"
  if run_in_namespace "$CLI" --workdir "$CONFIG_ROOT" stack start --runtime native --exclude studio,mail,analytics,pooler --eager --frozen >"$temp_file" 2>&1; then
    rm -f "$temp_file"
    capture_local_json_command stack status
  else
    rc=$?
    rm -f "$temp_file"
    fail "Local Supabase startup failed with exit code $rc. Raw output was discarded to avoid logging keys."
  fi
}

usage() {
  cat <<'EOF'
Usage: scripts/local-supabase.sh COMMAND [ARGS...]

  install       Resolve and download checksum-verified native service artifacts; does not start services.
  net-create    Create/check the repository's loopback-only network namespace.
  start         Start the native local stack inside that namespace; Studio, Mail, Analytics, and Pooler are excluded.
  status        Show sanitized stack status without printing keys.
  write-env     Write loopback app settings and one explicit web origin to ignored, mode-600 web/Expo/Functions env files.
  reset         Replay local migrations with seeding disabled; targets the default local stack only.
  stop          Stop the local stack without printing status keys.
  run CMD...    Run an app, browser, test, or other command inside the egress-blocked namespace.
  net-remove    Remove the namespace only when no processes remain inside it.

Do not pass --remote, --linked, or hosted project references. This wrapper removes remote
credentials and provides no external network interface. Keep it in use for all local runtime tests.
EOF
}

command="${1:-help}"
shift || true
case "$command" in
  install)
    check_checkout
    mkdir -p "$STATE_HOME"
    cli_env
    # Downloads the service archives named by the local lock; creates no service process.
    [[ -f "$ROOT/backend/supabase/supabase.lock" ]] || fail "No native service lock exists; add one before install."
    "$CLI" --workdir "$CONFIG_ROOT" stack install --runtime native --frozen
    ;;
  net-create)
    ensure_namespace
    printf 'Network namespace %s is ready with loopback only and no default routes.\n' "$NAMESPACE"
    ;;
  start)
    ensure_namespace
    [[ -f "$ROOT/backend/supabase/supabase.lock" ]] || fail "Run scripts/local-supabase.sh install first; stack start is blocked without the pinned service lock."
    start_local_stack
    ;;
  status)
    capture_local_json_command stack status
    ;;
  write-env)
    ensure_namespace
    local_json="$(run_in_namespace "$CLI" --workdir "$CONFIG_ROOT" stack status --output-format json)" || fail "Could not read local stack status."
    printf '%s' "$local_json" | node "$ROOT/scripts/write-local-supabase-env.mjs"
    ;;
  reset)
    run_in_namespace "$CLI" --workdir "$CONFIG_ROOT" db reset --no-seed
    ;;
  stop)
    check_checkout
    if namespace_exists; then
      if run_in_namespace "$CLI" --workdir "$CONFIG_ROOT" stack stop >/dev/null 2>&1; then
        printf 'Local Supabase stack stopped.\n'
      else
        fail "Local stop failed; raw output was discarded. Run the sanitized status command and inspect processes before retrying."
      fi
    else
      printf 'No isolated network namespace exists; no local stack was stopped.\n'
    fi
    ;;
  run)
    [[ "$#" -gt 0 ]] || fail "Provide a command after run."
    run_in_namespace "$@"
    ;;
  net-remove)
    check_checkout
    namespace_exists || { printf 'No local network namespace exists.\n'; exit 0; }
    local_pids="$(sudo -n ip netns pids "$NAMESPACE" || true)"
    [[ -z "$local_pids" ]] || fail "Processes remain in $NAMESPACE (PIDs withheld); stop the stack and app processes first."
    sudo -n ip netns del "$NAMESPACE"
    printf 'Removed empty network namespace %s.\n' "$NAMESPACE"
    ;;
  help|-h|--help)
    usage
    ;;
  *)
    usage >&2
    fail "Unknown command: $command"
    ;;
esac
