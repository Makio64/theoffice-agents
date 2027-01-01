# 🏢 The Office

**Your AI agents have an office now.**

<img src="https://raw.githubusercontent.com/Makio64/theoffice-agents/main/docs/images/hero.png" width="640" alt="The Office at night: a pixel-art building where each floor is a project and each desk an agent at work">

A live dashboard of every coding agent you run, drawn as a pixel-art building where each one gets a desk, a character and a nameplate, beside your chat in Claude Code, Codex or Antigravity. Spot the agent waiting on you, see which projects got the hours, and catch up on what got done today, this week or this month, across Claude Code, Codex, Gemini, Cursor and every account you use.

Ever wonder what your agents are actually up to? Peek in. Clawd is typing away in one project, three interns are squeezed onto Dex's bench, a workflow has taken over the meeting room again, and somebody has a hand up, waiting on *you*. Page back and the week turns into a tower, the month into a wall calendar, and the whole thing replays as a timelapse.

It reads the files your agents already write. The dashboard runs on your computer.

## Codex and Antigravity

In a new chat, use `$theoffice` in Codex or `/theoffice` in Antigravity. The portable plugin adds a live panel and a standalone page in supported desktop apps. Ask for last month, yesterday’s replay, Quiet or Zoom. The CLI can use the dashboard’s private browser link.

Ask *“How many agents are waiting on me?”* for a quick headcount. The `office_status` tool shares counts with the host and leaves project and session names out. Antigravity and Gemini appear together under Gemini. See the [host setup guide](https://github.com/Makio64/theoffice-agents/blob/main/docs/guide.md#cursor-antigravity-and-codex).

Expand **Conversations** above the Live floor to browse by project and parent conversation. Projects with agents asking for input come first. Fold a project or its helpers to focus on one task.

On macOS, click a Codex or Antigravity App desk or linked row in the Live panel or local browser dashboard to open its conversation. You can also Tab to a desk and press Return or Space. Antigravity requires its conversation to be visible in the sidebar and Accessibility permission for the app running The Office. For the live waiting count and native alerts, see the [macOS menu bar guide](https://github.com/Makio64/theoffice-agents/blob/main/integrations/macos/README.md).

## The coworking floor

Agents in the same project share a workbench. Look for the envelope when a helper joins, the whiteboard celebration as a workflow advances and the coffee toast when two breaks overlap. A cat sometimes visits a busy monitor.

In **Live** on the local dashboard, use **Office style** to choose a season or let it follow the calendar. A decorated tree and waving snowman share the office through New Year’s Day. When the desks fill up, look for them in the lobby windows.

The menu bar, browser, Codex and Antigravity share one local dashboard for your account. **Pause view** disconnects just that browser tab. Other views and menu bar alerts keep working. **Resume view** reconnects the tab.

For a separate dashboard, specify an explicit port (`--port 0` chooses a free port). In that window, **Stop server** turns off activity tracking across tabs. **Restart server** brings the office back for up to 30 minutes after you stop, or less with a shorter idle timeout. After that, open The Office again.

Press **Recap** in the pane's menu (the trophy, or `r`), type `/theoffice recap`, or open **Your Agent Recap** in the dashboard, for a pixel-art story of your year. The Claude desktop app tells it in the pane; a terminal, VS Code, mobile and the dashboard open it in your browser. It has: the busiest teams and projects, percentages by agent and kind of work, your busiest day with everyone who worked it, longest measured prompt, longest active session and work streaks. The recap reads local history on demand. It counts characters without displaying prompt text. **Share** makes a short video of the card, or one film of your whole year with its music, saves it and starts a post on X or LinkedIn. Project names stay hidden unless you show them, and nothing is sent until you post it. The desktop pane films with the Chrome, Edge, Brave or Chromium already on your computer.

## Meet the cast

Every account you use moves into the same building, each agent as its own character:

| Agent | Character |
| --- | --- |
| Claude Code | **Clawd**, the first tenant: careful, polite, asks before it breaks anything |
| Codex | **Dex**, runs every command itself, patches in tidy diffs |
| Gemini / Antigravity | **Gem**, a twin-star dreamer: reads the whole repo in one go |
| Cursor | **Caret**, finishes your sentences: tab, tab, tab |
| Kimi | **Mooni**, a night owl from the moon: reads the longest docs |
| Grok | **Rok**, cracks a joke first, keeps its towel handy |

Subagents are **interns** and workflows hold **meetings**.

## Look around

Type `/theoffice` to open the pane beside the chat (and again to close it; in a terminal it opens in your browser), or just ask Claude: *"what are my agents doing?"*, *"show me this week's tower"*. Six tabs, one key each:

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
<td width="33%"><img src="https://raw.githubusercontent.com/Makio64/theoffice-agents/main/docs/images/live.png" alt="Live tab: agents typing at their desks, each with its task and current tool"></td>
<td width="33%"><img src="https://raw.githubusercontent.com/Makio64/theoffice-agents/main/docs/images/week.png" alt="Week tab: a tower with one floor per project and one window per day"></td>
<td width="33%"><img src="https://raw.githubusercontent.com/Makio64/theoffice-agents/main/docs/images/timelapse.gif" alt="Timelapse: the building's windows light up and go dark over a week"></td>
</tr>
</table>

**Reading the room:** a raised hand ✋ means it's waiting on you · a ✓ on its screen means done, your turn · a mug in the kitchen means a break until its background job reports back · a coat on the rack means it just went home. `q` takes the words off, `z` zooms in, and the ◀ ▶ strip pages back through the past.

**In a terminal**, `/theoffice` (or a tab's name after it, or **🏢 Open The Office** above the prompt) opens The Office in your browser: the same pixel art, menu and keys as the desktop app's pane, redrawn as your agents work. `/theoffice browser` does the same from the desktop app.

**On a screen of its own**, a tablet on a stand, a picture frame with a browser or a spare monitor, The Office runs full screen without Claude open. Press the **Frame** key at the right end of the pane's menu (the little screen, or `f`), then **Turn on**: the pane shows a QR code and an address for the screen to open. `/theoffice frame` opens the same panel, `/theoffice frame on` turns it on from the prompt (in a terminal it prints the address and the code), `off` turns it off and `new` replaces its link. Outside Claude it is one command:

```
node <plugin>/scripts/dashboard.mjs --frame --detach
```

The page is the drawing alone, in the screen's own shape, held wide or upright (upright, the Month hangs its calendar over its directory), redrawn as your agents work. A tap brings up the tabs as a bar of keys (Live, Today, Week, Month, What they did), a swipe turns them, `&rotate=5` on the address turns them every five minutes, and `&smooth=1` makes the animation glide instead of stepping. The address stays the same across restarts, and the frame shows **Closed** while your computer sleeps. On an iPad, **Share → Add to Home Screen** hides Safari's bars. `--frame --stop` stops it, `--frame --new-link` replaces the address, `--frame --local` keeps it on this computer to try it first. See what it opens on your network under *What it does on your computer*.

## Install

In Claude Code in a terminal:

```
/plugin install theoffice --marketplace Makio64/theoffice-agents
```

In the desktop app, paste this into the chat and let Claude run it:

```text
Install The Office for me by following https://theoffice.makio.io/install.md
```

Or by hand: **+** next to the prompt → **Plugins** → **Add** → **Add marketplace** `Makio64/theoffice-agents`, then search **office** in the plugins and switch **The Office** on.

Then start a new session and type `/theoffice`.

When a newer version is out, Claude Code shows **⬆ Update to …** above the prompt and over the pane. Press it, or type `/theoffice update`. In the other hosts, run `node scripts/office.mjs update --check` in the plugin folder to compare versions. See [how updates work](https://github.com/Makio64/theoffice-agents/blob/main/docs/guide.md#checking-for-updates).

## What you need

- **Node.js 24 or newer** on your `PATH`. There is nothing to `npm install` to run the plugin.
- **For the Claude Code pane**, use Claude Code 2.1.308 or newer in a terminal, the desktop app's Code tab or the VS Code chat panel.

## What it does on your computer

The Claude Code plugin and the portable plugin share a collector. The Claude Code pane also has its own hooks and status line.

- **Opens a pane** beside the chat (a desktop mod, `hooks/register.tsx`) and keeps a short headcount, such as `5 working · 1 hand up`, in the status line.
- **Runs `node scripts/office.mjs`** to read your agents' activity and draw it. While a Claude Code session is open it runs about once a minute for the status line, more often while the pane is on screen, and when you ask Claude for a view (the `office` skill). Every session on the computer shares one run. The exact commands are listed below.
- **Uses local helpers when available.** The portable plugin runs `scripts/mcp.mjs` for the host’s MCP connection. Builds with [native helpers](https://github.com/Makio64/theoffice-agents/blob/main/native/README.md) can use `office-mcp` for that connection, `office-daemon` for the shared dashboard and `office-history` for large history reads.
- **Reads your agents' session files, read-only.** These include `~/.claude` and each `~/.claude-<name>` account (Claude Code), `~/.codex` (Codex), `~/.gemini` (Gemini CLI and Antigravity), `~/.cursor/projects` (Cursor), `~/.kimi-code` and `~/.kimi` (Kimi), `~/.grok` (Grok). The collector skips agent databases and credential files (`auth.json`, OAuth tokens, `.key` files) and leaves your sessions and settings unchanged.
- **Runs `git`, read-only,** in the projects it finds (`git config user.email`, `git log`, `git show --numstat`) to count your own commits. `THEOFFICE_NO_GIT=1` turns it off.
- **Asks [novibenolife](https://novibenolife.com), if you have it,** about the agents it has no reader for (`novi <range> --facts --no-ingest`). `THEOFFICE_NO_NOVI=1` turns it off.
- **Keeps a private cache** in `$THEOFFICE_CACHE_DIR` if set, otherwise in the plugin data folder Claude Code provides (under `~/.claude/plugins/data/`) or `~/.cache/theoffice/`. Activity summaries can include titles, file paths and commit subjects, even after transcripts are removed. The dashboard can index them in its own SQLite file, `history-v1.sqlite`. Drawings and exports made with `--pixel` and `--export` go in the cache's `pixel/` folder. The `--html` option saves a page in the current directory or at the path you choose.
- **Plays one sound**, a page turn, when you switch tabs or pages.
- **Opens a browser page only when you ask** (`/theoffice browser`, the terminal pane's **⧉ Browser** key, the **Recap** key off the desktop app, a **Post on** key, an export with *open*, or the dashboard): a local server on `127.0.0.1` with a random access token. The server stores its private address in your cache (`dashboard-ready.json`) and stops by default after 30 minutes without a client. The menu bar keeps its connection while its window is hidden. While a page is open, the server looks every second and a half at your Claude sessions' records (`~/.claude/sessions/*.json`, which say a session's status) and at the size and time of their transcripts and of the other agents' session files, to know when to redraw. It reads no transcript's contents for that.
- **Listens on your network only if you turn a frame on yourself** (the Frame key's **Turn on**, `/theoffice frame on`, or `node scripts/dashboard.mjs --frame`; opening the Frame's panel only asks whether one runs, and nothing else ever starts it): a second server, on port 3375 or the next free one, that other devices on your network can reach, so a tablet or a picture frame can show the office. It answers one link, with a random token of its own kept in `~/.cache/theoffice/frame.json` (readable by you only; one place for the computer, so the pane, the skill and a terminal all find the same frame) so the screen's address stays good across restarts. That link only looks: it gets the frame's page, the drawings of now (project names, session titles, what each agent is doing) and the signal that they changed; it cannot turn the calendar's pages, export, change a setting or stop the server, and the browser page's own link is refused from any other device. The page travels over your network unencrypted, so anyone on it who has the link sees what the frame shows: use it on a network you trust, and `--frame --new-link` if the link got out. It runs until you stop it (`--frame --stop`) or the computer restarts.
- **Local by default.** No telemetry. The host receives the local link or counts when you use its tools. Chat exports share the requested content. Only enable Frame on a trusted network as it shares over unencrypted HTTP. The Claude Code pane asks `theoffice.makio.io` for the newest version number once a day and sends nothing with it. `THEOFFICE_NO_UPDATE_CHECK=1` turns that off.

### The programs the pane runs

The pane runs only `node`, on the plugin's own script, through Claude Code's `$.process.run`. Node reads the session folders above far faster than the mod can, and keeps that work out of Claude Code's own process. `<plugin>` is the plugin's install folder.

| When | Command |
| --- | --- |
| The live office and the status line (about once a minute, every few seconds while the pane is on screen) | `node <plugin>/scripts/office.mjs all --json --since <time>` |
| The first drawing while the cache is still being built | `node <plugin>/scripts/office.mjs all --json --first-light` |
| The Today and Month tabs | `node <plugin>/scripts/office.mjs today --json --since <time>`, `… month --json --since <time>` |
| A page of the past (the ◀ ▶ strip) | `node <plugin>/scripts/office.mjs <today\|week\|month> --back <N> --json --since <time>` |
| The Timelapse tab | `node <plugin>/scripts/office.mjs timelapse <yesterday\|week\|month> --json` |
| You press Export on the Timelapse | `node <plugin>/scripts/office.mjs timelapse <range> --export --open` |
| You press Export on the Month | `node <plugin>/scripts/office.mjs month [--back <N>] --export <calendar\|directory\|whole\|stats> --as <png\|svg\|gif\|video\|html\|csv\|json> --open [--stdin]` |
| You open The Office in a terminal (`/theoffice [tab]`, **🏢 Open The Office**), or type `/theoffice browser [tab]` | `node <plugin>/scripts/dashboard.mjs --detach --reuse --open --view <tab> [--back <N>] [--range <range>] [--quiet] [--zoom]` |
| You press the Recap key, or type `/theoffice recap`, in the desktop app | `node <plugin>/scripts/recap.mjs --year <year> [--art] [--quick]` |
| You press **Save video** or **Post on …** in the Recap's row | `node <plugin>/scripts/recap.mjs --film <year\|card> --year <year> --stdin [--named] [--post <X\|LinkedIn>]` |
| You press the Recap key, or type `/theoffice recap`, anywhere else (or the desktop app has no browser to film with) | `node <plugin>/scripts/dashboard.mjs --recap --open` |
| You press the Frame key, or type `/theoffice frame`: is a frame running? (starts nothing) | `node <plugin>/scripts/dashboard.mjs --frame --status --json` |
| You press **Turn on** in the Frame's row, or type `/theoffice frame on` | `node <plugin>/scripts/dashboard.mjs --frame --detach --json` |
| You press **New link**, or type `/theoffice frame new` | `node <plugin>/scripts/dashboard.mjs --frame --detach --new-link --json` |
| You press **Turn off**, or type `/theoffice frame off` | `node <plugin>/scripts/dashboard.mjs --frame --stop --json` |
| Is a newer version out? (every six hours; it goes to the network once a day at most, and once when a new version first runs) | `node <plugin>/scripts/office.mjs update --daily --json` |
| You press **⬆ Update to …**, or type `/theoffice update` | `node <plugin>/scripts/office.mjs update --install --json` |

`office.mjs` itself runs `git` and `novi` as described above, and `claude plugin marketplace update` then `claude plugin update` for an update you asked for; and an export's `--open` hands the saved file to your system's opener (`open` on macOS, `xdg-open` on Linux, `start` on Windows), which shows it in your browser. `dashboard.mjs` starts the local server in the background (or finds the one already running), hands its page's address to the same opener, and prints that address. With `--frame` it starts, finds or stops the frame's server instead and answers where it stands in one line (whether it runs, and its addresses), which the pane checks before it draws any of it.

`recap.mjs --film` starts a Chrome, Edge, Brave or Chromium that is already on your computer, without a window, to compress the video: Node cannot. It runs in an empty profile of its own that is deleted afterwards, never yours, and may only reach one page on `127.0.0.1`, under a secret address that closes with the film. The script then shows the video in its folder and, for **Post on …**, opens that site's own post form in your browser with a few words in it. Set `THEOFFICE_BROWSER` to the browser it should use.

On macOS, activating a supported desk uses `/usr/bin/open` for Codex or Antigravity. Antigravity also uses `/usr/bin/osascript` to select the exact conversation ID through Accessibility. Neither command runs in the background to monitor desks. A Frame link cannot open conversations.

### What goes where

The Claude Code mod starts the commands above through `$.process.run`. Its `prompt.submit` hook never reads the prompt.

- **To its own script, nothing else:** the arguments above and, for a Month export with `--stdin`, the month's activity the pane already shows, on the script's standard input, so the file matches the screen; for the Recap's video, the year the pane already shows. The scripts write exports and videos into the plugin's cache folder.
- **Back to the pane:** the script's answer (activity counts, session titles, project names) as JSON on its standard output.
- **To your browser.** The local dashboard uses `127.0.0.1` and a random access token generated when the server starts. Keep the link private. A Frame you enable uses a different token and can be viewed on your network by anyone with the link.

The pane also reads, with Claude Code's own file calls (`$.fs`), the collector's answers in its cache folder and the modification times of your agents' session folders, so it can tell when to look again.

### What each hook does

- `session.start`, `session.attach`: registers `/theoffice`, restores the pane's last tab and settings, and starts its timers.
- `prompt.submit`, `turn.complete`: ask the pane to look for new activity a moment later. They never read your prompt or Claude's reply, and pass both on unchanged.
- `command.run` (`/theoffice`): opens or closes the pane; in a terminal, or with `browser`, opens The Office in your browser instead; with `frame`, shows where the frame stands, and turns it on, off or gives it a new link only with `on`, `off` or `new` after it.
- `ui.render`: draws the pane, and the **🏢 Open The Office** button above the prompt while the pane is closed.
- `ui.message`: a click on the pixel menu (`hooks/menu.tsx`: the tabs, the switches, the Frame's and the Recap's rows), the page strip (`hooks/period.tsx`) or an arrow or a numbered floor of the Recap, or a key pressed while it has the keyboard (`hooks/recap.tsx`), the views drawn inside the pane.
- `ui.close`: notes that you closed the pane.

### Three files that aren't code

- `sounds/page.mp3`: the page-turn sound the pane plays with Claude Code's `$.audio.play` when you switch tabs or pages. Nothing runs it.
- `sounds/recap-year.aac`: the music of the Recap's film of the year. The pane never plays it.
- `assets/icon.png`: the plugin's icon.

## Privacy

The Office measures prompts without displaying their text. Pictures and exports can include session titles, project names, tool labels and commit subjects. The Office filters common secrets from titles. Review the result before sharing.

## More

- Website: <https://theoffice.makio.io>
- Every view, flag and export, and how the collector works: [the full guide](https://github.com/Makio64/theoffice-agents/blob/main/docs/guide.md)
- Questions and bugs: [GitHub issues](https://github.com/Makio64/theoffice-agents/issues)

MIT © Makio64 (David Ronai)
