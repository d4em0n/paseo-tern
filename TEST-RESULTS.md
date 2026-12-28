# Verification

## v0.1.3 persistent compact mode

- 34 Node.js tests and TypeScript checks pass. The launcher uses the regular browser operation with a dedicated website-data profile, and the two other UI modes remain available.
- Native Tern 1.0.4 (Linux/WebKit): the dedicated profile selector collapsed the 40 px navigation bar to zero and grew the native page by 40 px. Two other open profiles retained their normal toolbars. The palette command revealed and hid the toolbar again.
- A synthetic WebSocket heartbeat continued on the same connection for the full 45-second test while the neighboring terminal held focus (ack 35 through ack 80). It did not use the TSP preview.
- Real Paseo 0.22.4 bundled UI loaded inside the native browser using the reserved profile without a visible browser toolbar. The existing first-load workspace hydration redirect to the New workspace page can still occur. No actual model inference was performed.
- Profile registration is not required: opening the normal browser with a previously unused explicit profile name produced the matching Website data chip. No Tern settings file is edited by the bridge.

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
