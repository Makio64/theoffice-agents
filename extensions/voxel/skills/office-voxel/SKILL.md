---
name: office-voxel
description: Open the alternative 3D voxel office of local coding agents in a browser. Use when the user requests the voxel edition of The Office.
---

# The Office / Voxel

The installed VSIX includes a prebuilt dashboard. Resolve `../../runtime/scripts/voxel.mjs` relative to this skill's directory and run `node "<resolved script path>" --open` in a retained terminal session with Node.js 24 or newer. When working from the source checkout, run `node plugin/scripts/voxel.mjs --open` from the repository root. If the build is missing there, run `npm install` and `npm run build:voxel` first. The first stdout line is the local capability URL. Keep that URL and local activity private.

The two tabs are Live and Timelapse. Add `--view timelapse` to open the replay. Choose Yesterday, Week or Month in its toolbar. Use `--demo` only when the user wants illustrative sample data. Otherwise show actual local activity, including an empty office when no sessions are active. Stop the owned process with SIGTERM when the user asks to close it.

The office is observational. Its controls do not send prompts, approve agent requests, or change running coding sessions. If an agent needs attention, direct the user to that session.
