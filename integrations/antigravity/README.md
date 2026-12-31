# The Office in Antigravity

With Node.js 24+ available to Antigravity, build and install the portable plugin from the repository root.

```sh
npm run package:plugin
agy plugin install ./dist/theoffice-plugin
```

Start a new conversation or reopen Antigravity App to reload its tools. Use `/theoffice` or pick **The Office** from the App’s [MCP Apps menus](https://antigravity.google/docs/mcp-apps/). The plugin offers a side pane beside chat and a standalone page. Opening from the menu starts on Live. Ask for *“Open The Office on last month”* or *“Show the live floor in Quiet mode”* to select a view from chat.

- `open_office` reuses the local dashboard shared by Codex, the browser and the macOS menu bar. It starts one if needed. It gives the host a private loopback URL for clients without a panel. Keep the URL private.
- `office_status` answers headcount questions without opening a dashboard. The host gets counts by agent, including desks asking you for input. Gemini and Antigravity share the Gemini count.
- The CLI can show text and open a browser link. See the [guide](../../docs/guide.md#cursor-antigravity-and-codex) for the `agy` status line and the separate IDE extension.

Use `agy plugin list` to check the installation. The [portable package](https://antigravity.google/docs/build-plugins/) includes one MCP server and two skills. There is no sidecar setup step. The same folder works with Codex. Neither host enables LAN sharing when opening a panel.

## Older App builds with a managed sidecar

If your App supports sidecars but lacks MCP Apps, install the alternative package below. Both packages have the same plugin name. Installing either replaces the other.

```sh
npm run package:sidecar
agy plugin install ./dist/theoffice-sidecar
```

Reopen the App. Current [bundled sidecars](https://antigravity.google/docs/sidecars/) follow the plugin’s enabled state. The `configure.mjs` helper is for older builds that honor a separate sidecar setting. Only those builds need `node "$HOME/.gemini/config/plugins/theoffice/integrations/antigravity/configure.mjs" enable`.

The App provides a port and token and manages the process. This port relays authenticated requests to the shared dashboard. Stopping the sidecar closes only the relay. When the pane is ready, the skill uses the private record at `~/.gemini/antigravity/sidecar_data/theoffice/office/data/ready.json` to offer the `sidecar://theoffice/office/` link or a browser fallback. Return to the standard package with the first two commands above.
