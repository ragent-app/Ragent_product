#!/bin/bash
set -u
package=$1
app=$2
parent=$4
result=$5
port=${6:-7690}
digest=$7
target_version=${8:-}
target_build=${9:-}
target_commit=${10:-}
log_file=${11:-}
dir=$(dirname "$package")
log_file="${log_file:-$dir/install.log}"
mkdir -p "$(dirname "$log_file")" 2>/dev/null || true

# Preserve FD 3 for protocol markers; capture all stdout/stderr from line 1.
exec 3>&1
exec >>"$log_file" 2>&1
printf '[%s] Starting macOS updater pid=%s parent=%s port=%s targetVersion=%s targetBuild=%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$$" "$parent" "$port" "$target_version" "$target_build"

ready_sent=0
mount="$dir/mount"
backup="${app}.ragent-update-backup-$$"
failed="${app}.ragent-update-failed-$$"
cli="$app/Contents/Resources/ragent"
stop="$app/Contents/Resources/ragent-stop"

normalize_marker() {
  local value="${1:-}"
  value="${value#v}"
  value="${value#V}"
  printf '%s' "${value%%+*}"
}

json_escape() {
  printf '%s' "$1" | /usr/bin/sed 's/\\/\\\\/g; s/"/\\"/g' | /usr/bin/tr '\r\n' '  '
}

status() {
  local state="$1" phase="${2:-}" err_code="${3:-}" err_msg="${4:-}"
  local ts esc_msg esc_log esc_ver esc_build esc_commit
  ts=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  esc_msg=$(json_escape "$err_msg")
  esc_log=$(json_escape "$log_file")
  esc_ver=$(json_escape "$target_version")
  esc_build=$(json_escape "$target_build")
  esc_commit=$(json_escape "$target_commit")
  printf '{"schemaVersion":1,"platform":"darwin","status":"%s","phase":"%s","digest":"%s","targetVersion":"%s","targetBuild":"%s","targetCommit":"%s","errorCode":"%s","errorMessage":"%s","logPath":"%s","timestamp":"%s"}\n' \
    "$state" "$phase" "$digest" "$esc_ver" "$esc_build" "$esc_commit" "$err_code" "$esc_msg" "$esc_log" "$ts" > "$result"
}

fail() {
  local phase="${1:-install}" err_code="${2:-installation-failed}" err_msg="${3:-Update failed}"
  printf '[%s] ERROR [%s/%s] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$phase" "$err_code" "$err_msg"
  status failed "$phase" "$err_code" "$err_msg"
  if [ "$ready_sent" = 0 ]; then
    printf 'RAGENT_ERROR:{"phase":"%s","code":"%s","message":"%s"}\n' "$phase" "$err_code" "$(json_escape "$err_msg")" >&3
  fi
  "$cli" restart-check --end --json >/dev/null 2>&1 || true
  if [ -d "$app" ]; then /usr/bin/open "$app" >/dev/null 2>&1 || true; fi
  exit 1
}

run_command() {
  if [ -w "$(dirname "$app")" ]; then /bin/bash -c "$1"; else
    /usr/bin/osascript -e 'on run argv' -e 'do shell script (item 1 of argv) with administrator privileges' -e 'end run' "$1"
  fi
}

case "$port" in ''|*[!0-9]*) fail init invalid-port "Invalid service port" ;; esac
case "$digest" in *[!0-9a-f]*|'') fail verify-package invalid-digest "Invalid SHA-256 digest" ;; esac
[ "${#digest}" = 64 ] || fail verify-package invalid-digest "Invalid SHA-256 digest length"
[ "$(/usr/bin/shasum -a 256 "$package" | /usr/bin/awk '{print $1}')" = "$digest" ] || fail verify-package checksum-mismatch "Package checksum mismatch"

mkdir -p "$mount" || fail mount mount-dir-failed "Could not create mount directory"
/usr/bin/hdiutil attach -readonly -nobrowse -mountpoint "$mount" "$package" || fail mount hdiutil-attach-failed "Could not mount DMG"
trap '/usr/bin/hdiutil detach "$mount" >/dev/null 2>&1 || true' EXIT
[ -d "$mount/Ragent.app" ] || fail verify-package missing-bundle "Ragent.app missing inside DMG"
[ "$(/usr/libexec/PlistBuddy -c 'Print CFBundleIdentifier' "$mount/Ragent.app/Contents/Info.plist")" = cloud.agenton.ragent ] || fail verify-package invalid-bundle-id "Unexpected CFBundleIdentifier"

waited=0
while :; do
  "$cli" restart-check --json >/dev/null 2>&1
  code=$?
  [ "$code" = 0 ] && break
  if [ "$code" != 3 ]; then fail waiting-idle restart-check-failed "restart-check exited with $code"; fi
  if [ "$waited" -ge 180 ]; then fail waiting-idle wait-timeout "Timed out waiting for running tasks to finish"; fi
  printf 'RAGENT_WAITING\n' >&3
  sleep 5
  waited=$((waited + 1))
done

ready_sent=1
printf 'RAGENT_READY\n' >&3
printf '[%s] Emitted RAGENT_READY; waiting for desktop exit\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"

for n in $(seq 1 90); do kill -0 "$parent" 2>/dev/null || break; sleep 1; done
if kill -0 "$parent" 2>/dev/null; then fail wait-parent-exit parent-exit-timeout "Desktop did not close within 90 seconds"; fi
"$stop" || fail stop stop-failed "Failed to stop existing Ragent service"
# A single installed bundle can host multiple instances. Never replace it
# while another instance is still running from the same bundle.
server_command="$app/Contents/Resources/runtime/node $app/Contents/Resources/app/chat-server.mjs"
if /bin/ps -ax -o command= | /usr/bin/grep -Fx "$server_command" >/dev/null; then fail stop another-instance-running "Another Ragent instance is still running"; fi

printf -v qapp '%q' "$app"
printf -v qbackup '%q' "$backup"
printf -v qnew '%q' "$mount/Ragent.app"
printf -v qfailed '%q' "$failed"
command="test ! -e $qbackup && test ! -e $qfailed && mv $qapp $qbackup && ( /usr/bin/ditto $qnew $qapp || { if test -e $qapp; then mv $qapp $qfailed; fi; mv $qbackup $qapp; exit 1; } )"
if ! run_command "$command"; then
  if [ -e "$backup" ] && [ ! -e "$app" ]; then run_command "mv $qbackup $qapp" || true; fi
  fail install swap-failed "Failed to replace Ragent.app"
fi

"$app/Contents/Resources/ragent" restart-check --end --json >/dev/null 2>&1 || true
/usr/bin/open "$app" || true

healthy=0
for n in $(seq 1 60); do
  if /usr/bin/curl -fsS --max-time 2 "http://127.0.0.1:$port/healthz" >/dev/null 2>&1; then
    healthy=1; break
  fi
  sleep 1
done

verify_ok=0
verify_err=""
if [ "$healthy" = 1 ]; then
  verify_ok=1
  installed_version=$(normalize_marker "$(cat "$app/Contents/Resources/app/.ragent-package-version" 2>/dev/null || true)")
  installed_build=$(normalize_marker "$(cat "$app/Contents/Resources/app/.ragent-package-build" 2>/dev/null || true)")
  installed_commit=$(printf '%s' "$(cat "$app/Contents/Resources/app/.ragent-source-commit" 2>/dev/null || true)" | tr 'A-F' 'a-f' | tr -d '[:space:]')
  expected_version=$(normalize_marker "$target_version")
  expected_build=$(normalize_marker "$target_build")
  expected_commit=$(printf '%s' "$target_commit" | tr 'A-F' 'a-f' | tr -d '[:space:]')
  if [ -n "$expected_version" ] && [ "$installed_version" != "$expected_version" ]; then
    verify_ok=0; verify_err="Installed version $installed_version != expected $expected_version"
  elif [ -n "$expected_build" ] && [ -n "$installed_build" ] && [ "$installed_build" != "$expected_build" ]; then
    verify_ok=0; verify_err="Installed build $installed_build != expected $expected_build"
  elif [ -n "$expected_commit" ] && [ -n "$installed_commit" ] && [ "$installed_commit" != "$expected_commit" ]; then
    verify_ok=0; verify_err="Installed commit $installed_commit != expected $expected_commit"
  fi
else
  verify_err="Service /healthz did not become ready on port $port"
fi

if [ "$verify_ok" = 1 ]; then
  detached=0
  for attempt in 1 2 3; do
    if /usr/bin/hdiutil detach "$mount" >/dev/null 2>&1; then detached=1; trap - EXIT; break; fi
    sleep 1
  done
  if [ "$detached" = 0 ]; then
    printf '[%s] WARNING: hdiutil detach failed after verified upgrade; leaving cleanup to exit trap\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  fi
  cleanup_cmd="rm -rf $qbackup"
  for stale in "${app}.ragent-update-backup-"*; do
    [ -e "$stale" ] || continue
    [ "$stale" = "$backup" ] && continue
    printf -v qstale '%q' "$stale"
    cleanup_cmd="$cleanup_cmd $qstale"
  done
  run_command "$cleanup_cmd" || printf '[%s] WARNING: failed to remove backup bundle(s)\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  status installed installed "" ""
  printf '[%s] Update verified and complete\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  exit 0
fi

# Restore the old application only after verifying that no new task is active.
if "$app/Contents/Resources/ragent" restart-check --json >/dev/null 2>&1 && "$app/Contents/Resources/ragent-stop"; then
  if run_command "mv $qapp $qfailed && mv $qbackup $qapp"; then
    "$cli" restart-check --end --json >/dev/null 2>&1 || true
    /usr/bin/open "$app" >/dev/null 2>&1 || true
  fi
fi
status failed post-verify post-verify-mismatch "$verify_err"
exit 1
