#!/usr/bin/env bash
# Starts the dev database and waits until it answers. The backend service runs this on every start: boat does not
# reliably bring the container back on a fork, only its volume.
set -euo pipefail

until docker info >/dev/null 2>&1; do sleep 1; done
docker start oxidechat-db >/dev/null 2>&1 || docker run -d --name oxidechat-db --restart unless-stopped \
	-e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=oxidechat -p 127.0.0.1:5432:5432 \
	-v oxidechat-db:/var/lib/postgresql/data pgvector/pgvector:pg17 >/dev/null
# Over TCP: while the image initialises a new volume, its temporary server answers on the socket only.
until docker exec oxidechat-db pg_isready -q -h 127.0.0.1 -U postgres; do sleep 1; done
