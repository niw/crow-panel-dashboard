#!/bin/bash
# Uploads the image that build.sh made to the R2 bucket of the agent's Linux, and makes it the one that new pages
# boot. With --local, to the bucket of the development server.
#
# The image goes in parts, since an object that the API uploads is at most 300 MB, under linux/<version>/, and its
# manifest last, so that a page never sees a version whose parts are not all there.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
web=$(cd "$here/../../web" && pwd)
image="$here/build/linux.erofs"
bucket=crow-panel-agent-linux
part_size=$((200 * 1024 * 1024))
flags=()
[ "${1:-}" = "--local" ] && flags+=(--local)

[ -f "$image" ] || { echo "Build the image first with build.sh." >&2; exit 1; }

version=$(shasum -a 256 "$image" | cut -c1-16)
size=$(wc -c < "$image" | tr -d ' ')
parts=$(( (size + part_size - 1) / part_size ))
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

put() {
	(cd "$web" && npx --no-update-notifier cf r2 objects put "$1" --bucket-name "$bucket" --file "$2" --content-type "$3" \
		"${flags[@]}" --quiet >/dev/null)
}

for ((part = 0; part < parts; part++)); do
	echo "Uploading part $((part + 1)) of $parts" >&2
	dd if="$image" of="$work/part" bs=$((1024 * 1024)) skip=$((part * part_size / 1024 / 1024)) \
		count=$((part_size / 1024 / 1024)) 2>/dev/null
	put "linux/$version/$part" "$work/part" application/octet-stream
done

printf '{"version":"%s","size":%s,"partSize":%s,"parts":%s}\n' "$version" "$size" "$part_size" "$parts" > "$work/manifest.json"
put "linux/$version/manifest.json" "$work/manifest.json" application/json
put linux/current.json "$work/manifest.json" application/json
echo "Uploaded version $version ($size bytes)" >&2
