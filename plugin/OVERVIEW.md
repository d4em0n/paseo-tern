# Paseo Tern Bridge

Connect the existing Paseo workspace to its actual Tern tab and related project panes. Provides scoped tools for inspecting terminal output, launching visible commands in new splits, and opening and interacting with Tern browser blocks.

This is a daemon-only plugin. It reads bindings explicitly created by the companion launcher; other workspaces receive only the connection-status tool. It never installs a second Paseo daemon or replaces agent sessions. Local Tern and Paseo must run on the same host.
