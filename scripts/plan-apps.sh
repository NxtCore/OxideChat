#!/usr/bin/env bash
# Prints the version and the desktop builds of a run of apps.yml. VERSION and INPUTS (JSON) are what the form contains.
set -euo pipefail

version=${VERSION:-}
if [ -z "$version" ]; then
    if [ "$GITHUB_REF_TYPE" = tag ]; then version=${GITHUB_REF_NAME#v}; else version=$(jq -er .version frontend/nsh.json); fi
fi
if ! [[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]]; then
    echo "::error::'$version' is not a version such as 0.9.1." >&2
    exit 1
fi
if [ "$GITHUB_EVENT_NAME" = workflow_dispatch ] && ! jq -e 'any(.[]; . == true or . == "true")' <<< "$INPUTS" > /dev/null; then
    echo "::error::Choose at least one app to build." >&2
    exit 1
fi

echo "version=$version"
jq -r '
    (. // {}) as $chosen
    | [
        {id: "linux_x64", name: "Linux x64", runner: "ubuntu-24.04", command: "app:linux --format deb"},
        {id: "linux_arm64", name: "Linux arm64", runner: "ubuntu-24.04-arm", command: "app:linux --format deb"},
        {id: "windows_x64", name: "Windows x64", runner: "windows-2025", command: "app:windows"},
        {id: "windows_arm64", name: "Windows arm64", runner: "windows-11-arm", command: "app:windows"}
    ]
    | map(select($chosen[.id] | . == true or . == "true"))
    | "desktop=\(tojson)"
' <<< "${INPUTS:-null}"
