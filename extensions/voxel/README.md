# The Office / Voxel

See your agents at their desks in **Live** and replay yesterday, the week or the month in **Timelapse**. The 3D office uses WebGPU with a WebGL 2 fallback.

Install `theoffice-voxel-2.0.3.vsix` in VS Code or Cursor with **Extensions: Install from VSIX…**. Run **The Office / Voxel: Open Live Office** from the command palette. If the editor cannot find Node.js 24 or newer, set `theofficeVoxel.nodePath` to its absolute path.

The pane starts a capability-protected loopback server. It reads the existing local collector and stops the process when you close the pane. It does not upload your sessions. The website's sample data is clearly distinguished from local activity. Empty local activity stays empty.

## Build from this repository

```sh
npm install
npm run build:voxel
npm run package:voxel
```

Run `npm run voxel` to preview the sample office in a browser. After building, use `npm run voxel:live` to see local activity. The extension has its own command and settings, so the original pixel office can remain installed.

Packaging also produces `dist/theoffice-voxel-plugin-2.0.3.zip` and `dist/theoffice-voxel-plugin/`, a self-contained agent plugin with its built website and collector. Load it in Claude Code with `claude --plugin-dir ./dist/theoffice-voxel-plugin`, then invoke `/theoffice-voxel:office-voxel`. Register its local marketplace in Codex with `codex plugin marketplace add ./dist/theoffice-voxel-plugin`, then install with `codex plugin add theoffice-voxel@theoffice-voxel`. The agent plugin README has the full instructions.
