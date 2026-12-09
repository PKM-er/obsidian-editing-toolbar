# Changelog (English)

> The Chinese changelog lives in [CHANGELOG.md](CHANGELOG.md). This file mirrors it in English; the plugin shows whichever matches your Obsidian language.

## 4.1.16 (2026-12-09)
### Fixed the color palette closing before the pointer reaches a swatch in the top and Following toolbars (issues #397, #399)
- There was a gap between the palette and its trigger button; crossing it dropped the
  button's `:hover` and closed the palette. The palette is now anchored to the lower
  edge of its button, aligned inward at either end of the toolbar, and keeps a 300 ms
  close grace period.
- The collapsed-dropdown `display: none` delay was also aligned from 150 ms to 300 ms:
  previously the palette collapsed to zero size first, making the 300 ms grace period
  useless and slow diagonal movements still fail.
- Verified on Obsidian 1.15.1: a 12-step slow diagonal move to a swatch keeps the
  palette open the whole way and the swatch can be clicked.
- Thanks to @Zombiehamser (PR #400).
### Fixed Following Toolbar positioning for selections inside Markdown table cells (issue #401)
- Table cells have their own CodeMirror editor; the main editor reports the bounds of
  the whole table widget, so the toolbar could appear far from the selection or outside
  the window.
- Cell selections now use the cell view's real coordinates, place the toolbar above the
  selection when there is room (below otherwise), and constrain it to the editor pane
  or the window.
- Thanks to @Zombiehamser (PR #402).
### Fixed submenu items having no hover highlight
- The `.menu-item` rule setting `background-color: transparent` was more specific than
  the generic `button:hover` rule, so items such as H1/H5 never showed a hover
  background.
- The transparent background now applies only while not hovered; hovering restores the
  theme's hover highlight.

## 4.1.15 (2026-12-03)
### Fixed content jumping when the window loses focus (issue #391)
- The top toolbar is an in-flow element, so hiding it with `display: none` on blur
  removed the height it occupies and shifted the note content; it snapped back on
  focus. The toolbar itself is no longer hidden on blur — only the absolutely
  positioned dropdown contents are hidden inline (no effect on the toolbar's space)
  and restored on focus, handing control back to `:hover`.
### Fixed the top toolbar disappearing in popout windows (issue #393)
- The old blur handler hid toolbars in every document, including popouts, while the
  matching focus listener only existed on the main window, so a popout toolbar could
  never be restored. Blur no longer hides toolbars and only touches the main
  document; popouts are unaffected.
### Adopted #379: collapsed dropdown items leave layout, fixing the scattered buttons caused by startup-snapshot parsing (issue #377)
- Collapsed dropdowns kept a layout box, so the serialized snapshot contained
  `<button class="menu-item">` nested inside an outer `<button>` (invalid HTML); when
  the snapshot iframe re-parsed it, the structure broke and buttons scattered into
  workspace containers. That was the remaining path (start with the plugin disabled
  → enable mid-session → restart).
- Items of a collapsed dropdown now get `display: none` (after the usual 0.15 s close
  delay), so the serializer skips them and the snapshot parses correctly. Thanks to
  @hamzamrtn for the root-cause analysis and the fix.
- The beforeunload hide is kept as a fallback for the quit path, plus a 5 s restore
  in case the quit gets cancelled.

## 4.1.14 (2026-11-20)
### Fixed the startup-screen scatter reappearing on the first restart after disabling and re-enabling the plugin (issue #376 follow-up)
- Disabling and re-enabling the plugin mid-session re-registered the beforeunload
  hide-listener *after* Obsidian's snapshot-save listener: on quit the snapshot was
  serialized first (toolbar still visible) and the hide ran afterwards, so the first
  restart showed the scattered buttons again; later sessions registered at startup and
  kept the correct order, which is why the issue vanished afterwards.
- Fix: the beforeunload hook is registered once per window and survives disable/enable
  cycles (it is not removed on unload), so it always runs before the snapshot
  serialization; with the plugin disabled it is a harmless no-op.
### Production build no longer inlines a sourcemap
- The base64 map was about half of the artifact (1.67 MB → 834 KB), cutting the parse
  cost the renderer pays on every plugin load (startup / re-enable).

## 4.1.13 (2026-11-20)
### Fixed toolbar buttons scattering across the startup screen on Obsidian 1.15.1 (issue #376)
- 1.15.1 removed the loading screen: Obsidian now serializes the current DOM into a
  "startup snapshot" on quit / window blur and shows it as a frozen iframe on the next
  launch. The snapshot serializer only keeps elements that have a layout box, and the
  iframe's parsing of the serialized DOM breaks the toolbar's nesting: buttons get
  re-parented into workspace containers and escape the bar's visibility inheritance,
  so buttons appear scattered across the frozen screen and settle once startup finishes.
- Fix: on `beforeunload` (the plugin's listener registers earlier than Obsidian's
  snapshot saver) and on window `blur`, the toolbar is set to `display: none` — the
  serializer skips subtrees without a layout box, so the toolbar no longer enters the
  snapshot. Layout box and visibility are restored on `focus`.
- Toolbar creation is deferred until the workspace is actually revealed
  (`app-container` loses `mod-starting`), so no view DOM is touched inside the
  startup reveal window.
- The overflow split (auto-shrinking second row) is now computed from real rendered
  button widths and re-checked before first paint: the split is correct from frame one,
  and stray buttons no longer linger at the tail of the main bar.
- The plugin no longer dispatches `editingToolbar-NewCommand` unconditionally at
  startup, and the settings page is only rebuilt while it is actually open.
- Verified on Obsidian 1.15.1 with CDP cold starts: zero toolbar elements inside the
  snapshot iframe, correct overflow split from the first frame after reveal; blur/focus
  and minimize/restore behave normally.

## 4.1.11 (2026-10-24)
### Fixed the Toolbar Theme dropdown snapping back to "Custom Theme" (issues #371, #372)
- Preset themes are stored as `aestheticStyle: 'custom'` plus concrete colours, so the dropdown read back the disabled "Custom Theme" entry. The selected preset is now reverse-mapped from the stored colours and shown again.
- Picking Default / Tiny / Glass now clears the stored custom colour overrides and resets the `--editing-toolbar-background-color` / `--editing-toolbar-icon-color` CSS variables, so the preview and the color pickers stop sticking to the previous custom colours.
### Fixed Pickr error spam and the settings re-render loop (issues #371, #372)
- The color picker's `save` handler re-rendered the whole settings page unconditionally. When a window produces no frames (e.g. an occluded popout settings window), Pickr replays its initialization and emits a `save` with the unchanged colour, which recreated the pickers and emitted `save` again — an endless loop that rebuilt the page several times per second and made the dropdown unusable. Unchanged colours are now ignored.
- Pending animation frames are now cancelled on both the main window and the settings window; the bundled Pickr always queues its setup frame on the main window, so cancelling only the settings window left a stray callback behind.
- After a picker is destroyed (all instance fields nulled), stray callbacks kept dereferencing the dead DOM root and threw `Cannot read properties of null (reading 'interaction')` every frame. Instance methods are now guarded and become no-ops once destroyed, and destroy is idempotent.
### Clear Formatting now removes the colour emoji of Obsidian 1.14 coloured highlights (issue #367)
- Obsidian 1.14 encodes highlight colours as a leading emoji inside `==…==` (e.g. `==🟠text==`). Clear Formatting left the emoji behind (`🟠text`); it now strips it too (`text`).
- "Copy as plain text" handles the emoji the same way.

## 4.1.10 (2026-10-09)
### Fixed two identical greens in the background palette's "translucent" row (issue #358)
- rgba(3, 135, 102, 0.2) appeared twice (present since the first release); slot 6 is now rgba(0, 176, 80, 0.2), aligned with the green/cyan sequence of the font palette.
### Fixed toolbar palette "jump to setting" no longer working (including the AI panel's settings button)
- The old implementation clicked the plugin's own `.editing-toolbar-tabs` strip, which no longer exists after the 1.13 settings rework, so it neither switched pages nor highlighted anything.
- Now uses the 1.13 navigation API (getElementForDefinition + clicking the page item); the legacy tab strip remains as a fallback. After jumping, the target row is scrolled into view and highlighted with `toolbar-cta`.
- The same problem affected the "Settings" button in the top-right of the AI prompt panel (it also clicked the old AI tab); fixed as well.
- Verified on 1.13.4: background palette → General page "🎨 Set Custom Background"; font palette → "🖌️ Set Custom Font Color"; AI panel → AI page.
### Fixed color popups not closing + custom colours not syncing (including pickr initialization)
- Color picker popups wouldn't close on Save / Cancel: the pickr fork used by the plugin never closes on Save (`!this.applyColor()` is always false, `hide()` unreachable) and Cancel only dispatched an event; the "click outside to close" listener was bound to the main window's document, which also failed when 1.13 settings render in their own window. Save / Cancel now close the popup explicitly and the outside-click handler is also bound to the settings window.
- Custom background / font colours didn't sync to the toolbar palette: the palette bakes `custom_bg1..5` / `custom_fc1..5` into its cell HTML when built, and nothing rebuilt the toolbar after saving, so old colours persisted. The toolbar is now rebuilt right after saving (without re-rendering the settings page; measured ~8ms).
- Under the 1.13 declarative rendering path the `.custom_bg` / `.custom_font` classes were never applied: the five swatches stacked vertically and their layout CSS (including the toolbar palette jump highlight) broke; the classes are now applied explicitly in render.
- pickr initialization depends on requestAnimationFrame; when the window is occluded / produces no frames the frame never arrives and pickr stays "initializing", swallowing all save/change events — colours looked changed on the swatch but nothing saved. Initialization is now completed synchronously when the instance is created (cancel the pending frame → apply the default colour → reposition → clear the initializing flag → dispatch init).
### Fixed drag-to-reorder not working in the 1.13 settings page
- Root cause: `saveSettings()` called `syncAIToolbarCommandVisibility()`, which removed the AI command from the list and unshifted it back to position 0 every time, so dragging the AI button — or dragging anything in front of it — was silently reverted.
- The existing object and its position are now preserved; it is only re-added when missing. This also fixed the AI button's custom name / icon being overwritten.
- Verified in the Obsidian 1.13.4 settings window: dragging the AI row to position 3 persists in both the UI and data.json, surviving a plugin reload.
