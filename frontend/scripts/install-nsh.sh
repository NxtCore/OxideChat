#!/bin/sh
set -eu
version=v0.11.1
case "$(uname -s)-$(uname -m)" in
	MINGW*ARM64* | MINGW*-aarch64) platform=windows-arm64 sum=b78a87133f4de4ce191f59957b5bffda5e6de70e1ff722b3b099801c599d24d2 ;;
	MINGW*) platform=windows-x86_64 sum=1fd76c6694523373cdcc0e7fdc9c9c18d3e8d4e8bd88e7c925d0a51134435be6 ;;
	Linux-x86_64) platform=linux-x86_64 sum=2458511b198e31e2c561a5ca4ac34bc84d0f4bcf3359eff6980d3c23385087b5 ;;
	Linux-aarch64) platform=linux-arm64 sum=e5e0d2682134d42f060d3e081e18db92f96632b795269995d5ddeb85867a2e23 ;;
	Darwin-arm64) platform=macos-arm64 sum=d9256eac09a4ace10a65efadf1b0251a7bd8da655676c7fa828d42bcad7ecbbd ;;
	Darwin-x86_64) platform=macos-x86_64 sum=e55aea7dc651340f83a15d0a3e35955ccd40bd8e31e25bb5a3bed71bae8aa607 ;;
	*) echo "No NSH for $(uname -s)-$(uname -m)" >&2; exit 1 ;;
esac
case "$platform" in windows-*) extension=zip ;; *) extension=tar.gz ;; esac
echo "NSH $version for $platform"
archive=$(mktemp)
trap 'rm -f "$archive"' EXIT
curl -fsSL --retry 3 "https://github.com/longbridge/nsh/releases/download/$version/nsh-$platform.$extension" -o "$archive"
if command -v sha256sum >/dev/null; then
	echo "$sum  $archive" | sha256sum -c -
else
	echo "$sum  $archive" | shasum -a 256 -c -
fi
if [ "$extension" = zip ]; then
	# Git Bash has no unzip, and its own tar cannot read a zip.
	"$(cygpath "$SYSTEMROOT")/System32/tar.exe" -xf "$(cygpath -w "$archive")" -C "$(cygpath -w "$1")"
else
	tar -xzf "$archive" -C "$1"
fi
