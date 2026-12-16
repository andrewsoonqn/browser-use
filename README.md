# Browser Use

Browser Use lets agents work in Chrome through a standalone MCP server, an Agent Plugins 1.0
package, or a native [Pi](https://pi.dev) extension. All three use the same browser runtime,
powered by [`chrome-devtools-mcp`](https://github.com/ChromeDevTools/chrome-devtools-mcp).

This [fork](https://github.com/andrewsoonqn/browser-use/tree/fork) builds on
[AndrewM-F's original project](https://github.com/AndrewM-F/pi-browser-use).

## Why this exists

- **Persistent managed browser by default** - Sign in once with `browser_setup`. Browser Use runs Chrome headlessly with that profile.
- **Fresh clean room on request** — `mode: fresh` for anonymous checks; nothing persists.
- **Concurrent agent sessions** - Sessions using the same managed profile share a Chrome process and saved logins. Each session tracks its own tabs.
- **Existing-Chrome escape hatch** — `mode: existing` brokers background tabs into the collapsed `browser-use` group via the bundled extension (`extension/`).
- **CLI-first policy bundled** — `skills/browser-policy` tells agents to prefer `gh` / `wrangler` / APIs and web fetching before driving the browser.
- **Safer proxying** — `browser_`-prefixed tools, noisy/privileged tools excluded, sensitive network headers redacted, background/focus-safe page defaults.

Not affiliated with `@amaster.ai/pi-browser-use` or `@narumitw/pi-chrome-devtools`.

## Install

Use Node.js 24.18 or later, Bun, and Chrome or Chromium. Build the fork from source.

```sh
git clone --branch fork https://github.com/andrewsoonqn/browser-use.git
cd browser-use
bun install --frozen-lockfile
npm run build
```

- **Standalone MCP** - Register `node` as the command and the absolute path to `dist/mcp-server.js` as its argument. The server uses stdio.
- **Agent Plugins 1.0** - Select the built checkout in your client's local plugin loader. See [installation and configuration](docs/agent-plugins.md).
- **Pi** - Run `pi install .` from the built checkout. Enable only one adapter per session.

## Configure

Standalone MCP uses `~/.local/share/browser-use` for data by default. Set `BROWSER_USE_DATA_DIR` to change the root or `BROWSER_USE_CONFIG` to select an absolute configuration path. Agent Plugins clients supply their own data directory. Run `browser_status` to see the active paths.

For MCP and Agent Plugins, put options directly in `config.json` in the data directory.

```json
{
  "mode": "persistent",
  "headed": false
}
```

| `mode`                 | Behavior                                                                     |
| ---------------------- | ---------------------------------------------------------------------------- |
| `persistent` (default) | Managed Chrome with saved logins in `profiles/general` under the data root   |
| `fresh`                | Isolated clean room, thrown away each session                                |
| `existing`             | Attach to your running Chrome — consent popup each session, avoid by default |

`headed: true` starts a hidden persistent window on macOS. Fresh mode stays headless. Existing mode always uses a window and requires Chrome's remote debugging consent.

### Pi settings

The native extension reads `browser-use` from `~/.pi/agent/settings.json`. A trusted project's `.pi/settings.json` can override individual settings. For example, to isolate a work profile, use the following project settings.

```json
{
  "browser-use": { "mode": "persistent", "userDataDir": "~/.local/share/browser-use/profiles/work" }
}
```

<details>
<summary>Advanced: full option reference (upstream parity)</summary>

`mode` overrides `sessionMode`/`headless` when present; `headed` overrides `headless`.

### Full option reference (advanced)

| Option                 | Type       | Default      | Description                                                                   |
| ---------------------- | ---------- | ------------ | ----------------------------------------------------------------------------- |
| `sessionMode`          | `string`   | `persistent` | `persistent`, `isolated`, or `existing`                                       |
| `headless`             | `boolean`  | `true`       | No window at all (the only true hide on macOS)                                |
| `channel`              | `string`   | -            | `canary`, `dev`, `beta`, `stable`                                             |
| `browserUrl`           | `string`   | -            | Attach to a running debuggable Chrome via HTTP URL                            |
| `wsEndpoint`           | `string`   | -            | Attach via DevTools WebSocket endpoint                                        |
| `executablePath`       | `string`   | -            | Custom Chrome executable                                                      |
| `viewport`             | `string`   | -            | Initial viewport, e.g. `1280x720`                                             |
| `userDataDir`          | `string`   | -            | Custom directory for the persistent profile                                   |
| `autoConnect`          | `boolean`  | `false`      | Auto-attach to a local running Chrome (implies `existing`)                    |
| `tabBridgePort`        | `number`   | `31973`      | Loopback port for the Existing-mode tab-broker bridge (`0` disables it)       |
| `chromeArgs`           | `string[]` | -            | First-class Chrome flags, forwarded as `--chrome-arg=`                        |
| `extraArgs`            | `string[]` | -            | Raw escape hatch, forwarded verbatim to `chrome-devtools-mcp`                 |
| `visionModel`          | `object`   | -            | `{ provider, model }` from Pi's registry enables `browser_analyze_screenshot` |
| `allowedUrlPattern`    | `string[]` | -            | Cage navigation to matching URL patterns                                      |
| `blockedUrlPattern`    | `string[]` | -            | Block matching URL patterns (mutually exclusive with allow)                   |
| `redactNetworkHeaders` | `boolean`  | `true`       | Strip sensitive headers from network results                                  |
| `acceptInsecureCerts`  | `boolean`  | `false`      | Ignore self-signed/expired certificates                                       |

</details>

First-class `chromeArgs` only apply when `chrome-devtools-mcp` launches Chrome itself — never with `autoConnect`/`browserUrl`. On macOS `--start-minimized` is ignored; only `headless: true` truly hides the window.

Hosts where `process.execPath` is not a directly executable Node runtime can set `BROWSER_USE_NODE` to the Node command used for the MCP subprocess.

Persistent mode self-launches managed Chrome and attaches MCP via `browserUrl`. Set `BROWSER_USE_LEGACY_PERSISTENT=1` to let MCP launch Chrome itself.

## Tools

Upstream `chrome-devtools-mcp` tools are proxied as `browser_*` (navigation, snapshot, click/fill/hover/drag/type, emulation, console, network, screenshots, dialogs, uploads, waits). Noisy, slow, or privileged ones (`lighthouse_audit`, performance traces, screencast, extension management) are excluded. On top, this package adds:

### `browser_save_artifact`

Writes a screenshot or the rendered HTML to disk (default `~/.local/share/browser-use/artifacts/`) and returns the path. Prefer it over inline captures for evidence, visual QA, and artifact sharing.

With `annotate: true`, screenshots get numbered badges over interactive elements plus a coordinate map for coordinate click tools — badges are removed after capture:

![Annotated screenshot demo](https://raw.githubusercontent.com/andrewsoonqn/browser-use/fork/docs/assets/annotate-demo.gif)

```text
browser_save_artifact({ "pageId": 1, "kind": "screenshot", "annotate": true })
# Saved screenshot to ~/.local/share/browser-use/artifacts/page-....png
# Annotated elements:
# 1: (342, 49) a "Home"
# 2: (394, 49) a "Docs"
# 6: (394, 298) button "Create workspace"
```

### `browser_switch_mode`

Switch backends without restarting: `fresh` (isolated clean room), `persistent` (managed Chrome on the saved profile with your logins), or `existing` (attach to your running Chrome). Fresh stays headless. For persistent mode, `headed: true` requests a hidden window on macOS. Tabs do not transfer; call `browser_list_pages` after switching. Use fresh for anonymous checks and persistent for saved logins. `rememberSite: true` pins the last-visited site's visibility (headless vs headed-background) for next time.

### `browser_setup`

First-run setup for the persistent profile: opens a hidden Chrome window (no automation attached) for a human to sign in, and completes when the window closes. If the profile is already initialized it says so and points at `browser_reauth` instead.

### `browser_status`

Plain-language status — profile readiness, execution mode, next step — without touching any page. Bootstrap initializes the profile; it never proves a site session.

### `browser_reauth`

Reauthenticate the persistent profile: shuts headless Chrome down cleanly, opens a background verification tab. Switch to it manually, then resume headless mode after signing in. `variant: plain` opens a dependency-free window for providers that reject instrumented browsers.

### `browser_open_background_tab`

Existing mode only: opens a URL as an inactive tab in the collapsed `browser-use` group via the Browser Use extension (see `extension/`). Fails clearly when the extension bridge is unavailable — never a foreground tab.

### `browser_doctor`

Self-diagnostics: effective mode, backend ownership (managed vs MCP-launched vs attached), profile health, tab-bridge URL, and upstream tool availability. Run it first when browser tools misbehave — it touches no pages.

### `browser_analyze_screenshot`

Only the native Pi extension offers this tool. Set `visionModel` in Pi settings to analyze canvas or WebGL scenes with a model from the host registry. MCP clients can analyze images from `browser_take_screenshot` with their own models.

```json
{
  "browser-use": {
    "visionModel": { "provider": "openai", "model": "gpt-4o" }
  }
}
```

## Page-scoped tools

Call `browser_list_pages` first, then pass its numeric `pageId` to page-scoped tools. Click-family calls blocked by an overlay are retried once automatically after dismissing it with Escape; stale element references get a refresh hint. Login walls and challenges return a hint without opening windows or selecting tabs. See `skills/browser-policy/SKILL.md` for the full agent policy.

## Browser profile

The default data root contains `profiles/general/`, a dedicated Chrome user data directory. Inside it, Chrome uses the profile folder `general` and display name `General`. Browser Use migrates the legacy profile folder with Chrome stopped, preserving saved sessions and custom display names. Close managed Chrome before upgrading.

On startup the default persistent profile is checked for accessibility. A root-owned or unreadable default (typically from running under `sudo`) is moved aside to `~/.local/share/browser-use/profiles/general.inaccessible-<timestamp>` so Chrome starts fresh instead of showing a preferences dialog. An explicit custom `userDataDir` in the same state fails fast with an ownership remediation hint. Never run the agent (or anything launching this browser) via `sudo`.

## Performance

`npm run bench` times the tool stack headless over 5 iterations (fixture setup excluded, matching vercel-labs/agent-browser's scenario set). Baseline on Apple Silicon: navigate ~1ms, snapshot ~3ms, screenshot ~37ms, evaluate ~206ms, full agent-loop cycle ~422ms. Re-run on your hardware before quoting numbers.

`npm run perf:audit` reports cold-import memory/time plus published package and dependency footprint; Code Foundry's dedicated performance job enforces the stable regression budgets with `npm run perf:check`. See [Performance audit and budgets](docs/performance.md) for the M0 measurements, thresholds, and reproducible local/CI commands.

## Bundled skills

- `browser-policy` — CLI-first decision order, session modes, bot-wall and safety rules.
- `gmail-auth` — Gmail inbox verification, challenge handling, headless/headed pinning.
- `auth-bootstrap` — first-run login flow for the persistent profile.
- `playwright-handoff` — when to stop clicking and run a repo Playwright spec instead (npm-first, bun alternatives, no repo changes required).
- `triage-console` — snapshot → console errors → failed network → screenshot.
- `visual-qa` — viewport matrix and canvas/WebGL discipline, including the annotate flow.
- `derive-client` — turn repeated flows into standalone fetch clients; stop driving solved problems.
- `dogfood` — charter-based exploratory bug hunts with severity discipline.

## Troubleshooting

| Symptom                           | Likely cause                                                                            | Fix                                                                               |
| --------------------------------- | --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Cannot find the verification page | Managed windows start hidden                                                            | Switch to Chrome and select the verification tab manually.                        |
| `--chrome-arg` has no effect      | Attached session (`autoConnect`/`browserUrl`) - flags only apply to MCP-launched Chrome | Move to `isolated`/`persistent` mode                                              |
| Login wall / Turnstile loop       | Bot check needs a human                                                                 | Solve once in the persistent profile, then continue; never retry-loop a challenge |
| `profile is already in use`       | A peer is starting, or setup or plain reauthentication holds the profile lock           | Finish verification and close the setup window, or wait for startup to complete   |
| Stale uid errors                  | Page re-rendered after your snapshot                                                    | Take a fresh snapshot; ids invalidate on every action                             |
| Vision tool missing               | MCP host or missing Pi `visionModel`                                                    | Use the host vision capability or configure the native Pi extension               |
| "Allow remote debugging?" popup   | Chrome 144+ consent gate for MCP auto-attach in Existing mode                           | Click Allow (once per session); persistent mode never triggers it                 |
| Cannot close an existing tab      | The current session did not open the tab                                                | Use `force: true` only with explicit permission for that tab                      |

## License

MIT
