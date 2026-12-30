#!/usr/bin/env bash
# Adds a table with the SHA-256 checksum of every given file to the summary of the workflow run.
set -euo pipefail

title=${1:?expected a title}
shift
{
    printf '### %s\n\n| File | SHA-256 |\n| --- | --- |\n' "$title"
    for file in "$@"; do
        sum=$(openssl dgst -sha256 -r "$file")
        printf '| %s | `%s` |\n' "$(basename "$file")" "${sum%% *}"
    done
    echo
} >> "$GITHUB_STEP_SUMMARY"
