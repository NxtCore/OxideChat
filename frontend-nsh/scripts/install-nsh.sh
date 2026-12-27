#!/bin/sh
# Puts the pinned NSH into <directory>/nsh. The apps in use must have this version or a newer one: raise it only after they do.
set -eu
version=v0.11.1
case "$(uname -m)" in
	x86_64) platform=linux-x86_64 sum=2458511b198e31e2c561a5ca4ac34bc84d0f4bcf3359eff6980d3c23385087b5 ;;
	aarch64) platform=linux-arm64 sum=e5e0d2682134d42f060d3e081e18db92f96632b795269995d5ddeb85867a2e23 ;;
	*) echo "No NSH for $(uname -m)" >&2; exit 1 ;;
esac
curl -fsSL "https://github.com/longbridge/nsh/releases/download/$version/nsh-$platform.tar.gz" -o /tmp/nsh.tar.gz
echo "$sum  /tmp/nsh.tar.gz" | sha256sum -c -
tar -xzf /tmp/nsh.tar.gz -C "$1"
rm /tmp/nsh.tar.gz
