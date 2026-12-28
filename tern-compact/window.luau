-- Escape hatch: reveal native browser navigation in this window on demand.
-- Clearing the override restores the profile and origin-scoped defaults.
local revealed = false
tern.command({
    id = "toggle-toolbar",
    title = "Toggle Paseo compact toolbar",
    run = function(_cx)
        revealed = not revealed
        tern.css("toolbar-toggle", if revealed then [[
/* Explicit escape hatch for profile and remote origin rules. */
.tn-pane.web .kit-web > .kit-web-bar,
.kit-web:has(.kit-web-chip[title="Website data: paseo-tern-compact"]) > .kit-web-bar {
  display: flex !important;
}
.tn-pane.web:not(.headed) > .tn-head {
  display: none !important;
}
]] else "")
    end,
})
