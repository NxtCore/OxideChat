#!/usr/bin/env bash
# Fails when a migration of the latest release was changed, renamed or removed: installations that ran it would not start.
set -euo pipefail

last_prelaunch=v0.8.1

tag=$(git -c versionsort.suffix=- ls-remote --tags --refs --sort=-v:refname origin 'v*' | sed -n '1s|.*refs/tags/||p')
if [ -z "$tag" ] || [ "$tag" = "$last_prelaunch" ]; then
    echo "No release after $last_prelaunch yet"
    exit 0
fi
git fetch --quiet --depth 1 origin "refs/tags/$tag:refs/tags/$tag"
changed=$(git diff --name-only --no-renames --diff-filter=MD "$tag" -- migrations)
if [ -n "$changed" ]; then
    echo "These migrations are part of $tag and must not change. Put the change in a new migration:"
    echo "$changed"
    exit 1
fi
echo "Migrations of $tag are unchanged"
