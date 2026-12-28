-- Escape hatch: restore navigation when logging in or navigating, without
-- changing other browser blocks. The setting is local to this window.
local revealed = false
tern.command({
    id = "toggle-toolbar",
    title = "Toggle Paseo compact toolbar",
    run = function(_cx)
        revealed = not revealed
        tern.css("toolbar-toggle", if revealed then [[
.kit-web:has(.kit-web-chip[title="Website data: paseo-tern-compact"]) > .kit-web-bar {
  display: flex !important;
}
]] else "")
    end,
})
