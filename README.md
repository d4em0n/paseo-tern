# Paseo–Tern Bridge v0.1.9

A local integration for Tern 1.0.4 and Paseo 0.22.4. No fork or system
modifications required. Keeps your actual Paseo daemon and phone sessions.

## Terminal-first integration (Linux)

If you already installed the bridge, upgrade from the Git checkout and reload
when agents are idle:

```sh
./upgrade.sh
paseo plugin reload paseo-tern-bridge
```

Then **just run `paseo-tui` in a Tern terminal in the exact Paseo project folder**.
The daemon-side plugin uses `tern inspect --json` and `tern process <pane> --json`
to find the real foreground process, verifies its Linux process identity and its
local Paseo instance's `server-id`, and attaches the entire project. No WebUI,
wrapper command, TUI patch, extra shell tool, or focus/keepalive trick is required.
A remote Tern Windows viewer attached to the Linux daemon uses the same design.

- All chats/workspaces in that exact checkout inherit the connection. Switching
  chats does not rebind. Selecting another project in the TUI does not change the
  attachment; start a TUI from that project's directory instead.
- Multiple TUIs in the same folder keep one stable anchor; if it exits, a second
  verified TUI can take over. Closing a pane or returning to the shell disconnects
  on the next tool call. No panes are opened, focused, or closed by discovery.
- Tern agent tools are installed when the agent session opens. If a session was
  already open before the plugin was reloaded or before the TUI ran, reopen the
  session after starting the TUI. Ask it for `tern_connection_status` and
  `tern_context`. Connection confirms the foreground TUI; it is not proof that
  the TUI transport is healthy.
- Automatically detected attachments are stored separately from explicitly
  created WebUI attachments; successful visible job cleanup remains unchanged.
  The WebUI launcher remains supported. Disable automatic discovery with
  `PASEO_TERN_AUTO_TUI=0` in the Paseo daemon environment.
- Automatic detection currently supports Linux, Tern 1.0.7 process API, and a
  local Paseo instance. Explicit `--host`, `--home`, custom `--bridge`, or a
  `PASEO_HOST` environment override are not auto-bound. A local `PASEO_HOME` is
  supported only when its `server-id` matches. On unsupported/unreadable process
  metadata the bridge fails closed. No GUI-side plugin is needed for connection;
  the optional separate Tern file-preview plugin remains independent.

## Upgrade from v0.1.0–v0.1.3

Close the old Paseo pane and wait for active agent turns to finish. Extract this archive, run `./upgrade.sh` from the extracted directory, then `paseo plugin reload paseo-tern-bridge`. The upgrade backs up the launcher and plugin source and preserves dependencies, agent sessions and existing bindings. No daemon restart is needed. Open `paseo-tern` once per project folder.

## Install on Linux or Mac

Prerequisites: Tern CLI, Paseo CLI 0.22.4 or newer, Node.js 22+ and npm on PATH.
This is a trusted local Paseo plugin. Review the plugin source before enabling
it: like other Paseo plugins it runs with your account's permissions. It is
not an OS sandbox, and agents with independent shell tools already have the
permissions of their harness.

Unzip this package, then from the extracted directory:

```sh
./install.sh
```

This copies the plugin to `~/.local/share/paseo-tern/plugin`, installs its
pinned dependencies, typechecks it and places `paseo-tern` in `~/.local/bin`.
It does not alter your shell configuration or auto-enable plugins.

In Paseo Settings > Plugins, enable trusted plugins if you choose to use them.
Then install the reviewed source and verify it reaches running:

```sh
paseo plugin install "$HOME/.local/share/paseo-tern/plugin" --id paseo-tern-bridge
paseo plugin ls
```

Enable the daemon's local UI, if not already enabled. Wait until no work is
running before restarting Paseo:

```sh
paseo daemon config get features.webUi.enabled
paseo daemon config set features.webUi.enabled true
paseo daemon restart
```

No changes to relay, daemon binding, password, existing agent configuration or
credentials are needed. Keep Paseo on your existing trusted local address.
The launcher reads the selected Paseo home’s `config.json` and its `daemon.listen` setting. It prefers the configured Tailscale address assigned to this machine, then tries configured loopback. With no setting, it defaults to localhost:6767. Public or other machines’ addresses are rejected.

## Use

In a Tern shell with your project directory as cwd:

```sh
~/.local/bin/paseo-tern
```

The launcher attaches the canonical project checkout folder to the local Paseo daemon and Tern pane. All active interactive workspaces with that exact checkout directory can use the same attachment, even when a new workspace is created later. Paseo supplies trusted workspace membership to the plugin; matching display names or directory prefixes do not grant access. Separate worktree folders, nested project folders and other daemons require their own attachment.

Default: focus an existing connected project pane; otherwise reuse the last workspace launched through the bridge (or the sole matching workspace), or create a new local workspace in the project if no prior choice exists. The project ID is passed to creation when its registered folder matches. Use `--new` to explicitly create a workspace or `--choose` to show the numbered picker. `--workspace ID` overrides both. Closing the attached pane or Ctrl+C disconnects all workspaces in that project folder; re-run to reconnect. Other project attachments remain separate.

**Two UI modes:**

- `paseo-tern --compact` (default): real Paseo UI inside an address-bar-free
  TSP WebView. Closing the surface leaves the daemon and agents alone.
  A private temporary HTML file embeds the real Paseo page and updates only
  the outer document's fragment every 15 seconds. This keeps the native
  preview alive without navigating the inner workspace, stealing keyboard
  focus, or proxying requests. It is enabled for a locally assigned Tailscale
  origin or a confirmed same-machine viewer. A remote loopback-only viewer
  uses the original direct preview because nested loopback can reach the wrong
  machine. Close the old compact pane and relaunch after upgrading.
  The initial deep link can redirect to the New workspace screen in a fresh
  private WebView; select your existing workspace in the sidebar.
  The keepalive is experimental: iframe storage, clipboard, external links,
  and browser history behavior can vary across viewers, and the hash pulses
  add outer history entries. Windows remote rendering was not tested.
  If the embedded app cannot load, close the pane and run
  `PASEO_TERN_COMPACT_DIRECT=1 paseo-tern --compact` for the original preview,
  or use `--browser` for persistent ordinary browsing.
- `paseo-tern --browser`: a persistent ordinary browser block in the dedicated
  `paseo-tern-compact` website-data profile, with the toolbar hidden by the
  bundled Tern style plugin. A slim native pane header retains the title,
  picture-in-picture, zoom and close controls even when Tern's pane headers
  are set to Never. This avoids the TSP preview's 30-second idle
  shutdown and preserves that profile's site data. Other browser profiles
  keep their toolbars. Use Tern's command palette **Toggle Paseo compact
  toolbar** to reveal navigation, login controls, or the current address.
  If the optional Tern plugin installation was unavailable, install it with
  `tern plugin install ./tern-compact --force` from the repository and retry.
  The profile is selected automatically; no Tern settings edits are needed.
  Windows has no website-data profile chip. On a verified Tailscale Paseo
  endpoint, the launcher adds a private generated CSS rule to the installed
  style plugin, matching the browser's exact host and port in its native pane
  header. Remote manifest CSS travels to the Windows viewer. The rule also
  applies to other browser blocks pointed at that same Paseo origin, not
  unrelated websites. Loopback-only uses the original profile selector to
  avoid matching unrelated remote hosts with the same loopback address.
  If desired, install the style plugin on the viewer for its local palette
  toggle: `tern plugin install github.com/d4em0n/paseo-tern/tern-compact --force`.
- `paseo-tern --bind-only`: bind from a Tern shell without opening a UI.
- `paseo-tern --print-url`: resolves or creates the workspace, but opens no
  pane and writes no binding.
- `--home PATH` selects a custom Paseo home. Normally no endpoint flags are needed. `--base URL` or `PASEO_TERN_BASE` explicitly overrides auto-detection. Only loopback and locally assigned Tailscale literals are accepted.
- If the embedded UI needs authentication, use the existing Paseo password normally; the bridge does not bypass auth. In compact mode the ephemeral browser can still require onboarding after suspension or if a viewer cannot use the iframe. The persistent `--browser` mode is the fallback. The launcher now prints the selected endpoint.

Optional zsh function, to use the desired `paseo tern` syntax:

```sh
paseo() {
  if [[ "${1:-}" == tern ]]; then
    shift
    "$HOME/.local/bin/paseo-tern" "$@"
  else
    command paseo "$@"
  fi
}
```

Start a Paseo agent after binding. Existing agents reopen with plugin tools on
the next prompt following a plugin reload, without interrupting an active
turn. If an existing agent does not see the tools, when idle run:

```sh
paseo plugin reload paseo-tern-bridge
```

Then try: **"Use tern_context to show me the neighboring panes. Start
`python3 -m http.server 8123` as a visible Tern job and open its local URL in
a picture-in-picture browser. Don't use an existing terminal."**

## Agent tools

- `tern_connection_status`: checks whether the shared project pane still exists and its TSP program is running. The saved attachment survives Ctrl+C/close but reports disconnected. This reports UI attachment, not a live WebSocket. Other interactive tools fail closed while disconnected except for an explicit `--bind-only` binding. Owned job results remain readable by job ID while the project binding remains.
- `tern_context`: current tab plus matching project/worktree directories across
  other windows; includes stable IDs, pane type, browser URL, program, and recent tracked jobs.
- `tern_agents`: workspace-scoped native Tern agent status/model; no transcripts.
- `tern_read_pane`: capped terminal capture for a scoped project pane, or
  by explicit `jobId` for live/archived command output.
- `tern_run`: starts a visible job, preferring picture-in-picture (PiP) and
  parking overflow when the bound tab already has four blocks. Returns job ID,
  pane ID, placement and status, with a short initial wait. Successful jobs are automatically
  captured and closed. Set `keepOpen: true` only if the pane should remain.
- `tern_wait`: wait for a recorded job ID, optionally with a timeout
  (0–120 seconds). Returns job status, exit code and collected output.
  A timeout never stops the program.
- `tern_browser_open`: opens a native picture-in-picture browser by default
  in a separate named browser profile. An explicit split is allowed only
  below the four-block limit.
- `tern_browser_snapshot`: DOM outline of a scoped browser block.
- `tern_browser_act`: click/fill/press/select/scroll via a fresh snapshot ref.

Use the agent's **existing shell tool** for routine commands. Tern is for
visible builds, servers, debuggers, and other long-running work. Each new
visible command receives a random launch tag. The plugin polls pending jobs
every four seconds, only closes a pane if its exact tag, command hash,
canonical directory, pane ID, daemon and successful exit still match, and
writes a private bounded output archive before closing. Running, failed,
hibernated, manually reused or uncertain panes are never automatically
closed. Explicitly retained jobs stay open. If capture or close cannot be
verified, the pane stays available and the status explains the uncertainty.
The archive holds at most the last 200 lines / 24,000 characters per job,
expires after seven days (pruned hourly), and is capped at 256 records.
Legacy panes created before this release are not auto-closed.

### Keep the workspace uncluttered

Agent-launched jobs prefer PiP. Once a tab has four listed blocks (counting
floating blocks conservatively), the bridge creates overflow jobs in a separate
tab in the same session and attempts to park them in Tern's deck. This avoids
making a fifth split. `placement: "park"` requests parking immediately;
`placement: "split"` requests a split only when there is space. Layout requests
from agents are serialized; manual user layout changes are not controlled.
A remote viewer may not support host-side parking or PiP. If placement fails
or cannot be confirmed, the job remains in its original separate tab or split,
and the result includes a placement note. Parked jobs remain discoverable and
are collected by exactly the same ownership-checked cleanup. Native browser
opens prefer PiP even when the tab is full; ordinary shell commands should
never spawn a Tern block.

The agent's workspace ID and working directory come from Paseo's trusted hook and tool context, not a model argument. Membership is resolved from the daemon's SDK, and both the daemon ID and canonical checkout folder must match. Other project folders receive only the connection-status tool, which returns unbound. Related directories are canonical paths; a sibling
such as `project-old` is not mistaken for `project`. The originating pane's
ID is used when it moves between windows. If it disappears, creating new splits
fails closed until re-bound. Same-tab unrelated terminal metadata is listed,
but capture is refused. Existing browser neighbors may be inspected/acted on
explicitly; don't put sensitive unrelated browser pages in that tab. Browser
URLs returned in inventory omit credentials, query and fragment. Tools never
expose arbitrary browser JS or arbitrary terminal input into existing panes.

The TSP wrapper itself is not an ordinary browser block in the Tern CLI;
browser tools address regular browser panes only. Keep Paseo as the agent
orchestrator and the wrapper as a view. Use `--browser` for the same compact appearance with a regular browser.

## What was verified

Previous cloud native testing successfully loaded actual Paseo 0.22.4 inside
Tern 1.0.4's GTK WebKit and captured the compact TSP pane, confirmed WebSocket
and navigation. This package's TSP frame sequence uses the same tested
surface and scoped stylesheet. Workspace resolver and bridge tools are tested
separately; native CLI daemon operations in the cloud require Unix sockets
that this cloud sandbox blocks. The fake Tern CLI test exercises exact flags,
multi-window filtering, symlink/working-directory constraints and plugin
tool registration. A live Mac test is still needed for end-to-end tool routing.
See TEST-RESULTS.md for the actual test evidence.

## Remove / upgrade

```sh
paseo plugin remove paseo-tern-bridge
rm -f "$HOME/.local/bin/paseo-tern"
```

The source remains in `~/.local/share/paseo-tern/plugin`. Remove that folder
if desired; the separate `bindings` directory can be retained for upgrades.
Do not remove agent sessions or the Paseo model cache. No background service
was installed.
