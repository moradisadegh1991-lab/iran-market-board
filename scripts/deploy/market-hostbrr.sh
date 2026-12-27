#!/usr/bin/env bash
set -Eeuo pipefail

sha=${1:?Pass the full release commit SHA}
[[ "$sha" =~ ^[0-9a-f]{40}$ ]] || { echo 'Expected a full Git commit SHA.' >&2; exit 1; }
service=market-live-web.service
dropin_dir="/etc/systemd/system/$service.d"
dropin="$dropin_dir/99-market-release.conf"
[[ $EUID -eq 0 ]] || { echo 'Run this script as root on HostBrr.' >&2; exit 1; }

exec 9>/run/lock/market-live-deploy.lock
flock -n 9 || { echo 'Another Market deployment is running.' >&2; exit 1; }
systemctl is-active --quiet "$service"
app_user=$(systemctl show "$service" -p User --value)
old_dir=$(systemctl show "$service" -p WorkingDirectory --value)
cgroup=$(systemctl show "$service" -p ControlGroup --value)
if [[ -z "$app_user" || "$app_user" = root || -z "$old_dir" || ! -d "$old_dir" ||
      -z "$cgroup" || ! -r "/sys/fs/cgroup$cgroup/cgroup.procs" ]]; then
  echo 'Could not verify the current service user, directory, and cgroup.' >&2
  exit 1
fi

listeners=$(ss -H -ltnp)
mapfile -t ports < <(
  while read -r pid; do
    awk -v token="pid=$pid," 'index($0, token) && $4 ~ /^127\.0\.0\.1:[0-9]+$/ {
      sub(/^127\.0\.0\.1:/, "", $4); print $4
    }' <<<"$listeners"
  done <"/sys/fs/cgroup$cgroup/cgroup.procs" | sort -u
)
[[ ${#ports[@]} -eq 1 ]] || { echo 'Expected exactly one loopback port for Market.' >&2; exit 1; }
port=${ports[0]}
base="http://127.0.0.1:$port"
curl -fsS --max-time 20 -o /dev/null "$base/api/holdings"

node_bin=$(command -v node)
npm_bin=$(command -v npm)
runuser -u "$app_user" -- "$node_bin" -e '
  const [major, minor] = process.versions.node.split(".").map(Number);
  if (major < 20 || (major === 20 && minor < 9)) process.exit(1);
'

repo_dir=${MARKET_REPO_DIR:-/home/agydev/workspaces/github/market}
release=$(mktemp -d "/opt/market-live-${sha:0:12}.XXXXXX")
chown "$app_user" "$release"
if [[ -d "$repo_dir/.git" ]] && git -C "$repo_dir" cat-file -e "${sha}^{commit}" 2>/dev/null; then
  git -C "$repo_dir" archive "$sha" | runuser -u "$app_user" -- tar -x -C "$release"
else
  curl -fsSL "https://codeload.github.com/moradisadegh1991-lab/iran-market-board/tar.gz/$sha" |
    runuser -u "$app_user" -- tar -xz --strip-components=1 -C "$release"
fi
for file in .env .env.local .env.production .env.production.local; do
  if [[ -f "$old_dir/$file" ]]; then
    runuser -u "$app_user" -- install -m 0600 "$old_dir/$file" "$release/$file"
  fi
done

runuser -u "$app_user" -- env \
  PATH="$(dirname "$node_bin"):/usr/local/bin:/usr/bin:/bin" \
  npm_config_cache="$release/.npm" \
  bash -c 'cd "$1" && "$2" ci && "$2" run build' _ "$release" "$npm_bin"


install -d -m 0755 "$dropin_dir"
state=$(mktemp -d /root/market-deploy-state.XXXXXX)
if [[ -e "$dropin" || -L "$dropin" ]]; then
  cp -a -- "$dropin" "$state/previous.conf"
fi
pending=$(mktemp "$dropin_dir/.market-release.XXXXXX")
cat > "$pending" <<UNIT
[Service]
WorkingDirectory=$release
ReadWritePaths=$release/.next/cache
EnvironmentFile=-/etc/market-live/brs.env
ExecStart=
ExecStart=$node_bin $release/node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port $port
UNIT
chmod 0644 "$pending"

rollback() {
  trap - ERR
  set +e
  printf 'Deployment verification failed. Restoring %s.\n' "$old_dir" >&2
  if [[ -e "$state/previous.conf" || -L "$state/previous.conf" ]]; then
    rm -f -- "$dropin"
    cp -a -- "$state/previous.conf" "$dropin"
  else
    rm -f -- "$dropin"
  fi
  if ! systemctl daemon-reload || ! systemctl restart "$service" ||
     ! curl -fsS --retry 5 --retry-connrefused --retry-delay 1 --max-time 15 -o /dev/null "$base/api/holdings"; then
    echo 'Rollback health check failed. Inspect the web unit before retrying.' >&2
  fi
  exit 1
}
trap rollback ERR
mv -fT -- "$pending" "$dropin"
systemctl daemon-reload
systemctl restart "$service"

for path in /settings /api/settings/arvan /api/holdings; do
  code=$(curl -fsS --retry 8 --retry-connrefused --retry-delay 1 --max-time 25 -o /dev/null -w '%{http_code}' "$base$path")
  printf '%s HTTP %s\n' "$path" "$code"
  [[ "$code" = 200 ]]
done
code=$(curl -sS --max-time 15 -X POST -H 'Content-Type: application/json' --data '{}' -o /dev/null -w '%{http_code}' "$base/api/settings/arvan")
printf '/api/settings/arvan without admin secret HTTP %s (expected 403)\n' "$code"
[[ "$code" = 403 ]]
trap - ERR
printf 'Deployed %s\nRelease %s\nPrevious service configuration: %s\n' "$sha" "$release" "$state"
