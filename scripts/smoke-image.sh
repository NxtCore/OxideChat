#!/usr/bin/env bash
set -euo pipefail

image=${1:?expected image reference}
web=${2:?expected solid or nuxt}
version=${3:-}
work=$(mktemp -d)
network=$(docker network create "oxide-smoke-${work##*.}")
cleanup() {
    if [ "$?" -ne 0 ] && [ -n "${app:-}" ]; then docker logs --tail 80 "$app" || true; fi
    if [ -n "${app:-}" ]; then docker rm -fv "$app" >/dev/null; fi
    if [ -n "${db:-}" ]; then docker rm -fv "$db" >/dev/null; fi
    docker network rm "$network" >/dev/null
    rm -rf "$work"
}
trap cleanup EXIT

db=$(docker run -d --network "$network" --network-alias postgres -e POSTGRES_PASSWORD=smoke pgvector/pgvector:pg16)
for _ in {1..60}; do
    if docker exec "$db" pg_isready -h 127.0.0.1 -U postgres >/dev/null; then break; fi
    sleep 1
done
docker exec "$db" pg_isready -h 127.0.0.1 -U postgres
app=$(docker run -d --network "$network" -p 127.0.0.1::8080 \
    -e POSTGRES_HOST=postgres -e POSTGRES_DB=postgres -e POSTGRES_USER=postgres -e POSTGRES_PASSWORD=smoke \
    -e BASE_URL=https://chat.example.com "$image")
base="http://$(docker port "$app" 8080/tcp)"
for _ in {1..60}; do
    if curl -fs --max-time 3 "$base/api/v1/health" -o /dev/null; then break; fi
    test "$(docker inspect -f '{{.State.Running}}' "$app")" = true
    sleep 1
done
curl -fsS --max-time 5 "$base/api/v1/health" -o /dev/null
curl -fsS --retry 10 --retry-delay 1 --max-time 10 -D "$work/headers" "$base/" -o "$work/page"
grep -qi '^content-security-policy:.*frame-ancestors' "$work/headers"
curl -fsS "$base/licenses.txt" -o "$work/licenses"
grep -q '^# Third-party notices' "$work/licenses"
docker exec "$app" sh -c 'cd /app/licenses && test -s LICENSE && test -s THIRD_PARTY_NOTICES.md && test -s rust-crates.txt'
case "$web" in
    solid)
        asset=$(sed -n 's|.*src="\(/assets/[^"]*\.js\)".*|\1|p' "$work/page" | head -1)
        test -n "$asset"
        curl -fsS "$base$asset" -o /dev/null
        curl -fsS "$base/settings" | cmp "$work/page" -
        curl -fsS -D "$work/preview" "$base/code-preview.html" -o /dev/null
        grep -qi '^content-security-policy: sandbox allow-scripts' "$work/preview"
        test "$(curl -sS -o /dev/null -w '%{http_code}' "$base/assets/missing.js")" = 404
        curl -fsS -D "$work/pane" "$base/office/pane.html" -o /dev/null
        grep -qi '^content-security-policy:.*frame-ancestors https://\*\.officeapps\.live\.com' "$work/pane"
        if grep -qi '^x-frame-options:' "$work/pane"; then exit 1; fi
        curl -fsS "$base/api/v1/office/manifest.xml" -o "$work/manifest"
        grep -q 'https://chat.example.com/office/pane.html' "$work/manifest"
        ;;
    nuxt) grep -q '/_nuxt/' "$work/page" ;;
    *) exit 2 ;;
esac
if [ -n "$version" ]; then
    curl -fsS "$base/app/interface.json" -o "$work/interface.json"
    curl -fsS "$base/app/interface.nshpkg" -o "$work/interface.nshpkg"
    if [ -n "${4:-}" ]; then
        cmp "$4/interface.json" "$work/interface.json"
        cmp "$4/interface.nshpkg" "$work/interface.nshpkg"
    fi
    digest=$(shasum -a 256 "$work/interface.nshpkg" | cut -d ' ' -f1)
    jq -e --arg version "$version" --arg digest "$digest" \
        '.version == $version and .sha256 == $digest and (.runtime | length > 0)' "$work/interface.json"
else
    for file in interface.json interface.nshpkg; do
        test "$(curl -sS -o /dev/null -w '%{http_code}' "$base/app/$file")" = 404
    done
fi
docker stop -t 15 "$app" >/dev/null
test "$(docker inspect -f '{{.State.ExitCode}}' "$app")" = 0
echo "Passed $web image smoke test"
