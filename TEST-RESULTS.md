# Verification

## v0.1.2

- 33 Node.js tests pass, covering project-folder attachment, independent workspace
  selection, automatic endpoint detection, connection state, scoped pane access,
  browser navigation and isolation between checkouts/daemons.
- TypeScript plugin type checking passes.
- The test suite uses a deterministic fake Tern CLI, mock endpoint/interface
  fixtures, and the actual Paseo plugin SDK registration with simulated trusted
  workspace membership. One test drives the launcher through a real Linux PTY.
- The in-place upgrader was tested against an isolated v0.1.1 installation;
  existing binding data was preserved.

## Previous integration verification

- Real Paseo 0.22.4 daemon: plugin installation, workspace list/create, and
  resolution from a project subdirectory.
- Real Tern 1.0.4 WebKit: bundled Paseo UI loaded, WebSocket handshake completed,
  and a native compact view rendered without a navigation bar.
- Earlier launcher and bridge revisions were verified with 14 and 25 automated
  tests respectively.

## Limitations

Live acceptance of every v0.1.2 tool route on a native Tern session has not
been independently verified. The compact WebView uses Tern's preview lifecycle,
so it may suspend when unfocused. Connection status reports the saved attachment
and pane/process state, not continuous WebSocket health. The persistent
`--browser` mode is an alternative.

## Run tests (Linux)

```sh
cd plugin
npm ci --ignore-scripts
npm run typecheck
cd ..
node --test tests/*.test.mjs
```

Node.js 22+ is required. The PTY integration test uses util-linux `script`.
