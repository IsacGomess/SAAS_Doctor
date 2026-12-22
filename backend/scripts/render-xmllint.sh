#!/usr/bin/env bash
# Executado apenas no build do backend no Render. Sem sudo e sem acesso ao banco.
set -euo pipefail
cd "$(dirname "$0")/.."
version=2.15.4
sha=98087fd181d9070724f3fbc65c7377db03038eb92bd882374daff44940138821
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
archive="$tmp/libxml2.tar.xz"
curl --fail --silent --show-error --location --proto '=https' --retry 2 --max-time 120 \
  "https://download.gnome.org/sources/libxml2/2.15/libxml2-$version.tar.xz" -o "$archive"
printf '%s  %s\n' "$sha" "$archive" | sha256sum -c -
tar -xJf "$archive" -C "$tmp"
(
  cd "$tmp/libxml2-$version"
  ./configure --quiet --disable-shared --enable-static --without-python --without-lzma --without-zlib --without-readline
  make -s -j2 xmllint
)
mkdir -p .render-bin
install -m 755 "$tmp/libxml2-$version/xmllint" .render-bin/xmllint
.render-bin/xmllint --version
# O teste precisa usar os arquivos da entrega, sem recorrer ao ZIP local.
unset TISS_TEST_XSD_ZIP
export TISS_TEST_XSD_DIR="${TISS_XSD_DIR:-./xsd-tiss-040300}"
NODE_ENV=test node --test tests/tissXml.test.js
