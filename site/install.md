# Install The Office

The Office 2.0.5 shows the work of your coding agents in a live pixel-art dashboard. These steps install the Claude Code plugin from a chat in the desktop app or a terminal.

## 1. Install the plugin

Run this in a shell:

```bash
claude plugin install theoffice --marketplace Makio64/theoffice-agents
```

It adds the `makio64` marketplace (the GitHub repository Makio64/theoffice-agents) and installs `theoffice@makio64` for the user.

If `claude` isn't on the PATH, which is usual on a computer with only the Claude desktop app, use the Claude Code that ships with the app and run the same `plugin install` command with it. On macOS that is the newest `~/Library/Application Support/Claude/claude-code/*/*/claude.app/Contents/MacOS/claude`.

## 2. Check Node.js

Run `node -v`. The pane requires Node.js 24 or newer and Claude Code 2.1.308 or newer. If Node is missing or older than 24, tell the person to install Node.js 24 or newer from https://nodejs.org before opening the plugin.

## 3. Open it

Tell the person to start a new session (the current one keeps the plugins it loaded) and type `/theoffice`.

## Other hosts and the macOS menu bar

For these installations, run the commands from a [checkout of The Office](https://github.com/Makio64/theoffice-agents) with Node.js 24 or newer.

- **Codex, Antigravity and Cursor** use the folder built by `npm run package:plugin`. Follow the [setup steps for your host](https://github.com/Makio64/theoffice-agents/blob/main/docs/guide.md#cursor-antigravity-and-codex). The separate sidecar package is for older Antigravity builds.
- **VS Code and compatible editors** can install the extension built by `npm run package:editor`. Choose **Extensions: Install from VSIX…** and select the `.vsix` file in `dist/`.
- **macOS menu bar** requires the Xcode Command Line Tools. Run `npm run tray` to try it. [Starting at login](https://github.com/Makio64/theoffice-agents/blob/main/integrations/macos/README.md#start-the-counter-at-login) is optional.

## Updates

In Claude Code, press **⬆ Update to …** when The Office shows it, or type `/theoffice update`. From a shell, run `claude plugin marketplace update makio64`, then `claude plugin update theoffice@makio64` and start a new session.

To check the version of a checkout, run `node plugin/scripts/office.mjs update --check`. The menu bar also offers **Check for Updates…**. These checks fetch release metadata and compare versions. Installation is a separate step. Automatic menu bar checks are off by default.

## Good to know

- In a Claude Code terminal session the person can also type `/plugin install theoffice --marketplace Makio64/theoffice-agents` themselves. In the desktop app a typed `/plugin` command only opens Settings → Plugins.
- `claude plugin list` shows `theoffice@makio64` once it's installed; `claude plugin uninstall theoffice@makio64` removes it.
- The dashboard is local by default and has no telemetry. A host can receive a private dashboard link, counts or requested chat exports. Frame shares a read-only view over unencrypted HTTP when enabled. See [what the plugin reads and writes](https://github.com/Makio64/theoffice-agents/blob/main/plugin/README.md#what-it-does-on-your-computer).
