#!/bin/bash
# Prints the path of a mkfs.erofs that compresses with zstd, which build.sh needs, and builds erofs-utils from its
# source into agent/linux/build/erofs-utils when it has none.
# NOTE: unkernel's kernel reads only zstd of the compressions that erofs has, and the builds of package managers,
# such as Homebrew's, leave zstd out.
# It needs autoconf, automake, libtool, pkg-config, and zstd, such as from Homebrew.
set -euo pipefail

version=1.9.4
sha256=7d135aa2550326a5acf20f53c518aea5a8900015ce50700044e40f818c31dd80
here=$(cd "$(dirname "$0")" && pwd)
prefix="$here/build/erofs-utils"
mkfs="$prefix/bin/mkfs.erofs"

has_zstd() { "$1" --help 2>&1 | grep -q 'zstd'; }

if [ -x "$mkfs" ] && has_zstd "$mkfs"; then
	echo "$mkfs"
	exit 0
fi

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
curl -fsSL -o "$work/erofs-utils.tar.gz" \
	"https://git.kernel.org/pub/scm/linux/kernel/git/xiang/erofs-utils.git/snapshot/erofs-utils-$version.tar.gz"
actual=$(shasum -a 256 "$work/erofs-utils.tar.gz" | cut -d' ' -f1)
[ "$actual" = "$sha256" ] || { echo "erofs-utils $version does not match its checksum: $actual" >&2; exit 1; }
tar -xzf "$work/erofs-utils.tar.gz" -C "$work"
(
	cd "$work/erofs-utils-$version"
	if command -v glibtoolize >/dev/null; then export LIBTOOLIZE=glibtoolize; fi
	if command -v brew >/dev/null; then export PKG_CONFIG_PATH="$(brew --prefix)/lib/pkgconfig"; fi
	./autogen.sh
	./configure --prefix="$prefix" --with-libzstd --disable-fuse --without-uuid --without-selinux
	make -j"$(getconf _NPROCESSORS_ONLN)"
	make install
) >&2
has_zstd "$mkfs" || { echo "The mkfs.erofs that was built cannot compress with zstd" >&2; exit 1; }
echo "$mkfs"
