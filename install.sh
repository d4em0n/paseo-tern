#!/bin/sh
set -eu
HERE=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
DEST="${HOME}/.local/share/paseo-tern"
BIN="${HOME}/.local/bin"
command -v node >/dev/null || { echo "Node.js 22+ required"; exit 1; }
command -v npm >/dev/null || { echo "npm required"; exit 1; }
command -v paseo >/dev/null || { echo "Install Paseo CLI first"; exit 1; }
command -v tern >/dev/null || { echo "Install Tern first"; exit 1; }
mkdir -p "$DEST" "$BIN"
if [ -e "$DEST/plugin" ]; then
  echo "Existing bridge found at $DEST/plugin. For a manual upgrade, back it up and remove only that plugin directory first; your bindings are in $DEST/bindings."
  exit 1
fi
if [ -e "$BIN/paseo-tern" ]; then echo "Existing $BIN/paseo-tern; not overwriting."; exit 1; fi
STAGE=$(mktemp -d "$DEST/.plugin-stage.XXXXXX")
trap 'rm -rf -- "$STAGE"' EXIT HUP INT TERM
cp "$HERE/plugin/"paseo-plugin.json "$HERE/plugin/"package.json "$HERE/plugin/"package-lock.json "$HERE/plugin/"tsconfig.json "$HERE/plugin/"OVERVIEW.md "$HERE/plugin/"index.server.ts "$STAGE/"
cp -R "$HERE/plugin/server" "$STAGE/"
(
 cd "$STAGE"
 npm ci --ignore-scripts
 npm run typecheck
)
mv "$STAGE" "$DEST/plugin"
trap - EXIT HUP INT TERM
cat >"$BIN/paseo-tern" <<'EOF'
#!/bin/sh
exec node "$HOME/.local/share/paseo-tern/plugin/server/launcher.mjs" "$@"
EOF
chmod 755 "$BIN/paseo-tern"
printf '\nInstalled launcher. To enable agent tools, review source and run (after enabling plugins in Paseo Settings):\n  paseo plugin install "%s/plugin" --id paseo-tern-bridge\n  paseo plugin ls\n\nThen add %s to PATH if needed and run paseo-tern from a Tern shell.\n' "$DEST" "$BIN"

# Native Tern style plugin for the opt-in persistent compact mode.
if command -v tern >/dev/null && tern plugin install "$HERE/tern-compact" --force; then
  printf '%s\n' 'Persistent compact mode installed: paseo-tern --persistent'
else
  printf '%s\n' 'Could not install the optional Tern style plugin. Retry: tern plugin install ./tern-compact --force' >&2
fi
