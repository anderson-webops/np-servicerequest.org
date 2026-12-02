#!/usr/bin/env bash
set -euo pipefail
artifact=$(realpath "${1:?Pass exact unpacked artifact}")
case_name=${2:-complete}
[[ "$case_name" == complete || "$case_name" == missing-module || "$case_name" == retained-v1.3.9 ]]
script_dir=$(cd -- "$(dirname -- "$0")" && pwd)
node=$(realpath "$(command -v node)")
test "$(id -u)" -ne 0
test "$(uname -s)" = Linux
test "$(uname -m)" = aarch64
test "$(node --version)" = v26.13.1
loaderMounts=()
if test -d /usr/lib64; then
  loaderMounts=(--symlink usr/lib64 /lib64)
fi
if [[ "$case_name" == complete ]]; then
  python3 -B "$script_dir/runtime-artifact.py" verify "$artifact"
fi
bwrap_command=(/usr/bin/bwrap)
sandbox_artifact="$artifact"
runtime_source="$script_dir/artifact-acceptance/runtime.mjs"
backend_smoke_source="$script_dir/backend-runtime-smoke.mjs"
smoke_source="$script_dir/post-deploy-smoke.mjs"
policy_source="$script_dir/../deploy/systemd/page-script-policy.mjs"
if [[ "$case_name" == retained-v1.3.9 ]]; then
  smoke_source=$(realpath "${3:?Pass the verified retained smoke script}")
else
  test "$#" -le 2
fi
runtime_path="$runtime_source"
backend_smoke_path="$backend_smoke_source"
smoke_path="$smoke_source"
policy_path="$policy_source"
if [[ "${NP_TEST_PRIVILEGED_BWRAP:-}" == 1 ]]; then
  bwrap_command=(sudo -n /usr/bin/bwrap)
  test -z "$(find "$artifact" -type l -print -quit)"
  temporary_source="$(mktemp -d /tmp/np-artifact-test.XXXXXXXX)"
  trap 'find "$temporary_source" -depth -delete' EXIT
  cp -R "$artifact" "$temporary_source/app"
  mkdir "$temporary_source/harness"
  cp "$runtime_source" "$backend_smoke_source" "$temporary_source/harness/"
  cp "$smoke_source" "$temporary_source/harness/post-deploy-smoke.mjs"
  cp "$policy_source" "$temporary_source/harness/page-script-policy.mjs"
  chmod 0755 "$temporary_source"
  cp "$node" "$temporary_source/node"
  chmod 0755 "$temporary_source/node"
  cmp -- "$node" "$temporary_source/node"
  node="$temporary_source/node"
  chmod -R a+rX "$temporary_source/app" "$temporary_source/harness"
  diff -qr "$artifact" "$temporary_source/app" >/dev/null
  sandbox_artifact="$temporary_source/app"
  harness_dir="$temporary_source/harness"
  runtime_path="$harness_dir/runtime.mjs"
  backend_smoke_path="$harness_dir/backend-runtime-smoke.mjs"
  smoke_path="$harness_dir/post-deploy-smoke.mjs"
  policy_path="$harness_dir/page-script-policy.mjs"
  cmp "$runtime_source" "$runtime_path"
  cmp "$backend_smoke_source" "$backend_smoke_path"
  cmp "$smoke_source" "$smoke_path"
  cmp "$policy_source" "$policy_path"
  if [[ "$case_name" == complete ]]; then
    python3 -B "$script_dir/runtime-artifact.py" verify "$sandbox_artifact"
  fi
fi
timeout -k 5 90 "${bwrap_command[@]}" --unshare-all --die-with-parent --new-session \
  --ro-bind /usr /usr --symlink usr/bin /bin --symlink usr/lib /lib "${loaderMounts[@]}" \
  --ro-bind "$node" /runtime/node --proc /proc --dev /dev --tmpfs /tmp \
  --ro-bind "$sandbox_artifact" /app \
  --ro-bind "$runtime_path" /harness/runtime.mjs \
  --ro-bind "$backend_smoke_path" /harness/backend-runtime-smoke.mjs \
  --ro-bind "$smoke_path" /harness/post-deploy-smoke.mjs \
  --ro-bind "$policy_path" /deploy/systemd/page-script-policy.mjs \
  --clearenv --setenv PATH /runtime:/usr/bin:/bin --setenv HOME /tmp \
  --chdir /app /runtime/node /harness/runtime.mjs "$case_name"
if [[ "$case_name" == complete ]]; then
  python3 -B "$script_dir/runtime-artifact.py" verify "$artifact"
fi
