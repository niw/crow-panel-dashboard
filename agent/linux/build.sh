#!/bin/bash
# Builds the agent's Linux image, an erofs file system for unkernel's aarch64 Linux in the browser, into
# agent/linux/build/linux.erofs.
#
# It boots unkernel's Debian in Node, with the network of this computer, and install.sh puts Node.js, the agent
# server, Claude Code, and Codex in it, then writes its root as a tar, which mkfs.erofs makes the image of here, with
# erofs-utils that erofs-utils.sh builds. So it needs neither Docker nor an aarch64 machine.
#
# NODE_VERSION picks Node.js, CLAUDE_CODE_VERSION Claude Code, and CODEX_VERSION Codex (default: the latest of each).
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../.." && pwd)
out="$here/build"
unkernel="$root/web/node_modules/.bin/unkernel"
node_version=${NODE_VERSION:-26.15.0}
claude_version=${CLAUDE_CODE_VERSION:-$(npm view @anthropic-ai/claude-code-linux-arm64 version)}
codex_version=${CODEX_VERSION:-$(npm view @openai/codex version)}

[ -x "$unkernel" ] || { echo "Run npm install in web first, which installs unkernel." >&2; exit 1; }
mkfs=$("$here/erofs-utils.sh")

stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT

echo "Node.js $node_version, Claude Code $claude_version, Codex $codex_version" >&2

# The agent server, with its packages for aarch64 Linux, and the shared code that it reads beside it.
mkdir "$stage/agent-server"
cp -R "$root/agent/server/package.json" "$root/agent/server/package-lock.json" \
	"$root/agent/server/src" "$root/agent/server/workspace" "$stage/agent-server/"
cp -RL "$root/web/shared" "$stage/agent-server/shared"
(cd "$stage/agent-server" && npm ci --omit=dev --os=linux --cpu=arm64 --libc=glibc --no-audit --no-fund)
# NOTE: The Agent SDK's own Claude Code is left out, since the server runs the one at its path, which is the same.
rm -rf "$stage/agent-server/node_modules/@anthropic-ai/claude-agent-sdk-linux-arm64"

node_tarball="node-v$node_version-linux-arm64.tar.xz"
curl -fsSL -o "$stage/node.tar.xz" "https://nodejs.org/dist/v$node_version/$node_tarball"
expected=$(curl -fsSL "https://nodejs.org/dist/v$node_version/SHASUMS256.txt" | awk -v f="$node_tarball" '$2 == f { print $1 }')
actual=$(shasum -a 256 "$stage/node.tar.xz" | cut -d' ' -f1)
[ -n "$expected" ] && [ "$expected" = "$actual" ] || { echo "$node_tarball does not match its checksum" >&2; exit 1; }

# The official build of Claude Code for aarch64 Linux, as npm installs it.
mkdir "$stage/claude-package"
(cd "$stage/claude-package" && npm pack --silent "@anthropic-ai/claude-code-linux-arm64@$claude_version" >/dev/null)
tar -xzf "$stage"/claude-package/*.tgz -C "$stage/claude-package"
mv "$stage/claude-package/package/claude" "$stage/claude"
rm -rf "$stage/claude-package"

# The official build of Codex for aarch64 Linux, as npm installs it: codex, and the host of its code mode, which it runs
# from beside itself. What the agent does not use stays out, such as its sandbox, which the agent runs without as it
# runs Claude Code without asking.
mkdir "$stage/codex-package"
(cd "$stage/codex-package" && npm pack --silent "@openai/codex@$codex_version-linux-arm64" >/dev/null)
tar -xzf "$stage"/codex-package/*.tgz -C "$stage/codex-package"
mkdir "$stage/codex"
mv "$stage/codex-package/package/vendor/aarch64-unknown-linux-musl/bin/codex" \
	"$stage/codex-package/package/vendor/aarch64-unknown-linux-musl/bin/codex-code-mode-host" "$stage/codex/"
rm -rf "$stage/codex-package"

cp "$here/install.sh" "$stage/install.sh"

# NOTE: The data disk keeps the root's changes, which would not fit in the guest's memory.
mkdir -p "$out"
"$unkernel" --distro debian --user root --mem 3584 --data "$stage/data.img" --mount "$stage:/stage" --mount "$out:/cache" \
	--timeout 3000 --input '{15}bash /stage/install.sh > /stage/install.log 2>&1; poweroff\n' > "$stage/console.log" 2>&1 || true
if [ ! -f "$stage/done" ]; then
	tail -40 "$stage/install.log" "$stage/console.log" >&2 || true
	echo "The image could not be built" >&2
	exit 1
fi

# NOTE: unkernel's kernel cannot read files compressed with lz4, so the image is compressed with zstd in clusters of
# 128 KiB, as unkernel's own images are. It is compressed here, since it would take far too long on the guest's
# emulated CPU.
mkdir -p "$out"
rm -f "$out/linux.erofs"
# NOTE: The kernel takes blocks of 4 KiB only, and mkfs.erofs would take the page size of the Mac, 16 KiB.
"$mkfs" --quiet --tar=f -b4096 -L kwroot -zzstd,level=15 -C131072 "$out/linux.erofs" "$stage/root.tar"
ls -lh "$out/linux.erofs"
