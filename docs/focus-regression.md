# Focus regression test (spec section 27)

Manual/integration test for headed-background (Persistent fallback) and
Existing mode on macOS, where passive MCP operations have activated Chrome
even when `bringToFront` was not requested.

## Setup

1. Open VS Code (or TextEdit). Put the cursor in an input field.
2. Start the headed-background managed browser:
   - Persistent fallback: `browser_switch_mode({"mode": "persistent", "headed": true})`
   - Existing: `browser_switch_mode({"mode": "existing"})`
3. Keep typing in the editor while the steps below run.

## Passive operations (must never steal focus)

Execute in order, continuing to type between each:

- `browser_list_pages`
- `browser_take_snapshot`
- `browser_save_artifact` (screenshot)
- `browser_navigate_page` to a neutral page
- `browser_select_page` (no foreground flag — automation only)
- `browser_new_page` / `browser_open_background_tab` (background)

## Pass condition

Every keystroke stays in the editor. **Failure:** Chrome becomes the active
application at any point during passive/background operations.

## Existing-mode extras

- All five agent tabs open inactive in one collapsed `browser-use` group.
- The user's original active tab stays selected.
- Expanding the group manually, then opening another agent tab, collapses it again.

## Automated coverage

- `test/browser-infra.test.mjs` checks background creation and selection, even with explicit foreground flags.
- `test/runtime.test.mjs` checks blocked pages, verification redirects, and background overrides.
- `test/extension.test.mjs` checks inactive tab creation and group behavior.

Repeat the passive checks with a verification URL. The user must be able to switch to the verification tab manually without losing their place in the editor before that switch.
