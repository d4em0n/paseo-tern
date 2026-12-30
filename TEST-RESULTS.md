# Verification

## v0.1.8 visible job lifecycle and layout policy

- 51 automated tests passed; TypeScript type checking passed. Tests cover uniquely tagged job ownership, successful exit capture-before-close, wait timeouts, preservation of failed and explicitly retained jobs, uncertain launch recovery, recycled pane IDs, capture/close failure, cross-project isolation, parked inventory, four-block overflow, remote parking failure fallback, concurrent layout requests, and PiP browser placement.
- The actual Paseo 0.22.4 daemon loaded and reloaded the job-lifecycle plugin successfully. Tern 1.0.4 CLI help confirms the split/new-tab keep-open options and native park/PiP commands. A native Tern headless process exit produced numeric status 7. The isolated Tern daemon could not bind its Unix socket in this environment (EPERM); live CLI lifecycle and remote-viewer parking/PiP are therefore **not** independently verified. Tests exercise a deterministic fake CLI for those paths.

## v0.1.7 retain the native close controls

- Native Tern 1.0.4 headless layout with pane headers set to Never: the origin-scoped compact browser has a 24 px native pane header (title, picture-in-picture, zoom and close), 0 px address toolbar, and no overlap with the page. An unrelated browser retained its normal 40 px toolbar and no forced header. The palette toggle revealed the full toolbar and removed the forced header; toggling back restored the compact header. Clicking the restored native close button closed only the designated browser pane after the animation settled.
- 39 Node.js tests and TypeScript checking passed. Windows viewer rendering has not yet been independently verified.

## v0.1.6 Windows remote browser styling fallback

- On the reported Windows viewer, the profile chip is absent. The native renderer exposes browser addresses as input values, not selector-visible CSS attributes. The Linux VM reproduced that distinction: `:has(.kit-web-url)` matches but `[value*=srv_]` does not; text-matching pseudo-classes are unsupported. The pane header retains the browser authority as `.tn-cwd[title]` even in Pane Headers: Never.
- Tern 1.0.4 headless native layout, generated host rule and actual style plugin: compact bar height 0 px for the designated synthetic Tailscale authority; two unrelated bars retained their 40 px height. The toggle restored all three, switching to workspace B at the same authority kept the designated bar hidden, and reporting an unrelated origin made it visible again. No profile chip was needed by the tested selector. Windows rendering remains to be verified on the actual viewer.
- 39 Node.js tests and TypeScript checks passed, including idempotent origin registration, valid local Tailscale-only scope, and launcher-driven registration in the fake CLI entry point. Generated origin rules stay in the installed plugin copy, not in source control.

## v0.1.5 route-safe compact keepalive

- Native Tern 1.0.4: updating a TSP web node title, identical URL, or geometry every 5 seconds did not prevent idle; each socket closed around 29.8 seconds. Page-side hash assignment, location.replace, and history.replaceState also closed at about 29 seconds.
- TSP-driven URL fragments preserved the original WebSocket and document for 74 seconds without focus; query updates repeatedly reloaded. A stable file-backed outer iframe wrapper preserved the child route after an A-to-B SPA navigation, the test draft, and one WebSocket over 74 seconds. Outer fragment navigation adds joint session-history entries; in a separate history fixture, Back after the first pulse stayed at workspace B, and Forward after the next pulse also stayed at B.
- The exact new launcher surface child loaded real Paseo 0.22.4 with an origin-restricted iframe and 15-second fragment updates. Selected workspace B and released keyboard focus. The same native WebView and daemon connection remained live for at least 97 seconds total, including 64 seconds after releasing keyboard focus with B selected.
- 37 Node.js tests and TypeScript checks pass. Remote Windows and password-required iframe authentication have not been verified. Browser Back/Forward is not reliable with the wrapper; use workspace sidebar navigation or ordinary browser mode. For remote loopback-only hosts, retain direct TSP preview; --browser is unchanged.

## v0.1.4 mode simplification and TSP keep-alive experiment

- 35 Node.js tests and TypeScript checks pass, including migrating a v0.1.3 persistent pane into the new browser mode without reopening it. Both the old alias and the documented browser mode select the dedicated compact profile; the original TSP compact mode is unchanged.
- Actual Tern 1.0.4 native TSP experiment: a test web page acknowledged a WebSocket heartbeat every second and dispatched a synthetic DOM focus event every four seconds. The connection nevertheless closed about 29 seconds after opening while the page lacked keyboard focus.
- A second live run sent Tern developer-harness synthetic focus-on/focus-off reports every 12 seconds after focusing a neighboring terminal. The reports changed the selected pane from the neighboring terminal to the TSP pane, yet the connection still closed about 33 seconds after reopening. After the timeout, the harness reported that no matching live web view remained. No synthetic keep-alive was added to the production bridge.
- Loopback endpoint validation now avoids unnecessary network-interface enumeration, and unavailable enumeration fails closed for Tailscale addresses. Verified the actual loopback TSP launch in the restricted test process.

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

## v0.1.9 automatic TUI attachment

- Reviewed the Tern v1.0.7 release source: `inspect` reports the initial program; `process BLOCK --json` reports the foreground PID, argv, name and cwd.
- Linux tests exercise the real `/proc` process identity and local `server-id` checks with disposable processes; Tern JSON responses are fixtures. Cases: false positives, remote/custom target rejection, different project/daemon, new chats, stable multiple panes, process exit and PID changes, job archive/cleanup, disable and preservation of explicit WebUI bindings.
- Typecheck passed; all 57 Node tests passed (including six automatic TUI lifecycle scenarios and the real Paseo SDK hook). The isolated upgrade fixture verified backup, replacement, and preservation of generated WebUI styles.
- Native Tern 1.0.7 release binary downloaded and checksum matched. Starting a disposable Tern daemon is blocked by the cloud environment's `AF_UNIX` socket restriction (also confirmed with an isolated socket probe). Actual Windows viewer/Linux daemon acceptance remains to be performed. No user machine or live service was changed.
