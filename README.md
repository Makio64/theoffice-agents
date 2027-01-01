<div align="center">

# 🏢 The Office

**Your AI agents have an office now.**

A pixel-art building where every coding agent gets a desk, a character and a nameplate,<br>
open beside your chat in Codex, Antigravity or Claude Code.

<img src="docs/images/hero.png" width="640" alt="The Office at night: a pixel-art building where each floor is a project and each desk an agent at work">

[Website](https://theoffice.makio.io) · [Install](#move-in) · [Full guide](docs/guide.md)

</div>

Ever wonder what your agents are actually up to? Peek in. Clawd is typing away in `island-tour-3d`, three interns are squeezed onto Dex's bench, a workflow has taken over the meeting room again, and somebody has a hand up, waiting on *you*. Scroll down and the week turns into a tower, the month into a wall calendar, and the whole thing replays as a timelapse.

It reads the files your agents already write. The dashboard runs on your computer.

## Meet the cast

<img src="docs/images/walkers.png" alt="Clawd, Dex, Gem, Caret, Mooni and Rok walking down the street">

| Agent | Character | Personality |
| --- | --- | --- |
| Claude Code | **Clawd** | the first tenant: careful, polite, asks before it breaks anything |
| Codex | **Dex** | runs every command itself, patches in tidy diffs |
| Gemini / Antigravity | **Gem** | a twin-star dreamer: reads the whole repo in one go |
| Cursor | **Caret** | finishes your sentences: tab, tab, tab |
| Kimi | **Mooni** | a night owl from the moon: reads the longest docs |
| Grok | **Rok** | cracks a joke first, keeps its towel handy |

Subagents are **interns**, workflows hold **meetings**, and every account you use (`~/.claude`, `~/.claude-work`, `~/.codex`…) moves into the same building.

## Move in

### Codex and Antigravity

From this checkout with Node.js 24+, run `npm run package:plugin` once. Install the resulting folder in the host you use.

| Host | Install | Open |
| --- | --- | --- |
| Codex | `codex plugin marketplace add ./dist/theoffice-plugin` then `codex plugin add theoffice@makio64` | Start a new chat and type `$theoffice`, or choose **The Office** in the sidebar or a thread |
| [Antigravity](integrations/antigravity/README.md) | `agy plugin install ./dist/theoffice-plugin` | Use `/theoffice` in a new conversation, or open **The Office** from the App’s Plugins menu |

Try *“Open last month in The Office”* or *“Show the live office with larger desks.”* For a quick check, ask *“How many agents need me?”* The `office_status` tool returns counts by agent without opening a pane. Gemini and Antigravity share one count.

Upgrading from the Antigravity sidecar? The default package now uses MCP Apps. See the [switching instructions](docs/guide.md#cursor-antigravity-and-codex) before replacing the old package.

### Claude Code

In Claude Code in a terminal:

```
/plugin install theoffice --marketplace Makio64/theoffice-agents
```

In the desktop app, paste this into the chat and let Claude run it:

```text
Install The Office for me by following https://theoffice.makio.io/install.md
```

Or by hand: **+** next to the prompt → **Plugins** → **Add** → **Add marketplace** `Makio64/theoffice-agents`, then search **office** in the plugins and switch **The Office** on.

Then start a new session and type `/theoffice`. You need Node.js 24+ and Claude Code 2.1.308+; there's nothing to `npm install`.

## Look around

`/theoffice` opens the pane (and closes it again). Six tabs, one key each:

| Key | Tab | What you get |
| --- | --- | --- |
| `1` | **Live** | who's at a desk right now, floor by floor |
| `2` | **Today** | today's time clock, hour by hour |
| `3` | **Week** | the tower: a floor per project, a window per day |
| `4` | **Month** | the wall calendar and the building directory |
| `5` | **What they did** | the departments: coding, testing, reading, browsing… |
| `6` | **Timelapse** | yesterday, the week or the month on fast-forward |

<table>
<tr>
<td width="33%"><img src="docs/images/live.png" alt="Live tab: agents typing at their desks, each with its task and current tool"></td>
<td width="33%"><img src="docs/images/week.png" alt="Week tab: a tower with one floor per project and one window per day"></td>
<td width="33%"><img src="docs/images/timelapse.gif" alt="Timelapse: the building's windows light up and go dark over a week"></td>
</tr>
<tr>
<td><sub><b>Live</b>: who's typing, testing or stuck</sub></td>
<td><sub><b>Week</b>: which projects got the hours</sub></td>
<td><sub><b>Timelapse</b>: desks fill at dawn, lights out at night</sub></td>
</tr>
</table>

**Reading the room:** a raised hand ✋ means it's waiting on you · a ✓ on its screen means done, your turn · mug in hand in the kitchen means a break until its background job reports back · a coat on the rack means it just went home.

`q` takes the words off (Quiet), `z` zooms in, and the ◀ ▶ strip pages back through the past, as far as you like. Or just ask Claude: *"what are my agents doing?"*, *"show me this week's tower"*.

## Share a desk

In **Live**, teammates share a long workbench under warm lamps and city windows. A helper catches an envelope, the meeting room cheers a completed task, and two agents on break clink mugs. Watch the cat pick a warm monitor for a nap.

In the local dashboard, **Office style** lets you choose Classic, Christmas, New Year’s Eve or the automatic seasonal decorations. The lit tree and waving snowman stay through New Year’s Day. Open **Your Agent Recap** and the cast carries your year into the building, box by box. Then take the lift through twelve pixel-art cards. Guess who worked the most, play your top genres on an arcade machine, meet everyone who came in on your busiest day and find out what kind of office you run. Every picture answers a tap, and **Share** makes a video of one card or of the whole year. [How the recap counts activity](docs/guide.md#your-agent-recap)

## Jump back to a conversation

On macOS, click a **Codex** or **Antigravity App** desk in the local Live dashboard or MCP panel. You can also Tab to a desk and press Return or Space. Antigravity needs its project expanded in the sidebar and macOS Accessibility access for the app running The Office.

Expand **Conversations** above the Live floor to see each project's conversations and their helpers. Projects and conversations with a raised hand come first. Click a linked row to open that conversation.

Run `npm run tray` for a pixel robot in the macOS menu bar. The number beside it shows how many agents need your input. Choose **Show Conversations** to jump to the list, or enable **Notify When Agents Need Me** for clickable banners. [Menu bar setup](integrations/macos/README.md)

To start just the counter at every login, quit the running copy and use `npm run tray -- --install-login`. Add `--enable-notifications` to request alert permission during setup. Remove automatic startup with `npm run tray -- --remove-login`.

## Another screen

| Screen | Run from this checkout |
| --- | --- |
| Desktop browser | `npm run dashboard` |
| [macOS menu bar](integrations/macos/README.md) | `npm run tray` with the Xcode Command Line Tools installed |
| iPad or Android tablet | `npm run frame`, scan the QR code on the same trusted network, then add the page to the Home Screen. Stop sharing with `npm run frame -- --stop` |
| [Arduino-compatible CoreInk](integrations/coreink/README.md) | `npm run canvas` for a local preview. Use `npm run canvas -- --lan` for a 200 × 200 monochrome picture from the computer. Stop with Ctrl+C |

Keep the computer awake. Frame and Canvas share over unencrypted HTTP. Anyone with the corresponding link and network access can view that display. Keep links and QR codes private.

The [guide](docs/guide.md) also covers Cursor and the editor extension (`npm run package:editor`).

It even plays in your terminal, Clawds typing and monitors flickering:

```bash
node plugin/scripts/office.mjs live --watch
```

Setup for each host, every flag and export, and how the collector works: **[the full guide](docs/guide.md)**.

## Privacy

- **Read-only on your sessions.** The collector reads agent activity without changing your sessions or opening credential files. It keeps a [local history cache](docs/guide.md#privacy).
- **Local by default.** No telemetry. The app tool gives the host a private loopback link, and the headcount tool shares aggregate counts. A chat export shares the requested content. LAN sharing is opt-in. The Claude Code pane [asks for the newest version number](docs/guide.md#checking-for-updates) once a day, which you can turn off.
- **Before sharing.** Check project names, session titles and tool labels in your pictures and exports. The Office redacts common secrets from titles, but these details can still be private.

## Hack on it

```bash
npm test     # the node tests
pnpm dev     # load the plugin from this folder for one session
pnpm site    # draw and serve the website
```

## License

MIT © Makio64 (David Ronai)
