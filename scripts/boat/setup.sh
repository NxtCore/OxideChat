#!/usr/bin/env bash
# Builds the OxideChat dev environment on a boat sandbox. Safe to run again; see README.md.
# Usage: scripts/boat/setup.sh [--reset-db]
set -euo pipefail

[[ -n ${BOAT_ID:-} ]] || { echo "Run this on a boat sandbox, not on your own machine" >&2; exit 1; }
[[ $# -eq 0 || $* == --reset-db ]] || { echo "Usage: $0 [--reset-db]" >&2; exit 1; }

here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
root=$(cd "$here/../.." && pwd)
cd "$root"

step() { echo; echo "==> $*"; }
db() { docker exec -i oxidechat-db psql -U postgres -v ON_ERROR_STOP=1 "$@"; }
wait_for() {
	for _ in $(seq "$2"); do
		curl -fsS -o /dev/null "$1" 2>/dev/null && return
		sleep 1
	done
	echo "$1 did not answer within $2 seconds; see journalctl -u oxidechat-backend -u oxidechat-frontend" >&2
	return 1
}

step "System packages"
command -v caddy >/dev/null || { sudo apt-get update -qq && sudo DEBIAN_FRONTEND=noninteractive NEEDRESTART_SUSPEND=1 apt-get install -y -qq caddy >/dev/null; }
# The preinstalled Bun is older than the one that wrote bun.lock and refuses it; ~/.local/bin comes first in PATH.
[[ -x ~/.local/bin/bun ]] || curl -fsSL https://bun.sh/install | BUN_INSTALL="$HOME/.local" bash >/dev/null
hash -r
command -v sqlx >/dev/null || cargo install sqlx-cli --no-default-features --features postgres --locked --quiet --root "$HOME/.local"

step "Settings"
if [[ ! -f .env ]]; then
	cat >.env <<-'ENV'
		POSTGRES_HOST=127.0.0.1
		POSTGRES_PORT=5432
		POSTGRES_DB=oxidechat
		POSTGRES_USER=postgres
		POSTGRES_PASSWORD=postgres
		DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5432/oxidechat
		HOST=127.0.0.1
		PORT=4301
		BASE_URL=http://localhost:8080
		OIDC_ALLOW_PRIVATE_HOSTS=true
	ENV
fi

step "PostgreSQL"
# Installed outside the repository, so the service also starts on branches without scripts/boat.
sudo install -m 755 "$here/start-db.sh" /usr/local/bin/oxidechat-start-db
oxidechat-start-db
# Makes boat save the database files exactly when it stops the sandbox.
sudo touch /etc/boat-exact-stop
if [[ ${1:-} == --reset-db ]]; then
	sudo systemctl stop oxidechat-backend 2>/dev/null || true
	db -q -c "DROP DATABASE IF EXISTS oxidechat WITH (FORCE)" -c "CREATE DATABASE oxidechat"
fi
db -q -d oxidechat -c "CREATE EXTENSION IF NOT EXISTS vector"
sqlx migrate run

step "Backend"
cargo build

step "Frontend"
(cd legacy && bun install --frozen-lockfile)
(cd frontend && bun install --frozen-lockfile)

step "Services"
unit() {
	sudo tee "/etc/systemd/system/oxidechat-$1.service" >/dev/null <<-UNIT
		[Unit]
		Description=OxideChat $1 (dev)
		After=network.target docker.service
		StartLimitIntervalSec=0

		[Service]
		User=$USER
		WorkingDirectory=$2
		Environment=HOME=$HOME PATH=$PATH RUSTUP_HOME=${RUSTUP_HOME:-$HOME/.rustup} CARGO_HOME=${CARGO_HOME:-$HOME/.cargo}
		$4
		ExecStart=$3
		TimeoutStartSec=infinity
		Restart=always
		RestartSec=5

		[Install]
		WantedBy=multi-user.target
	UNIT
}
unit backend "$root" "$(command -v cargo) run" ExecStartPre=/usr/local/bin/oxidechat-start-db
unit frontend "$root/frontend" "$(command -v bun) run web --host 127.0.0.1 --port 5174" Environment=API=http://127.0.0.1:4301
sudo cp "$here/Caddyfile" /etc/caddy/Caddyfile
sudo systemctl daemon-reload
sudo systemctl enable --quiet oxidechat-backend oxidechat-frontend caddy
sudo systemctl restart oxidechat-backend oxidechat-frontend caddy
wait_for http://127.0.0.1:8080/api/v1/health 300
wait_for http://127.0.0.1:8080/ 300

step "Sample data"
(cd "$here" && bun seed.ts)

step "Ready: run 'boat forward $BOAT_ID --remote 8080' on your computer and open http://localhost:8080"
