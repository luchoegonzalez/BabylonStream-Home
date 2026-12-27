#!/bin/sh
set -eu
cd "$(dirname "$0")/../tv"
tmp=$(mktemp -d)
trap 'rm -f "$tmp/BabylonStream.zip"; rmdir "$tmp"' EXIT
zip -Xq -r "$tmp/BabylonStream.zip" manifest components images source -x '*/.*'
unzip -tq "$tmp/BabylonStream.zip"
mv "$tmp/BabylonStream.zip" ../BabylonStream.zip
