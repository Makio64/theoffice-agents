# The Office / Voxel — agent plugin

See your agents at their desks in **Live** and replay yesterday, the week or the month in **Timelapse**. The plugin includes the 3D dashboard and the same activity collector as the original Office. It requires Node.js 24 or newer and a browser with WebGPU or WebGL 2.

From the repository root, run `npm install`, `npm run build:voxel` and `npm run package:voxel`. If you already have `theoffice-voxel-plugin-2.0.8.zip`, extract it into `dist/` and skip the build.

## Claude Code

```sh
claude --plugin-dir ./dist/theoffice-voxel-plugin
```

Then run `/theoffice-voxel:office-voxel`, or ask to open the voxel office.

## Codex

Register the extracted package's local marketplace and install its plugin:

```sh
codex plugin marketplace add ./dist/theoffice-voxel-plugin
codex plugin add theoffice-voxel@theoffice-voxel
```

Restart the relevant Codex session if needed, then invoke the `office-voxel` skill from the skill picker or ask to open the voxel office. These commands are installation instructions; building the package does not change your Codex configuration.

The local marketplace format is described in the [official OpenAI plugin documentation](https://developers.openai.com/plugins/build/plugins#how-local-marketplaces-work), and the [CLI marketplace command reference](https://learn.chatgpt.com/docs/developer-commands#codex-plugin-marketplace).

## Direct browser launch

```sh
node ./dist/theoffice-voxel-plugin/scripts/voxel.mjs --open
```

Use `--demo` for illustrative sample data. The normal launch reads real local activity through a capability-protected loopback API. Close the retained terminal or send SIGTERM to stop it. This dashboard observes agents; it does not control or approve their work.

The separate VS Code and Cursor extension is available as `theoffice-voxel-2.0.8.vsix` and has the command **The Office / Voxel: Open Live Office**.
