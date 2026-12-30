# Paseo Tern Bridge

Connect a Paseo project to its actual Tern tab and related panes. On Linux, run `paseo-tui` directly in a Tern shell in the exact project directory; the bridge discovers its real foreground process and verifies the local Paseo daemon identity. The existing WebUI launcher remains optional. No TUI fork or launcher is required for discovery.

The daemon-only plugin supplies scoped tools for workspace terminal output, visible long-running jobs, and browser panes. New agents/opened sessions receive tools when attached; the connection is rechecked at every invocation. Unrelated workspaces get only connection status. Local Tern and Paseo must run on the same host (the Tern viewer may be remote). It does not install another daemon or intercept agent sessions.
