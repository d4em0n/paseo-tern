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
node --check "$HERE/plugin/server/jobs.mjs"
mkdir -p "$DEST/backups"
BACKUP=$(mktemp -d "$DEST/backups/v0.1.8-upgrade.XXXXXX")
mkdir "$BACKUP/server"
FILES='server/launcher.mjs server/bridge.mjs server/jobs.mjs index.server.ts package.json package-lock.json'
for file in $FILES; do if [ -f "$DIR/$file" ]; then cp -p "$DIR/$file" "$BACKUP/$file"; fi; done
rollback() {
  for file in $FILES; do if [ -f "$BACKUP/$file" ]; then cp -p "$BACKUP/$file" "$DIR/$file"; else rm -f "$DIR/$file"; fi; done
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

# Native Tern style plugin for the opt-in persistent compact mode.
if command -v tern >/dev/null && tern plugin install "$HERE/tern-compact" --force; then
  printf '%s\n' 'Persistent compact mode installed: paseo-tern --browser'
else
  printf '%s\n' 'Could not install the optional Tern style plugin. Retry: tern plugin install ./tern-compact --force' >&2
fi
