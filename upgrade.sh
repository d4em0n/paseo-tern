#!/bin/sh
set -eu
HERE=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
DEST="$HOME/.local/share/paseo-tern"
DIR="$DEST/plugin"
[ -f "$DIR/server/launcher.mjs" ] && [ -f "$DIR/server/bridge.mjs" ] && [ -f "$DIR/index.server.ts" ] || {
  printf '%s\n' 'No installed bridge found; run ./install.sh for a fresh installation.' >&2
  exit 1
}
node --check "$HERE/plugin/server/launcher.mjs"
node --check "$HERE/plugin/server/bridge.mjs"
mkdir -p "$DEST/backups"
BACKUP=$(mktemp -d "$DEST/backups/v0.1.2-upgrade.XXXXXX")
mkdir "$BACKUP/server"
FILES='server/launcher.mjs server/bridge.mjs index.server.ts package.json package-lock.json'
for file in $FILES; do cp -p "$DIR/$file" "$BACKUP/$file"; done
rollback() {
  for file in $FILES; do cp -p "$BACKUP/$file" "$DIR/$file"; done
  printf 'Upgrade failed; restored original files from %s\n' "$BACKUP" >&2
}
trap 'rollback' EXIT
trap 'exit 1' HUP INT TERM
for file in $FILES; do
  tmp=$(mktemp "$DIR/$(dirname "$file")/.upgrade.XXXXXX")
  cp "$HERE/plugin/$file" "$tmp"
  chmod 644 "$tmp"
  mv "$tmp" "$DIR/$file"
done
trap - EXIT HUP INT TERM
printf 'Bridge upgraded. Backup: %s\nReload the plugin when idle: paseo plugin reload paseo-tern-bridge\nThen run paseo-tern in your project. No daemon restart needed.\n' "$BACKUP"
