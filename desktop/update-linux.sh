#!/bin/bash
set -u
package=$1
port=${6:-7690}
digest=$7
target_version=${8:-}
target_build=${9:-}
target_commit=${10:-}

# Never write directly to caller-supplied resultFile ($5) as root (symlink safety).
# Report structured outcomes via stdout protocol markers for the unprivileged app.
emit_error() {
  local phase="$1" code="$2" message="$3"
  if [ -x /opt/ragent/runtime/node ]; then
    /opt/ragent/runtime/node -e 'process.stdout.write("RAGENT_ERROR:" + JSON.stringify({phase:process.argv[1],code:process.argv[2],message:process.argv[3]}) + "\n")' "$phase" "$code" "$message" 2>/dev/null || printf 'RAGENT_ERROR:{"phase":"%s","code":"%s"}\n' "$phase" "$code"
  else
    printf 'RAGENT_ERROR:{"phase":"%s","code":"%s"}\n' "$phase" "$code"
  fi
  exit 1
}

normalize_marker() {
  local value="${1:-}"
  value="${value#v}"
  value="${value#V}"
  printf '%s' "${value%%+*}"
}

[ "$(id -u)" = 0 ] || emit_error "init" "not-root" "Root privileges required"
case "$port" in ''|*[!0-9]*) emit_error "init" "invalid-port" "Invalid service port" ;; esac
os_field() {
  sed -n "s/^$1=\"\{0,1\}\([^\" ]*\)\"\{0,1\}$/\1/p" /etc/os-release
}
os_id=$(os_field ID)
os_version=$(os_field VERSION_ID)
machine=$(uname -m)
case "$os_id:$os_version" in
  ubuntu:22.04|ubuntu:24.04|ubuntu:26.04|debian:12|debian:13) target=deb ;;
  rhel:9|rhel:9.*)
    printf '%s\n' "$os_version" | /usr/bin/grep -Eq '^9(\.[0-9]+)?$' || emit_error "init" "unsupported-os" "Unsupported RHEL version"
    target=rpm ;;
  *) emit_error "init" "unsupported-os" "Unsupported Linux distribution" ;;
esac
case "$target:$machine:${package##*.}" in
  deb:x86_64:deb) format=deb; package_arch=amd64 ;;
  deb:aarch64:deb) format=deb; package_arch=arm64 ;;
  rpm:x86_64:rpm) format=rpm; package_arch=x86_64 ;;
  *) emit_error "init" "unsupported-arch" "Unsupported package format or architecture" ;;
esac
case "$digest" in *[!0-9a-f]*|'') emit_error "verify-package" "invalid-digest" "Invalid SHA-256 digest" ;; esac
[ "${#digest}" = 64 ] || emit_error "verify-package" "invalid-digest" "Invalid SHA-256 digest length"
secure=$(mktemp -d /var/tmp/ragent-update.XXXXXXXX) || emit_error "verify-package" "staging-failed" "Failed to create staging directory"
trap 'rm -f "$secure/package.$format"; rmdir "$secure"' EXIT
install -m 0600 "$package" "$secure/package.$format" || emit_error "verify-package" "copy-failed" "Failed to stage package"
[ "$(sha256sum "$secure/package.$format" | cut -d ' ' -f1)" = "$digest" ] || emit_error "verify-package" "checksum-mismatch" "Package checksum mismatch"
if [ "$format" = deb ]; then
  [ "$(/usr/bin/dpkg-deb -f "$secure/package.deb" Package)" = ragent ] || emit_error "verify-package" "invalid-package" "Unexpected Debian package name"
  [ "$(/usr/bin/dpkg-deb -f "$secure/package.deb" Architecture)" = "$package_arch" ] || emit_error "verify-package" "invalid-arch" "Unexpected Debian package architecture"
else
  [ "$(/usr/bin/rpm -qp --qf '%{NAME} %{ARCH}' "$secure/package.rpm")" = "ragent $package_arch" ] || emit_error "verify-package" "invalid-package" "Unexpected RPM package identity"
fi

waited=0
while :; do
  /usr/bin/ragent restart-check --check-only --json >/dev/null 2>&1
  code=$?
  [ "$code" = 0 ] && break
  if [ "$code" != 3 ]; then emit_error "waiting-idle" "restart-check-failed" "restart-check exited with $code"; fi
  if [ "$waited" -ge 180 ]; then emit_error "waiting-idle" "wait-timeout" "Timed out waiting for running tasks to finish"; fi
  echo RAGENT_WAITING
  sleep 5
  waited=$((waited + 1))
done

echo RAGENT_INSTALLING
if [ "$format" = deb ]; then
  DEBIAN_FRONTEND=noninteractive /usr/bin/dpkg --force-confold -i "$secure/package.deb" || emit_error "install" "dpkg-failed" "dpkg installation failed"
else
  /usr/bin/dnf -y install "$secure/package.rpm" || emit_error "install" "dnf-failed" "dnf installation failed"
fi

service_active=0
for n in $(seq 1 60); do
  if systemctl is-active --quiet ragent; then service_active=1; break; fi
  sleep 1
done
[ "$service_active" = 1 ] || emit_error "post-verify" "service-inactive" "ragent service did not become active"

installed_version=$(normalize_marker "$(cat /opt/ragent/app/.ragent-package-version 2>/dev/null || true)")
installed_build=$(normalize_marker "$(cat /opt/ragent/app/.ragent-package-build 2>/dev/null || true)")
installed_commit=$(printf '%s' "$(cat /opt/ragent/app/.ragent-source-commit 2>/dev/null || true)" | tr 'A-F' 'a-f' | tr -d '[:space:]')
expected_version=$(normalize_marker "$target_version")
expected_build=$(normalize_marker "$target_build")
expected_commit=$(printf '%s' "$target_commit" | tr 'A-F' 'a-f' | tr -d '[:space:]')

if [ -n "$expected_version" ] && [ "$installed_version" != "$expected_version" ]; then
  emit_error "post-verify" "post-verify-mismatch" "Installed version $installed_version != expected $expected_version"
fi
if [ -n "$expected_build" ] && [ -n "$installed_build" ] && [ "$installed_build" != "$expected_build" ]; then
  emit_error "post-verify" "post-verify-mismatch" "Installed build $installed_build != expected $expected_build"
fi
if [ -n "$expected_commit" ] && [ -n "$installed_commit" ] && [ "$installed_commit" != "$expected_commit" ]; then
  emit_error "post-verify" "post-verify-mismatch" "Installed commit $installed_commit != expected $expected_commit"
fi

healthy=0
for n in $(seq 1 60); do
  if [ -x /opt/ragent/runtime/node ]; then
    if /opt/ragent/runtime/node -e 'fetch("http://127.0.0.1:" + process.argv[1] + "/healthz",{signal:AbortSignal.timeout(2000)}).then(r=>r.ok?r.json():null).then(j=>process.exit(j&&j.ok===true?0:1)).catch(()=>process.exit(1))' "$port" >/dev/null 2>&1; then
      healthy=1; break
    fi
  elif command -v curl >/dev/null 2>&1; then
    if curl -fsS --max-time 2 "http://127.0.0.1:${port}/healthz" | grep -q '"ok"[[:space:]]*:[[:space:]]*true'; then
      healthy=1; break
    fi
  fi
  sleep 1
done
[ "$healthy" = 1 ] || emit_error "post-verify" "service-unhealthy" "Service /healthz did not become ready on port $port"

if [ -x /opt/ragent/runtime/node ]; then
  /opt/ragent/runtime/node -e 'process.stdout.write("RAGENT_VERIFIED:" + JSON.stringify({version:process.argv[1],build:process.argv[2],commit:process.argv[3]}) + "\n")' "$installed_version" "$installed_build" "$installed_commit"
else
  printf 'RAGENT_VERIFIED:{"version":"%s","build":"%s","commit":"%s"}\n' "$installed_version" "$installed_build" "$installed_commit"
fi
exit 0
