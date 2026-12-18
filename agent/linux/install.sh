#!/bin/bash
# Runs as root in unkernel's Debian, which build.sh boots: installs what the agent needs on top of Debian, then writes
# the whole root file system as /stage/root.tar, which build.sh makes the agent's image of.
set -euxo pipefail

export DEBIAN_FRONTEND=noninteractive

# apt's caches and package lists, which /cache/apt.tar keeps from one build to the next, as the cache mounts of a
# Dockerfile would. The image goes without them.
# NOTE: The tar rather than a mount of the host keeps their owners and apt's locks, which the mount may not take.
if [ -f /cache/apt.tar ]; then tar -xpf /cache/apt.tar -C /; fi
rm -f /etc/apt/apt.conf.d/docker-clean
apt-get update -q
# Claude Code searches with ripgrep, and the agent can run Python scripts with python3 and install their packages with
# pip in a venv.
apt-get install -y -q --no-install-recommends ripgrep python3 python3-pip python3-venv
tar -cpf /cache/apt.tar -C / var/cache/apt var/lib/apt/lists

# Node.js alone: its headers are only for building native modules, and the agent uses neither npm nor corepack.
tar -xJf /stage/node.tar.xz -C /usr/local --strip-components=1 --no-same-owner \
	--exclude='*/include' --exclude='*/lib/node_modules' --exclude='*/bin/npm' --exclude='*/bin/npx' \
	--exclude='*/bin/corepack'
node --version

# What unkernel's Debian comes with for a person at its terminal, which the agent does not use. curl stays, which the
# agent may fetch a widget's data with.
apt-get purge -y -q --auto-remove htop tmux vim-tiny less iproute2 wget unzip zstd xz-utils
rm -rf /usr/share/doc/* /usr/share/man/* /usr/share/info/*

rm -rf /opt/agent-server
cp -R /stage/agent-server /opt/agent-server
chown -R root:root /opt/agent-server

# The agent server and Claude Code run as Debian's user of unkernel, uid 1000, where the server finds Claude Code.
install -d -o user -g user /workspace /home/user/.local /home/user/.local/bin
install -m 755 -o user -g user /stage/claude /home/user/.local/bin/claude
/home/user/.local/bin/claude --version
install -m 755 -o user -g user /stage/codex/codex /stage/codex/codex-code-mode-host /home/user/.local/bin/
/home/user/.local/bin/codex --version

# NOTE: unkernel mounts the file systems that change at boot, so their contents stay out of the image, but their
# directories stay.
rm -f /stage/root.tar
tar -C / --numeric-owner --xattrs -cpf /stage/root.tar \
	--exclude='./proc/*' --exclude='./sys/*' --exclude='./dev/*' --exclude='./run/*' --exclude='./tmp/*' \
	--exclude='./data/*' --exclude='./stage' --exclude='./cache' --exclude='./mnt/*' \
	--exclude='./var/cache/apt/*' --exclude='./var/lib/apt/lists/*' .
touch /stage/done
