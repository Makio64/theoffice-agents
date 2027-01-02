# The Office: the full guide

The short version is the [README](../README.md). This is everything else: every view, every flag, every host, and how the collector works.

**A little pixel-art office for your coding agents, where every agent is a character: Clawd, the orange Claude mascot, and the office's own characters for Codex, Gemini, Cursor, Kimi and Grok.** Who is at their desk right now and what they're typing. Which projects are busy. Who's stuck in a meeting. Who has a hand up waiting for you. What the whole building did this week, and which agent did how much of it, across every account you use.

Pixel art is the main look: every view is an animated drawing, and the desktop app keeps one open beside the chat. The same office also comes as text, laid out like a timesheet in block characters: a row per room, a line per desk, columns that line up. That is the backup, and it works everywhere: in a chat reply, in a terminal, in a log.

The Office reads files your agents already write on this computer. The dashboard stays on this computer by default. You can also [share a read-only display on your local network](#tablets-and-second-screens).

## The pixel art

Each view is its own building, drawn as one animated SVG under the same sky of the hour (night, dawn, day or dusk, a glow on the roofline where the sun rises or sets), with the moon or the sun where the hour puts it, on its way up from between the roof's props or down to them. Every view opens with the same header: a sign on the roof, about half the building wide on its steel legs and catwalk, with `THE OFFICE` in big pixel-art neon tubes (a poppy yellow, one tired letter flickering now and then) over the view's own numbers on one or two lines, bulbs blinking along its edges (hover it for the view, the date or the range and the shift). The neon glows pixel by pixel, a wide bloom at night, still lit by day. Around it, the same sky and a skyline that changes every day: on each side of the sign a landmark (a wind turbine, a flag in the neon's colors, a cell tower, a lattice antenna or the water tower), then a structure or two (a greenhouse, solar panels, a satellite dish, a planter garden, the stair bulkhead) and the roof's life (loungers under a parasol, party lights, a grill, a telescope, a pigeon coop, the AC unit, vents, a chimney), their lamps, LEDs and beacons lit at night, behind a parapet with a stone coping where pigeons perch, over a cornice of dentils and brackets; stone quoins run down both corners of the brick. The roof sits at the same height in every view. Every agent is a character of [the cast](#the-cast): a Clawd (the official sprite, in Claude orange) for Claude, and its own character for every other agent:

- **Live floor** (`live`): the cut-away floor plan of the office, room by room. Clawds, Dexes, Gems and the rest of the cast type at their monitors, raise a hand, sit back with a ✓ on the screen when their turn is done, doze, gather in the meeting room around a whiteboard of their workflow, or stand at the water cooler with their mugs while a background job of theirs runs. Interns sit on a bench in front of their boss's desk. The rooms are lit: at night each desk sits under its own ceiling light, its screen glowing on the wall and on its character. Each room's floor is a woven carpet in its project's color, a cream tassel at either end, so a room reads as its nameplate's from across the building. Every desk keeps its own rhythm, so no two characters move in step: bursts of typing and pauses, eyes running down the page, blinks, a stretch now and then, a dozer nodding off and starting awake. The office cat wanders through. A very full office draws its figures standing still to stay in the size budget. Across the top of the building, under the roof, a bar says how the floors stand at a glance: the headcount strip (one tick per desk), then `5 working`, `1 need you`, `1 in a meeting` and `2 on break`, each with its pixel icon at the sign's size, only the number in its state's color; the sign on the roof keeps the fun of it: the desks and who sits at them, the interns, the longest shift and the meetings. Every row of desks has a little air over it, and a raised hand gets a big white bubble with a fat `?` hopping over it. Under each desk a small dark tag on the slab says whose session it is and what it is at in a few words: its title, then what it is at and for how long (`coding · 1h30+`, to ten minutes while it works; `dozing · 1h+`) or, with a hand up, its question (`asks: Which cape anchor?`); a turn done says `your turn · 10m+`, a boss waiting on its helpers `3 interns` or `in a meeting`, and a tag too narrow for the time leaves it off rather than cut it. A desk that waits on you (its turn done, a hand up, an error, a turn you stopped) marks its tag with a bar down the left edge and a frame round it in its color, a turn done in gold, so what is yours to do stands out from the desks at work. The meeting room's tables, the kitchen (`2 on break`, and whose mugs) and the basement's departments wear tags too, and each room's headcount strip gives its count. The pane's **Quiet** key draws the floors with their names alone.
- **Week tower** (`week`): the office tower, one floor per project (the busiest on top) and one window per day, each floor one row of the facade. On the left its sign: its number on a soft dark tab fused to its nameplate (the project's name in dark bold type on the project's color, on two lines when long), and under it a tally with a lit tube as long as its share of the busiest floor's agent-time, its agent-time and its commits, each in its own column down the tower. On the right its seven windows, each the street front's own under the floor's own awning (stripes, a band, a hood or a stone lintel): a room lit by that day's agent-time, warm from the quietest day up (lit by its screens alone, the pendant lamp on, the room lit, the room ablaze), the day's agents at their monitors, and the day's agent-time printed on its transom, crisp on a bright room and quieter as it dims; the floor's best day wears a gold tag. A day nobody worked there is closed, as a shop is: its window's roller shutter down and its awning rolled up, so the open offices stand out at a glance. Over the floors, on a picture rail, hang the week's card (its agent-time in bold pixel figures, its dates and commits) and a tear-off calendar page per day (the weekday, the date in bold pixel figures, the day's agent-time; Saturday in blue, Sunday in red, today edged in gold, the busiest day starred); today's column is picked out in gold, and a key under the floors gives each light's hours. The busiest floor wears a crown and a gilt ledge. It stands on the same street front as the Office. At night the brick goes dark and the busy windows throw their light on it, and now and then a light goes off; by day a window cleaner works his way down the building.
- **Today** (`today`): the time clock room, where a Clawd punches its card into a clock that shows the time (sparks fly), the clock-in racks with one card per open desk, and the employee of the day in a gold frame; then the day's timesheet on a clipboard, a pencil on a string at its side, on the month calendar's paper. On top of the sheet the day's picture, the city now: the sky of the hour (dawn's pinks, noon's blue, a golden evening, a starry night), the sun or the moon where it stands, and along its street, midnight to midnight, a building for every hour worked, as tall as its agent-time, the busiest crowned, the hour now under construction with the mascot on its roof and a crane on the next lot, a tree in the season's colors where nobody worked, the hours still to come empty lots behind a fence. The whole street takes the hour's light: glass windows by day, warm facades at sunset, lit windows by night with a few going on and off. It is alive: clouds drift by, a flock crosses the day, a star shoots now and then at night, a car and a taxi drive along the street. Under it the date on a band in the month's color, then one line per project, each hour worked a bar in its color as tall as its agent-time (the day's shape at a glance, whatever the color), a gold star on its best one, the night shift's hours on paper tinted blue, and the hour now picked out like a playhead: its cells washed in red inside a marker ring, a red tag with the time on top.
- **Month** (`month`): a wall calendar on a wire coil with the month's picture on top, a scene and a pastime of its own for each month, alive (Clawd skating to and fro on a frozen pond in January, tossing a snowball beside its snow-Clawd in February, flying a kite in March, under an umbrella in April's shower with a rainbow behind, watering tulips while a butterfly flits by in May, fishing as a fish jumps in June, on the beach as a crab scuttles past in July, with an ice cream among nodding sunflowers and bees in August, picking apples in September, throwing leaves beside jack-o'-lanterns in October, roasting a marshmallow over a campfire as geese fly south in November, bringing a present to the twinkling Christmas tree in December), one square per day shaded by its agent-time, gold stars on the best days and a crown on the busiest, today's square edged in soft gold with a tiny Clawd on it; beside it the employee of the month in a gilt frame (larger on a wide pane), and the building directory on a felt board. Under them, the building's last room is **the crew**: a staff badge per AI that worked in the month, busiest first, its character's photo on a band in its color, its agents (its sessions), its agent-time and its share of it as a bar. Its wall calendar, its building directory, the whole drawing or its full stats export to a file (`month --export`, the pane's Month Export).
- **The Office** (`all`): the live building, as the live floor draws it, every floor numbered on its corner pier (1F the street front, 2F, 3F… up), and under the sidewalk its basement, **B1**: what they did, one room per kind of work, busiest first, each with its share of the week's tool calls. The week has its own tower (`week`).
- **What they did** (`work`): the departments as a cut-away building, one room per kind of work, busiest first and widest. The server room is a wall of blinking racks with a terminal over every console (one rack stands open, its cables hanging), the QA lab has boards of green ticks and a bubbling flask, the library has bookcases with a rolling ladder and readers peering over their books under green banker's lamps, the typing pool's coders peer over screens of code under a scoreboard of the lines the commits added and removed, and management has its org chart. Each room is as wide as its share of the calls (what a row has left is a hallway with the lift), with one busy agent per 5% or 10% of the calls (the key under the title says which: `1 Clawd` in an office of Claude alone, `1 agent` when the cast is mixed, each character seated by its share of the agent-time); under each room its share in big type, its calls and the kind of work in plain words.

- **Timelapse** (`timelapse`): yesterday, the last 7 days or the last 30 days replayed as one looping drawing, a twentieth of a second per step of the clock (15 minutes for yesterday, an hour for the week, 4 hours for the month), then a short pause on the last one. It plays only where something happened: from a few steps before the first agent at work, meeting or commit to a few after the last (room for the first to walk in and the last to walk out), so a yesterday that began at 08:00 replays from 06:45. The sky turns as a real timelapse's does: the night fades into the dawn, the day, the dusk and back into the night, the stars coming out and going, clouds racing by in the light of the hour, and the sun and the moon rise between the roof's props, climb beside the sign, pass behind it and set behind the roof on the other side, the sun orange when low and gold by day. Every session walks up to the front door, works at its desk in its project's room (dozing through a short pause), its interns under the desk, and walks out of the door and off down the sidewalk when it is done; the meeting room fills while a workflow runs (one row of tables, with a +N for the meetings beyond them), and a room goes dark while nobody is in. The clock on the sign names the replayed time in gold. Under the street runs the reel of the whole replay: three lanes (the sessions at work in each step, their interns and the commits), each with its total in big pixel figures, the busiest moment flagged, and a playhead whose tag names the day (the hour for yesterday). Its page plays it with a scrubber and saves it as a GIF, a video or the SVG.

Under every building, right under the sidewalk (under the Office's basement), runs the **commits line**: a metro whose Clawd-faced train hauls one green parcel per commit, ten to a wagon. The Office, live and today views carry today's commits, the others their range's. The more commits a day, the faster the train passes. With no commits it sleeps at the platform.

Where you see it:

- **`/theoffice`**, or the **🏢 Open The Office** button above the prompt, opens the live pane: it keeps the drawing beside the chat and updates it while your agents work. Its tabs pick the drawing: **Live** (the live building), **Today**, **Week**, **Month**, **What they did** and **Timelapse**, and `/theoffice week` opens it on a tab. See [The live pane](#the-live-pane-desktop-app).
- **In the chat**, ask Claude "show me the office" or "what did my agents do this week?": it sends the drawing of the view first, then the same view as text (below).
- **A page**: ask Claude for the office as a page, or run `node plugin/scripts/office.mjs <view> --html`, for every drawing of the view, each followed by its text. `node plugin/scripts/office.mjs <view> --pixel` writes the drawing to a file and prints its path.

## The cast

Every kind of agent the office reads has its own character. They all stand on Clawd's skeleton (17 × 10 pixels, two arms, little legs), so every pose works for each of them: typing, reading, thinking, pointing at a helper, the boss with its feet up, a hand up, sitting back when done, scratching its head at a stop or an error, dozing, standing in the kitchen with a mug.

| Agent | Character | Pixel art | Text | What it is like |
| --- | --- | --- | --- | --- |
| Claude Code | **Clawd** | the official sprite, Claude orange | `▛█▜` | the first tenant: careful, polite, asks before it breaks anything |
| Codex | **Dex** | after the Codex app's own pet: a blue cloud with a navy screen for a face, sleepy cyan eyes | `▐>▌` | runs every command itself, patches in tidy diffs |
| Gemini (CLI and Antigravity) | **Gem** | violet, a four-point sparkle on its brow, pink cheeks | `▐*▌` | a twin-star dreamer: reads the whole repo in one go |
| Cursor | **Caret** | a grey cube seen from a corner, a cyan text caret on its seam | `▐│▌` | finishes your sentences: tab, tab, tab |
| Kimi | **Mooni** | sky blue, a crescent moon on its brow | `▐(▌` | a night owl from the moon: reads the longest docs |
| Grok | **Rok** | after Grok Bot: a round white blob, two big black eyes | `▐/▌` | groks the code, cracks a joke first, keeps its towel handy |

None of them is a logo: Dex and Rok follow the bots their makers drew for Codex and Grok, the others are in their agent's colors with one thing of their own. A subagent is an intern of its boss's kind (a mini Dex on a Codex desk's bench). Where more than Clawd works, the header counts each character (`3 Clawd · 2 Dex · 1 Gem`), a line under the floor says who is who, the rooms of *what they did* and the windows of the week tower seat the characters by their share of the agent-time, and the history views add a `crew:` line, agent-time per agent:

```text
 ▛█▜ Clawd/Claude  ▐>▌ Dex/Codex  ▐*▌ Gem/Gemini  ▐│▌ Caret/Cursor  ▐(▌ Mooni/Kimi  ▐/▌ Rok/Grok
crew: Claude 392h · Codex 193h · Gemini 107h · Cursor 17m
```

An office of Claude alone draws exactly as it always did.

## Accounts

The office reads every account you use, not only the one it runs in. An account is a home folder of its agent: `~/.claude` and each `~/.claude-<name>` beside it (where `CLAUDE_CONFIG_DIR=~/.claude-work claude` keeps its sessions), `~/.codex` and each `~/.codex-<name>` (`CODEX_HOME`), `~/.grok` and `~/.grok-<name>` (`GROK_HOME`), and the folder `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `GROK_HOME` or `GEMINI_CLI_HOME` points to. A folder counts once it holds sessions.

When an agent works from more than one account, each of its desks carries the account's name, `@main` (the default folder) or `@work` (the folder's suffix), in its own color on the desk's label in the pixel art and after the shift on its caption in the text, a line under the floor lists the accounts, and the history views add one line of agent-time per account:

```text
accounts: claude@main 300h · claude@work 92h
```

An agent with one account carries no label. Account ids never appear: the name comes from the folder.

### What is in the office

The office is a floor plan cut open from above. Each **room** is a project, with the project's name on its door plate and a headcount strip (one cell per desk). Each **desk** is a live session of an agent: its character sits at a monitor that shows what it is doing (editing, the terminal, browsing, reading, running tests), with the session's title, its current tool and how long its shift has run. A working agent looks at its monitor. One with a question for you **raises its hand**. One whose turn is **done** sits back and looks out at you, a ✓ on its screen: your turn to read what it did. One you stopped shows a pause sign, one whose turn ended on an error (a usage limit, say) a warning sign with the error's words; both keep saying so until you are back. Done for 15 minutes, an agent goes home, even with its session still open (the desktop app keeps every session it opened running), and its coat hangs on the rack for 15 minutes; on a break for an hour, it dozes at its desk. **Interns** are subagents: small figures of their boss's kind below its desk (mini Clawds under a Clawd), with their job. The **meeting room** holds running workflows: a whiteboard with one mark per workflow agent, ticked off as they finish, and Clawds around the table. Agents **on a break** stand in the **kitchen** by the water cooler, mug in hand, chatting under the shelf with the microwave and the fruit: their turn is over, but something will start the next one by itself, a background job of that turn that has not reported back or a scheduled wake-up. An agent whose helpers are still at work is not on a break: it waits on them at its desk. Agents who just left leave their coat on the **rack**; in the pixel art the ground floor is the **street front**, and they walk out of its door and off down the sidewalk, where visitors walk in and passers-by stroll under the street lamps. At night the moon and stars come out, above the roof and in its windows.

The week view is the **office tower**: one floor per project, one window per day, lit by how much agent-time that day saw, with each floor's agent-time and ships (commits), plus its interns and meetings when the width allows. In the pixel art a window seats the day's agents at their monitors (the screens show the floor's main kind of work) and carries the day's agent-time on its transom; a project with under 10 minutes of agent-time, or sessions with no project at all, waits in its storage with the floors that did not fit. Below it you get **what they did** (the departments) and a few factual awards.

### What they did: the departments

Every tool call your agents made in the range is sorted by the kind of work it was, and each kind of work is a department of the office. The percentage is the department's share of all those tool calls. `server room/terminal 61%` means 61% of the tool calls ran terminal commands.

| Department | Kind of work | What counts |
| --- | --- | --- |
| server room | terminal | terminal commands (`Bash`, `Monitor`…) |
| QA lab | tests | terminal commands that run tests (`npm test`, `pytest`, `node --test`…) |
| library | reading | reading code (`Read`, `Grep`, `Glob`…) |
| typing pool | coding | writing code (`Edit`, `Write`…) |
| internet café | web | browsing the web (`WebFetch`, `WebSearch`, browser tools) |
| gadget shop | other tools | the other MCP tools and anything else |
| whiteboard | planning | planning (todo lists, plan mode, skills) |
| phone booth | talking to you | questions and messages to you |
| management | delegating | handing work to helpers (subagents, workflows) |
| art studio | design | design tools (artifacts, image and Figma tools) |

The text says each department with its kind of work (`what they did (share of 106k tool calls): server room/terminal 61% · QA lab/tests 15% · …`), and the `work` view adds a chart with named columns and this legend. The pixel art writes the same words under each room.

## The text version (the backup)

The full text version of every view is always there, in case the drawing cannot be shown:

- **In the chat** Claude always puts the text office in its reply, in a code block after the drawing, or on its own when the drawing cannot be shown.
- **The live pane** in a terminal, which cannot draw an SVG, always draws the text.
- **In a terminal** `node plugin/scripts/office.mjs` prints it in color, and `--watch` animates it.

```text
THE OFFICE · live · Mon 26 Oct · 01:40 · night shift    ·  ·     ·  (
10 desks █████▒?░░░ 5 working · 1 in a meeting · 1 hand up · 2 on break · 1 done
                    +2 interns

── the floor · room by room, desk by desk ──────────────────────────────────────
• island-tour-3d  ███?░░  3 working · 1 hand up · 1 on break · 1 done
    ▄▄▄z Fresques d'Hélène et Apo…  dozing at the desk                 idle 1h32
    ▛█▜? Wizard's cape shoulder p…  asks: Which cape anchor?         hand up 25m
    ▛█▜c Lava Cavern camera posit…  on break                            idle 37m
    ▛▛█  Playtest notes and diffi…  test Run difficulty curve tests   shift 2h35
    ▛▛█  Deploy previews and asse…  browse app.netlify.com            shift 2h29
    ▛▛█  Coconut drum rhythm puzz…  edit rhythm-drums.js              shift 1h37
• glyph-atlas-w…  ▒░      1 in a meeting · 1 on break
    ▛█▜c Atlas glyph edge cleanup   on break                            idle 33m
    ▄▛█▜ Final arcade world design  meeting arcade-finale-brief       shift 1h41
• md2epub         █       1 working
    ▛▛█  Footnote links in EPUB 3   $ Validate the sample book wit…   shift 1h36
• theoffice-age…  █ii     1 working · 2 interns
    ▛▛█  Clawd desk sprites in pi…  read office-notes.… · 2 interns   shift 1h32
  meeting room            1 running · 3 in the room
    ✓✓✓✓✓ooo·    arcade-finale-brief  5/9 done · 3 running · 1 to go  design: a…

lights off: harborledger · webgl-swatch-demos · csv-batch-importer · +28 more
coat rack ─┼─ gizmo3d "Exporter cleanup" left 9m ago
what they did: server room 39% · typing pool 14% · library 13% +7 more
▛▛█ working  ▄▛█▜ waiting on helpers  ▛█▜? hand up  ▛█▜✓ done  ▄▄▄z dozing
```

<sub>The `live` view at 80 columns, on the sample facts in `test/fixtures/` (made-up projects). In a terminal it is in color, with every Clawd in Claude orange.</sub>

In the text, every view is laid out like Today's timesheet. On the live floor each room has one row, its headcount strip one cell per desk (`█` working, `▒` waiting, `?` hand up, `!` an error, `■` stopped, `░` done or on a break, an `i` per intern), and each desk one line under it: its figure, the session's title, what it is doing and how long. A Clawd is `▛▛█` at work, `█▜▜°` thinking, `▄▛█▜` waiting on its helpers, `▛█▜?` with a hand up, `▛█▜✓` done, `▛█▜■` stopped, `▛█▜!` on an error, `▛█▜c` on a break and `▄▄▄z` dozing; a long floor folds a room's quiet desks into one `+N more` line. Today, the week and the month are the same timesheet: one row per room with who is in now, the range as a strip (hour by hour today, day by day over a week or a month), its agent-time, interns and ships, and under it what was on its desk and the last thing it shipped. The month ends with its crew: a row per AI, busiest first, its agents (its sessions), its agent-time with a bar and its share, then all of them (the week and today name the crew on one `crew:` line). The legend names an error and a stop only when a desk shows one. The other characters have heads of their own (`▐>▌` Dex, `▐*▌` Gem, `▐│▌` Caret, `▐(▌` Mooni, `▐/▌` Rok) on the same body, each in its own color.

## Install

In a Claude Code terminal session:

```
/plugin install theoffice --marketplace Makio64/theoffice-agents
```

From a shell:

```bash
claude plugin install theoffice --marketplace Makio64/theoffice-agents
```

Either adds the `makio64` marketplace and installs `theoffice@makio64` in one step (Claude Code 2.1.275 or newer).

In the Claude desktop app, a `/plugin` command typed in the chat only opens **Settings → Plugins**: it installs nothing there. Paste this into the chat instead: Claude reads the steps in [install.md](https://theoffice.makio.io/install.md) (the site's `site/install.md`), runs the install, with the desktop app's own Claude Code when `claude` isn't on your `PATH`, and checks Node:

```text
Install The Office for me by following https://theoffice.makio.io/install.md
```

Or by hand: click **+** next to the prompt box, then **Plugins**, **Add**, **Add marketplace** with `Makio64/theoffice-agents`. The Discover page shows Anthropic's picks, so search **office** in the plugins, open **The Office** and switch it on.

From a local clone, add the folder itself as the marketplace: `claude plugin marketplace add /path/to/theoffice-agents`, then install `theoffice@makio64` as above. Edits to the folder reach a session after `/reload-plugins`.

Then, in a new session, type `/theoffice`.

You need Node.js 24 or newer and Claude Code 2.1.308 or newer for the pane. There are no dependencies.

### Checking for updates

In Claude Code, The Office shows **⬆ Update to …** above the prompt and over the pane when a newer version is out. Press it to install that version with Claude Code's own commands, then press **↻ Start …** to use it in the session you are in. New sessions have it already. `/theoffice update` does the install from the prompt.

To find out, the pane asks `theoffice.makio.io` for the newest version number once a day for the whole computer, and once more when a new version first runs. The request carries nothing about you or your agents. Set `THEOFFICE_NO_UPDATE_CHECK=1` to turn it off. It also stays off when Claude Code's `DISABLE_UPDATES` or `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` is set.

Claude Code can also install new versions by itself. In a terminal session, type `/plugin`, open **Marketplaces**, pick **makio64** and turn on auto-update. It is off by default for every marketplace outside Anthropic's.

For the other hosts, from a checkout, run `node plugin/scripts/office.mjs update --check`. From a plugin folder, run `node scripts/office.mjs update --check`. Add `--json` for machine-readable output. On macOS you can also choose **Check for Updates…** in the menu bar.

These checks fetch release metadata over HTTPS and compare versions locally. They send no agent activity and install nothing. The menu bar's automatic checks are off by default. You can turn them on or off with **Check for Updates Automatically** in the macOS menu.

To update the Claude Code plugin by hand, run both commands in a shell, then restart Claude Code or start a new desktop session.

```bash
claude plugin marketplace update makio64
claude plugin update theoffice@makio64
```

For a plugin built from source, update your checkout, rebuild the package and install it again in your host. If you installed the menu bar app at login, quit it and rerun `npm run tray -- --install-login`.

### Cursor, Antigravity, and Codex

The portable plugin gives Cursor, Antigravity and Codex the same local MCP tools. [Preview the dashboard in a narrow panel with sample activity](images/office-panel.png). Use the short `theoffice` skill to open the dashboard, or `office` for facts and chat views. Claude Code has its own `/theoffice` command and pane.

| Host | Where to open The Office | Quick headcount |
| --- | --- | --- |
| Claude Code | Native pane with `/theoffice` | Claude Code status line |
| Cursor | MCP App in chat, or sidebar and editor tab with the [editor extension](#editor-pane-for-cursor-and-antigravity) | `office_status`, editor status bar or `cursor-agent` status line |
| Antigravity App | Side panel beside chat or full page under Plugins | `office_status` or the `agy` status line |
| Codex desktop | Thread tab, sidebar page or in-app browser | `office_status` |
| Codex CLI and Antigravity CLI | Local browser link or text in the terminal | `office_status` |
| VS Code, Windsurf | Sidebar or editor tab with the editor extension | Editor status bar |

Build the portable plugin from the repository root with Node.js 24 or newer.

```bash
npm run package:plugin
```

Keep `dist/theoffice-plugin/` together. It includes the shared skills, renderers, launcher and two configuration files, `mcp.json` and `mcp_config.json`, for hosts that discover the server in different ways. Both files point to the same launcher.

The standard build runs with Node alone. On macOS, you can first run `npm run build:history-reader` to include [optional native helpers](../native/README.md) built for that Mac. This step requires Rust, Cargo and a static Zstandard library. The helpers can serve the dashboard, respond to MCP requests and read history.

- **`open_office`** opens the interactive dashboard. Ask for “Show me last month in The Office” or call the tool with `{"view":"month","back":1}`. If the host cannot display the app, open the returned private link on the same computer. Each host maintains its own lightweight MCP connection. All connections share the same local dashboard. Closing a chat leaves it available for other clients.
- **`office_status`** takes no arguments. Ask “How many agents need my input?” to get the current counts without opening a page or scanning history. The response includes totals and counts by agent type. Antigravity and Gemini share the `gemini` group. A desk asking you for input counts separately from one waiting on other agents. The response omits project names and session titles.

For **Cursor**, copy the built folder's contents into `~/.cursor/plugins/local/theoffice/`, then reload Cursor. Use a real directory: Cursor skips external symlinks in that local plugin directory. Its native manifest uses `${CURSOR_PLUGIN_ROOT}` for the local MCP server; the portable `${PLUGIN_ROOT}` form is for other hosts. Ask for `/theoffice`, or use the editor extension's Office button. See [Cursor plugins](https://cursor.com/docs/plugins) and [Cursor MCP Apps](https://cursor.com/docs/mcp).

For **Antigravity**, install the default package and start a new session.

```bash
agy plugin install ./dist/theoffice-plugin
```

Ask for `/theoffice` to open the side panel, or pick **The Office** under **Plugins** in the left sidebar for a full page. The plugin declares both views through [Antigravity MCP Apps](https://antigravity.google/docs/mcp-apps/). The CLI can show the text response and local link. The default package needs no sidecar settings.

**Switching from the 1.x sidecar.** Both packages use the same plugin name, so installing one replaces the other. If you used `configure.mjs enable` and want to undo that setting, run `node integrations/antigravity/configure.mjs restore` from the checkout before installing the default package. This restores the previous Office sidecar setting from its backup. Reopen Antigravity after switching packages.

For an older Antigravity App that requires a managed sidecar, run `npm run package:sidecar`. This builds a separate package in `dist/theoffice-sidecar/`. Follow the [Antigravity setup instructions](../integrations/antigravity/README.md) for that version.

For **Codex**, add the built folder as a local marketplace and install the plugin.

```bash
codex plugin marketplace add ./dist/theoffice-plugin
codex plugin add theoffice@makio64
```

Start a new chat and ask for `$theoffice` or `$office`. The plugin registers a thread tab and a global page with Codex desktop, and requests fullscreen when supported. A link such as `codex://plugins/theoffice@makio64/app/open_office?path=%2F%3Fview%3Dmonth` selects the Month tab. If the app view is unavailable, use the local link in the in-app browser. See [OpenAI plugin packaging](https://developers.openai.com/plugins/build/plugins) and [conversation panels](https://developers.openai.com/plugins/build/extensions).

### A status line in any CLI

`plugin/scripts/statusline.mjs` prints the headcount Claude Code's pane keeps in its status line, `🏢 1 hand up · 5 working · 2 interns`, for any CLI that runs a command for its own. It never collects: it reads the answer the collector shared in the cache folder, in about 40 ms, and when that answer is more than a minute old it starts one refresh in the background and prints what it has. `--width N` sets the columns, `--ascii` keeps to 7-bit characters, and `--json` prints the counts for a host that styles its own item.

For **Cursor's CLI** (`cursor-agent`), in `~/.cursor/cli-config.json`:

```json
{ "statusLine": { "type": "command", "command": "node /absolute/path/to/theoffice/scripts/statusline.mjs --width 60", "updateIntervalMs": 5000 } }
```

For **Antigravity's CLI** (`agy`), in `~/.gemini/antigravity-cli/settings.json`, under its own line ([its status line](https://antigravity.google/docs/cli/statusline)):

```json
{ "statusLine": { "command": "node /absolute/path/to/theoffice/scripts/statusline.mjs --width 60", "stack_with_default": true } }
```

Use the folder the plugin was installed to (for Antigravity, `~/.gemini/config/plugins/theoffice`) or this checkout's `plugin/` folder.

### Live dashboard in any host

```bash
npm run dashboard
```

This opens the Claude desktop pane in a browser page: the same pixel-art console on top (the six tabs, Quiet and Zoom, the ◀ ▶ strip that pages through the past, the Timelapse's ranges and the Month's export row, drawn by the pane's own modules), the same card drawing under it, and the same keys. The server pushes a nudge to the page when your agents' files move (a hand going up shows within two seconds), and the page redraws only when the drawing changed; with no stream it falls back to asking every five seconds while visible. The Timelapse's Export opens the replay's player (scrubber, speed, GIF/video/SVG); Month exports its calendar, directory, whole picture, or statistics. The server listens only on `127.0.0.1` and its URL contains a random access token. Nothing is uploaded.

The menu bar, browser, Codex and Antigravity share one local dashboard for your account. **Pause view** disconnects just that browser tab. Other views and menu bar alerts keep working. **Resume view** reconnects the tab. The Live floor responds to file changes while the current period charts can reuse up to 30 seconds of data.

On first launch, the Node dashboard can show clickable Live desks while it reads the week's history. The totals fill in automatically. On the native dashboard, opening **Timelapse** starts a local Node reader for the selected range. The first replay of a large archive can take a moment. You can switch back to Live while it loads.

For a separate dashboard, specify an explicit port (`--port 0` chooses a free port). In that window, **Stop server** stops activity tracking in every tab and clears the dashboard’s cached drawings. **Restart server** brings the same view back and reconnects the other tabs. The local server keeps the restart button available for up to 30 minutes after you stop, or less if you set a shorter idle timeout. Once that window expires, open The Office again. Ctrl+C in the foreground terminal shuts it down immediately.

In Claude Code in a terminal, `/theoffice` opens The Office this way instead of a pane (optionally on a tab: `/theoffice month`), as does **🏢 Open The Office** above the prompt; there is no text pane to fall back to. `/theoffice browser` opens it from the desktop app too.

An agent can launch it without holding a terminal open:

```bash
node plugin/scripts/dashboard.mjs --open --detach --reuse
```

Local launches share a server by default. The first launch sets its idle timeout. It shuts down after 30 minutes without a client unless you specify `--idle <minutes>` (`0` keeps it running). The menu bar counts as a client even with its window closed. The tablet Frame keeps its own listener. Open a requested view directly with `--view month --back 1`, `--view timelapse --range yesterday`, `--view live --quiet`, or `--zoom`. Inside the page, keys **1–6** select views, **p/n/c** page through the past, **q** toggles Quiet labels, **z** Zoom, **y/w/m** pick the replay's range, **e** opens Export and **b** goes back. The last selection is remembered locally; explicit launch flags take precedence.

### At the shared desks

The **Live** floor groups each project's desks around a continuous oak worktop. The view outside follows the local hour. When a helper joins, its parent raises an arm and tosses a sealed envelope, which the helper catches on its head with a hop. When a step of a running workflow is completed, someone in the meeting tosses a green card onto the corner of the whiteboard and the whole table hops. Two agents on overlapping breaks knock their mugs together and send up a little heart. The cat visits a working desk, draws the neighbors' eyes and curls up on the monitor.

The dashboard plays current activity on first open, then remembers which interactions it has shown. In the Claude desktop app, the envelope flies only for a helper who has just joined. Changing width, Zoom, Quiet or the decorations keeps that history. A busy screen gives the cat a reason to visit again. The dashboard and frame respect the system's reduced motion setting.

**Office style** on the local Live dashboard remembers your choice. **Auto season** puts up Christmas lights from December 1 through 26 and brings out New Year's fireworks from December 27 through January 1, using local dates. The tree lights twinkle, the snowman waves and presents pile up under the tree in both styles. Look for them beside the desks or in the empty kitchen. When the office is full, they move to the lobby windows. A spare window gets a fireplace, a wreath and stockings. Pick **Classic**, **Christmas** or **New Year’s Eve** to override the calendar.

### Your Agent Recap

In January, Recap opens on the year that just ended.

In the Claude desktop app, **Recap** tells the year in the pane, under a row of its own: **Previous** and **Next** turn the cards, and the years next to them change the year. The arrows beside the picture turn the cards too, and a numbered floor under it goes straight to its card. Once you've clicked the recap, the left and right arrow keys, **Home** and **End** work as in the browser. Move over a card or click it to play with it. The guesses, the posters and **Stats & notes** are in the browser's recap only. A terminal, VS Code and mobile open that one.

If you're using the native dashboard in an embedded panel, choose **Open in Browser** from the menu bar or run `npm run dashboard` in the project folder to access Recap.

Open **Your Agent Recap** above the Live floor in the local dashboard. While your history is read, the cast carries the year into the building and its windows light up. The camera then climbs to the roof for the first card, and a lift takes you from floor to floor. The arrows at the top change calendar years. Swipe, use the left and right arrow keys, or press a numbered floor to turn cards. **Home** and **End** go to the first and last.

Two cards ask you to guess first, and the credits keep your score. Three others drop in as a poster, which leaves by itself or when you tap it. Every picture answers a tap or a drag: throw a party on a project's floor, wind the longest prompt back up, play the months like a piano. The hand key and the space bar do the same without a pointer. **Stats & notes** gives the figures behind each card.

**Share** makes a video of **This card** or of the **Whole year**. The year's film lasts about 20 seconds, with music: your biggest counts, your best cards one floor after the other, and the roof as the year turns. It starts a post with your year's figures in it. A card's film shows the card as you open it: eight seconds, 1056 × 1320 (4:5, the tall shape of a feed), with the site's address under it and a few words made from that card's figures. **Post on X** and **Post on LinkedIn** save the video and open a new post with the words in it: add the video and it is ready. **Share…** hands the video to your apps where the browser allows it. **Save video** and **Save PNG** keep the card on this device. A browser that cannot make videos shares the picture instead. Projects are numbered instead of named until you untick **Hide names** (in the pane, press **Project names**), and the words never name one. In the pane, the video is made by the Chrome, Edge, Brave or Chromium on your computer, without a window; with none of them, the recap opens in your browser instead. Nothing is sent until you post it yourself.

- **Agents and projects** rank by active agent time. Each agent's percentage uses the year's total agent time, including helpers. Two agents working for an hour together add two agent-hours.
- **Your top genres** turns each kind of work into a kind of game: coding is a platformer, delegating a strategy game. The percentage is that work's share of all tool calls, and the score on the machine is its number of calls. Pick a genre to put its game on.
- **Teams** are projects with at least two agent types or a helper. A shared day means multiple sessions worked on that project on the same local date. They may have worked at different times.
- **The extended cut** measures the longest recorded user prompt in characters. It gives the date, agent and number of prompts measured. The recap omits prompt text. **The long solo** ranks main sessions by active time within the year, with idle gaps capped.
- **Your busiest day** is the local date with the most agent time. Everyone who worked it is in the room: main sessions at the front desks, helpers in the rows behind. Slide over the hours to see who was in at each one. Agents working side by side add up, so a day can hold more than 24 hours. A room this size seats about 800, and a sign counts anyone who doesn't fit.
- **The lights stayed on** has a window for every day of the year. A day with more agent time glows brighter, and your longest run of days is strung with lights. **Your office type** is one of twelve, picked by the strongest trait of the year, such as work after dark, long sessions, helpers or tests. The badge lists the three strongest with their figures.
- **Rhythm and credits** cover monthly activity, streaks, busiest day and hour, sessions, helpers, edits and commits where available. The cards adapt to the records available on this computer.

The pictures are the charts. A tower is as tall as its agent's share or its month's hours, a project's floor is lit as far as its hours reach, and a genre's bar shows its tool calls. Each is drawn to scale against the largest on its card. What the cast says beside them is worked out from the same totals.

Opening the recap starts a local history scan. A large archive can show **Partial** while older files are counted, with a strip above the cards saying how many are left. You can keep turning cards. If the scan pauses, **Continue** resumes it. Partial exports are marked as such. A year with no activity finds the office closed for the night. If a read fails, the power goes out until you press **Retry**. With reduced motion on, every card opens as a still picture. The local cache keeps a separate index of numeric summaries with hashed keys for later reads. The read-only network frame cannot open the recap.

### Find a conversation on the Live floor

Expand **Conversations** above the floor in the local dashboard, MCP panel or macOS window. Each project lists its parent conversations. Expand or fold the helpers beside a parent to follow a single branch. The list uses the project's resolved folder, so two repositories with the same name stay separate. It also includes live conversations that don't fit on the floor.

Projects and conversations that need your input come first. A raised hand on a folded row includes requests from its helpers. The list follows Codex parent threads and Antigravity's local helper records when both conversations are present. If a link is missing, an active Antigravity conversation keeps its own row. The list updates with the floor and makes no extra network requests.

### Open a conversation from Live on macOS

Click the character or label on a Codex or Antigravity App desk in the local dashboard, menu bar window or MCP panel. Tab and Return or Space work too, including in Quiet and Zoom. A hover hint identifies the destination. Tablet links, exported drawings, the Gemini CLI and Antigravity CLI or IDE sessions have no desktop actions.

Codex opens the thread by ID. For Antigravity, keep the conversation visible in the sidebar. The Office brings the app forward and uses macOS Accessibility to select the sidebar link with that conversation ID. If prompted by the dashboard, allow the app running The Office under **System Settings → Privacy & Security → Accessibility**. If the project is collapsed, expand it and retry. The Office never selects a chat by title or types into it.

The dashboard sends a random handle for each supported desk. Only the local server maps that handle to an app and conversation. It accepts a click through a same-origin request with the dashboard token. A network display cannot use these actions or subscribe to alerts.

### macOS menu bar and desktop window

Run `npm run tray` from this checkout with Node.js 24+ and the Xcode Command Line Tools. You can close the terminal after launch. The pixel robot shows the number of agents waiting for you, raises a hand while anyone needs input and waves briefly when the count changes. Choose **Show Conversations** in its menu to go straight to the expanded list. Hiding, minimizing or closing the window releases its page. The app leaves any running tablet server alone.

Use `npm run tray -- --menu-only` to start the counter without loading the dashboard. Select **Notify When Agents Need Me** in that menu and allow macOS notifications. The Office quietly records existing hands, then sends one banner when a desk starts asking for input. It clears the banner when the hand comes down. A completed task, an error or an agent waiting on a helper stays quiet. Alerts depend on the agent recording the request in its local activity files. Click a banner to open its supported conversation or return to the grouped list.

To keep the counter in your menu bar across logins, quit The Office and run `npm run tray -- --install-login`. This builds and locally signs a copy in `~/Applications`. Add `--enable-notifications` to request notification permission during setup. The login item starts just the counter. You can disable alerts from its menu or run `npm run tray -- --remove-login` to disable automatic startup.

Alerts are off by default. The counter works without notification permission. Both use one local event stream and the existing file watcher while the window is hidden. Most Codex and Antigravity changes need only a short read from the changed transcript. The hidden tray never renders a dashboard or asks Git for history. See the [macOS viewer guide](../integrations/macos/README.md).

### Tablets and second screens

On the computer running the agents, run `npm run frame` to start a background server. Scan the QR code on a tablet connected to the same trusted Wi-Fi. Anyone who has the link and can reach the computer can see project names, session titles and activity. HTTP sends the token and drawing unencrypted. Keep the link and QR code private.

- **iPad** — In Safari choose **Share → View More → Add to Home Screen**, enable **Open as Web App** if offered, then tap **Add**. See [Apple’s iPad instructions](https://support.apple.com/en-ca/guide/ipad/ipad8f1f7a29/ipados).
- **Android tablet** — In Chrome choose **More → Install and create shortcut → Create shortcut**, then **Add**. See [Chrome’s shortcut instructions](https://support.google.com/chrome/answer/15085120?co=GENIE.Platform%3DAndroid&hl=en).

The shortcut loads a live page from the computer, which must stay awake and reachable. A plain HTTP address on another device lacks the [secure origin required for standard PWA installation](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable#https_localhost_or_loopback_are_required).

Tap for controls or swipe between Live, Today, Week, Month and What they did. The tablet animates the drawing locally. The computer sends a signal when activity changes and the page fetches an updated drawing. In Live, automatic drawing changes are spaced at least 30 seconds apart. The frame link excludes past pages, replay, exports and server controls.

| From the repository root | Result |
| --- | --- |
| `npm run frame -- --view week --rotate 5` | Start on Week and cycle through views every five minutes |
| `node plugin/scripts/dashboard.mjs --frame --status` | Check the server and show its current addresses |
| `node plugin/scripts/dashboard.mjs --frame --stop` | Stop sharing and keep the link for next time |
| `npm run frame -- --new-link` | Replace the link and invalidate existing shortcuts |

### Arduino and e-paper

Run `npm run canvas` for a local browser preview. Open the printed URL and reload it to refresh the image. For an M5Stack CoreInk on trusted Wi-Fi, stop the preview with Ctrl+C and run `npm run canvas -- --lan`. Keep this command running. The [CoreInk guide](../integrations/coreink/README.md) covers the Arduino sketch, Wi-Fi setup and how to replace the device link.

The computer draws a 200 × 200 monochrome image of 5,000 bytes. The board receives agent types, states and counts only. It shows up to twelve desks and counts everyone. **ASK** means an agent needs your input. **WAIT** means it is waiting for helpers. The board checks again after one minute when the image changes, or five minutes when it stays the same. Brief changes can be missed. The device has its own unencrypted HTTP link, separate from the tablet and dashboard.

![Sample CoreInk screen showing five busy desks, one asking for input, one waiting and three idle](images/coreink.png)

### Editor pane for Cursor and Antigravity

Build the installable VS Code extension:

```bash
npm run package:editor
```

The build uses a pinned version of VSCE through npm and writes `dist/theoffice-<version>.vsix`. In Cursor, VS Code, Windsurf, or a compatible Antigravity IDE build, choose **Extensions: Install from VSIX…**, select that file, then use the **Office** status button, activity-bar entry, or **The Office: Open Live Pane** command. The status button is the headcount, `5 working · 1 hand up`, read every 20 seconds while the window has the focus and lit as a warning while an agent needs you; **The Office › Status Bar Headcount** turns it back into a plain button. **The Office: Open in Editor** gives it a full editor tab; **The Office: Restart** restarts the local server. Surfaces share one process, retain their state while hidden, and pause background refresh; closing the last surface stops the process. Node.js 24 or newer must be available to the editor; **The Office › Node Path** accepts an absolute executable path. The extension reads agents on the local computer, including when editing a remote workspace. It also accepts native links such as `cursor://Makio64.theoffice/open?view=month&back=1`.

## Use

In Claude Code, `/theoffice` is the one command:

| Command | What you get |
| --- | --- |
| `/theoffice` | Opens or closes The Office: a live, animated pixel-art pane beside the chat, with tabs, on the tab you picked last |
| `/theoffice today` | Opens it on the Today tab (or `live`, `week`, `month`, `work`, `timelapse`; `office` also opens Live) |
| `/theoffice close` | Closes it |

Claude can also draw the office in the chat, through the plugin's skill, which has no command of its own. Ask in your own words ("what are my agents doing?", "show me this week's office tower", "the office as a page for the game project") and Claude picks the view:

| View | What you get in the chat |
| --- | --- |
| `all` (the default) | The live building in pixel art, then the live floor, this week's timesheet, what they did and the awards as text |
| `live` | Only the live floor: room by room, a line per desk, and the meeting room |
| `today` | Today's timesheet, hour by hour, for each project |
| `week` | The tower for the last 7 days; as text, the timesheet day by day |
| `month` | A wall calendar, the building directory, the crew (agents and agent-time per AI) and the departments for last month and this one so far (on 3 November: from 1 October); as text, the timesheet day by day and the crew as a table |
| `month --back 1` | Last calendar month, on the same wall calendar (`--back N` goes N months back, with no limit; `week --back N` N weeks) |
| `work` | What they did this week: the departments chart, the interns and models, and what each department counts |
| `timelapse` | Yesterday, this week (the default) or this month replayed: `timelapse yesterday`, `timelapse month`. As text, one strip per project across the range (`2h a column`), shaded by how many desks were at work at once, with rows for all of them, the interns, the meetings and the commits; `--watch` plays it in a terminal |
| `--project game` | Only the projects whose name contains `game` |
| `--html` | A self-contained page, saved to the current folder: every pixel-art drawing of the view, each followed by its text. `all` and `week` give the live floor, the week tower and what they did; `today` the live floor and today's time clock; `month` the live floor, the wall calendar and what they did (`--html FILE.html` picks the name; it never replaces a file that is not one of its own pages) |

Each view comes twice: first its pixel art, then the text office in a code block, the backup. The skill runs the script a second time with `--pixel`, which writes the drawing to `pixel/office-<view>.svg` in the cache folder (below) and prints its path. Claude shows you that file first when it has a tool for showing files (`SendUserFile` in the desktop app), then always writes the text office; with no such tool you get the text and the drawing's path.

You can also run the script yourself. In a real terminal it's in color, and `--watch` animates it (Clawds typing and talking, monitors flickering, steam over the mugs):

```bash
node plugin/scripts/office.mjs live --watch
```

```bash
node plugin/scripts/office.mjs week --json
```

```bash
node plugin/scripts/office.mjs month --pixel
```

```bash
node plugin/scripts/office.mjs timelapse week --export --open
```

`--export` saves the timelapse twice in the cache folder's `pixel/` folder, as `timelapse-<range>.html` (its page: the replay with play, pause, a scrubber and speeds, and **Save GIF**, **Save video** and **Save SVG**) and `timelapse-<range>.svg`, and prints both paths; `--open` also opens the page in your browser. The page needs no network: the GIF is encoded and the video recorded (WebM, or MP4 where the browser records only that) in the page itself. `timelapse --html` saves the same page to the current folder.

```bash
node plugin/scripts/office.mjs month --back 1 --export calendar --as png --open
```

`month --export <part> --as <format>` keeps one part of the month (of now, or `--back N` months back) in the same `pixel/` folder and prints its path: `calendar` (the wall calendar room), `directory` (the building directory room), `whole` (the whole drawing) or `stats`. A drawing goes `--as png` (the default), `gif`, `video` or `svg`; the stats `--as html` (the default: a page of the month's totals, what stood out, the crew, the projects and every day, under its drawing), `csv` (a row per day, a column per project's agent-hours, a row of totals) or `json` (all of it). An SVG, the stats page, the CSV and the JSON are written as they are, named after the month (`month-2026-10-calendar.svg`, or `month-2026-10-01-to-2026-11-03-stats.csv` for last month and this one so far). A PNG, a GIF or a video needs a browser to draw it, so it is a page (`month-2026-10-calendar.html`) that makes it as it loads and saves it to your browser's downloads, with buttons for the other three: the PNG pixel-sharp at a whole scale at least 1600 px wide, the GIF and the video a 6-second loop of the drawing's own motion (the falling leaves, the lamps, Clawd at the calendar). `--open` opens a page in your browser and shows any other file in its folder. `--stdin` draws the facts given on standard input (the pane's) instead of reading them.

Flags: `--width N`, `--back N` (today, the week or the month N pages back, with no limit: a day, a Monday-to-Sunday week, a calendar month), `--ascii` (pure 7-bit characters), `--no-color`, `--project NAME`, `--agents claude,codex` (read only these agents: `claude`, `codex`, `gemini`, `cursor`, `kimi`, `grok`), `--claude-only`, `--pixel` (writes the view's pixel art to `<cache folder>/pixel/office-<view>.svg` and prints only its path), `--svg` (prints that SVG instead), `--html [file]`, `--json`, `--no-git`, `--no-novi`, `--no-cache`. Clawd's orange needs a 256-color terminal; on a plain `xterm`, `linux` or `screen` terminal the office keeps to 16 colors.

## The live pane (desktop app)

The plugin also ships a desktop **mod**, `plugin/hooks/register.tsx`, built on Claude Code's function-hooks API:

- `/theoffice` opens and closes a pane named **The Office**. `/theoffice open` and `/theoffice close` do only that. A tab's name (`live` or `office`, `today`, `week`, `month`, `work`, `timelapse`) opens it on that tab, or brings it forward there, and never closes it. A word it does not know only gets a usage line.
- While the pane is not on screen, the band above the prompt holds an **🏢 Open The Office** button: a click opens the pane, or brings it forward from behind another tab, as `/theoffice open` does. It gives way while the pane is on screen and while Claude asks you a question there, and its `[-]` collapses it. The desktop app and a terminal draw that band; VS Code and mobile do not.
- A row of tabs picks what the pane draws. Each tab has a hotkey digit while the pane has the focus (in the desktop app the keys show no badge for it), and the pane remembers your pick for the next session:

  | Tab | Key | Draws |
  | --- | --- | --- |
  | Live | 1 | The live building: who is at a desk right now, floor by floor, and what they did this week in its basement (the default) |
  | Today | 2 | Today's time clock and timesheets |
  | Week | 3 | This week's tower |
  | Month | 4 | The wall calendar and the building directory |
  | What they did | 5 | The departments: share of tool calls by kind of work |
  | Timelapse | 6 | Yesterday, this week or this month replayed on a loop |

- On the Live tab, **Quiet** (`q`) takes the words off the floors: the rooms' and the departments' nameplates, the headcount strips, the floor numbers, the meeting room's whiteboards (`5/9 done`), each department's share and calls (`39% · 20k calls`) and the commits line's name stay; the building's bar, the desks', the tables' and the kitchen's tags, the departments' kinds of work and the scoreboards go, and a row of desks shrinks to a plain floor. The sign keeps one line, the desks and what needs you. A desk that needs you, with a hand up, an error or a turn you stopped, keeps its two lines; rest the pointer on any other desk, a meeting room's table or an agent in the kitchen and a small card shows its session's title, what it is doing (`edit cape.js`), its branch and its interns. The cards are part of the drawing, so they show in the desktop app's pane, which draws no tooltips. Press it again for the tags. It is off until you press it, and the pane remembers it like the tab. In the desktop app it is the key beside Zoom at the right end of the menu, lit while on; on the other tabs its place stays empty, so the tabs never move. A terminal draws the text office, with every word, and has no Quiet.
- On every tab, **Zoom** (`z`) draws the pixel art bigger: each art pixel 2.5 CSS px instead of 2, so the words and the figures are a quarter bigger, fewer desks fit a row and the building grows taller. Press it again for the usual size. It is off until you press it, and the pane remembers it like the tab. In the desktop app it is the key at the right edge of the menu, lit while on. A terminal draws the text office and has no Zoom.

- In the desktop app, VS Code and on mobile each tab is the animated pixel-art drawing, right under the tabs, one even gap apart on every tab. The drawing is a card: its own sky and ground inside rounded corners with a thin light edge, so it ends cleanly inside the pane's margins, whatever your theme.
- In the desktop app the whole menu is pixel art: the tabs are keys on the same riveted console as the strip that pages them, flush on top of it, the picked one lit, each with a pixel icon and its name. As the pane narrows the names shorten, the icons go, then the names give way to the icons, the picked tab keeping its name longest. On the Timelapse the ranges and Export are the console's second row; on the Month, the row that asks what to export hangs under the strip as a third. VS Code and mobile draw the tabs as buttons.
- A press of a tab, of a range of the Timelapse or of a page of the past turns a page: a soft paper flip, always, and the pane's only sound. It was made with ElevenLabs ([sounds/README.md](../plugin/sounds/README.md)); on macOS it plays through Claude Code, and a terminal on Linux or Windows has no player.
- In a terminal, which cannot draw an SVG, each tab is always the colored block-glyph office of the same view. The Live tab shows the live office alone, as the drawing does (this week's tower is the Week tab), and a list of desks under 60 columns.
- Today and Month need facts of their own range, so the pane asks the collector for them only while that tab is on screen.
- **Month** opens on the calendar for last month and this month so far. The pane can show the week's counts immediately. With an empty cache, the collector reads a few short sessions while it looks for the rest. The pane checks for the first counts after 150 ms, then every half second. Days fill in as the collector reads sessions, and commits appear as Git reports back. A dash means the count is pending. The full report replaces these partial totals when the scan finishes. Exports use the completed report.
- The collector reads large batches of uncached sessions in parallel on machines with enough cores. It saves summaries locally for later visits. Reopening the pane can reuse a completed Month report from the last 30 seconds on the same calendar day. An older report from today can supply the first counts while the scan starts.
- **Today**, **Week**, **Month** and **What they did** page through the past, with no end to it, from one strip under the tabs: Today by days, Week and What they did by Monday-to-Sunday weeks (they share their page), Month by calendar months, so January 2026 is a page of its own. The Month as it runs now is last month and this one so far, so a month that just began still shows the whole one before it rather than a page of empty squares. In the desktop app the strip is pixel art: **◀** an older page, **▶** a newer one, an amber LED that names the page, a row of windows (the days of its week, the weeks of its month, the months of its year: click one to go there, the page on screen lit, the ones to come shuttered), **«** and **»** at its ends to leap a week of days, four weeks or a year of months, and **Now** back to the range as it runs now. Each click turns a page, however quick; the keys stay where they are from page to page, and as the pane narrows the windows go first, then the leaps. In a terminal, VS Code and on mobile the strip is three buttons around the page's name: **◀** (`p`), **▶** (`n`) and **Now** (`c`), the same hotkeys as in the desktop app. A page is read when you turn to it, one at a time, the newest press winning; while it is read the drawing on screen stays and the LED blinks, and a month far back can take a while the first time. Its days are over, so it is never read again by itself: the last few you read are drawn at once when you come back to them, and a page any session read in the last hour is taken as it is. A new session opens on now.
- A page from before your transcripts still says what was done. Claude Code deletes a session's transcript 30 days after it was last written (`cleanupPeriodDays` in `~/.claude/settings.json`, or in its managed settings, which win; sessions started in the desktop app are kept at any age, unless `desktopSessionCleanupPeriodDays` or the managed settings say how long). What the office read of a session before Claude Code's cleanup deleted it stays in its cache and counts on its pages as it did, with its agent-time, subagents, workflow runs and account: a session whose transcript went once it was older than Claude Code keeps the transcripts of where it ran, whatever the settings say later. A session deleted in the desktop app or by hand, younger than that or one the office never learnt the source of, goes for good, and so does a project folder removed by hand, but for what in it had aged as the cleanup takes it; while a settings file does not read, nothing is decided. A month the office never read has no agent-time to show: it counts the sessions Claude Code's former index (`sessions-index.json`, written until early 2026) still names, with no agent-time, and the commits written in it in every repo Claude Code was opened in (the projects of `~/.claude.json`); its calendar tints the days that had sessions or commits but no agent-time.
- The **Month** tab's strip ends in **⤓ Export** (`e`), past Now. It opens a row under the strip that asks what to export: **Calendar** (`a`, the wall calendar), **Directory** (`d`, the building directory), **Whole month** (`m`) or **Stats** (`s`); then how: **PNG** (`i`), **SVG** (`s`), **GIF** (`g`) or **Video** (`v`), or for the stats **Page** (`h`), **CSV** (`t`) or **JSON** (`j`), with **‹ Back** (`b`) to pick again and Export again to close it. It saves the page on screen, a month of the past or the last 30 days, from the very facts the tab draws, in the cache folder (`month --export`, above): a page opens in your browser (which makes a PNG, a GIF or a video and saves it to its downloads), any other file shows in its folder, and a toast says where it went; the file stays named under the strip while you stay on that page. One export at a time: while one runs the key blinks. In the desktop app the row is a deck of the same console, an amber LED asking the question; in a terminal, VS Code and on mobile the key and the row are buttons.
- The **Timelapse** tab has a row of its own under the tabs: **Yesterday** (`y`), **Week** (`w`) and **Month** (`m`) pick the range it replays (this week until you pick another; the pane remembers it), and **⤓ Export** (`e`) saves the range on screen as a page and an SVG in the cache folder and opens the page in your browser, where it saves as a GIF, a video or the SVG; a toast says where it went. The replay is read when you pick the tab or a range and is never refreshed by itself, so it plays to its end without a reload; press the range again for a fresh one. In a terminal it plays as the text strips, a playhead moving along them.
- The pane updates itself when something changes. While it is on screen it watches the files your sessions write (each live session's record and transcript, its subagent and workflow folders, the journal of each workflow still running, and the session file of every other agent at a desk) with a quick look every 1.5 s. A session starting, ending or changing status, an intern or a meeting runs the collector at once; a transcript that only grew runs it at most every 15 s, since what a busy desk is doing is redrawn once a minute at most and a hand going up moves the session's record, and another agent's session file, all there is to see of it, at most every 5 s (Today at most every 10 s, Month every 30 s). Once a minute it runs anyway, for commits and visitors. A session of another agent that starts is drawn within a minute or so.
- Every session on the machine shares one collector. A run leaves its answer in the cache folder (`shared/`), a session reads it from there when it is recent enough, and one that needs fresher facts waits for the run under way instead of starting its own. With the pane off screen, closed or behind another tab, a session watches nothing: its status line follows the shared answer, at most a minute old, or 10 s after a prompt or a turn in that session. Closing the pane also lets go of what it drew and of the facts of its tabs: a tab opened again fetches its own. It only reads: it lists `~/.claude/sessions` and checks file times, and never opens a `.key` file.
- The drawing is reloaded only when what it shows changes, so it blinks rarely. Its clocks run by themselves; durations say what they are at least: a desk at work to ten minutes (`1h30+`), the rest in a few steps (`10m+`, `1h+`, `3h+`); agent-time and tool calls move in steps (10 minutes, half hours, then whole hours); the now line and the sky move on the hour. What a busy agent is doing (its tool and file) and the counts and shares of what they did, which move with every tool call, are redrawn at most once a minute, while a desk arriving, leaving, raising its hand, finishing its turn, going on a break or a meeting moving on is drawn at once. An office where nothing happens is reloaded only when the hour turns or a desk's time crosses a step.
- What moves in the drawing moves on one shared beat, four times a second, and nothing in it keeps the browser busy between two beats. An open pane costs about a third of the CPU it did (the Office tab in Chrome: 34% of a core before, 12% now), so walkers and the train go in steps rather than glide. A very full office that would outgrow what a pane can draw gives up some of its blinks first. A Timelapse plays as it always did.
- A status line keeps a one-line headcount, such as `🏢 1 hand up · 5 working · 1 in a meeting · 2 on break · 1 done · 2 interns`. An error comes right after the hands up: both need you.

Function hooks are an early-access part of Claude Code, so the pane needs a recent build (2.1.308 or newer). Asking Claude for the office in the chat works everywhere.

## How it works

`plugin/scripts/office.mjs` collects facts, then draws them.

**Live.** The live view reads:

- `~/.claude/sessions/<pid>.json`: one file per running Claude Code process, with its status (busy or idle) and name. A running session is at its desk until its turn has been done for 15 minutes.
- The last 64 KB of each session's transcript: the tool being used right now, and whether it waits for an answer.
- Subagent transcripts touched in the last couple of minutes: these are the interns.
- Workflow journals that don't have a result file yet: these are the meetings.

**History.** The other views read:

- Every transcript under `~/.claude/projects/`, main sessions and subagents. Each project gets prompts, tool calls by kind, files edited, active minutes (gaps capped at 5 minutes) and tokens, bucketed by local day, and the active minutes by hour and by quarter of an hour, which the timelapse replays.
- Your own commits in each repo (`git log --branches --tags --author=<you>`).

Worktrees under `<repo>/.claude/worktrees/` and agent scratchpads count toward their repo.

**Cache.** Transcripts are append-only, so the collector keeps a byte offset per file and only reads what's new. The cache lives in `$THEOFFICE_CACHE_DIR` if you set it, else in the plugin's data folder when Claude Code provides one (`$CLAUDE_PLUGIN_DATA`, under `~/.claude/plugins/data/`), else in `~/.cache/theoffice/`. Its files are readable by you only. The last 9 days are kept apart from the older days, so the live view, today and the week never load the older ones; days past 63 are kept apart again, up to 400 (what Claude Code's cleanup deleted, for good: it is the only copy), so the month never loads them while a page of the past up to a year back is read from there in a second or two instead of from the transcripts; and git is asked again only when a repo's branches or tags moved. The first week view on a busy machine takes a few seconds (here, 4.7 GB of a week's transcripts: 10 to 15 s); the pane shows the live floor before it, in about a second, its basement and commits line saying they are still counting, and a repo's line stats come a run later. After that it takes about 0.1 s. A long read saves what it has as it goes, so a run stopped halfway leaves the next one less to read. In a new time zone only the last 9 days are read again, a matter of seconds: the older days stay as you lived them. A cache from before the timelapse has no quarters of an hour, so the first timelapse of yesterday reads yesterday's sessions again, once.

**Folders macOS guards.** The system can hold a read inside `~/Documents`, `~/Desktop` or `~/Downloads` for as long as its privacy prompt waits for an answer. The collector never waits on one: it reads a project's files there through a small process it can stop, and goes on. Until you answer, a linked worktree in such a folder counts as a project of its own, and that repo's new commits wait.

**Agent-time vs desk time.** *Agent-time* adds up every agent, subagents included, so ten interns working for an hour count as ten hours. That is why a day can show more than 24 agent-hours (`agent-h` in the columns). *At desks* counts only the main sessions.

**Other agents.** Every account of every agent (see [Accounts](#accounts)) is read the same way, into the same cache, and booked into the same projects: a session is a desk's worth of work, a subagent an intern's, and each project's agent-time is split by agent (`agents` in the facts). They read:

| Agent | Sessions | Live state |
| --- | --- | --- |
| Codex | `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl` (the last 62 days, or back to a page of the past), `archived_sessions/*.jsonl.zst` (zstd, read once; a page of the past skips those begun after it), titles from `session_index.jsonl` | a turn open (`task_started` with no `task_complete`), the call it waits on; subagent threads are interns |
| Gemini | Antigravity's `~/.gemini/antigravity{,-cli}/brain/<id>/.system_generated/logs/transcript.jsonl`, titles from `annotations/<id>.pbtxt`; the Gemini CLI's `~/.gemini/tmp/<project>/chats/session-*.json(l)` | the last step running, or a tool call with no answer yet |
| Cursor | `~/.cursor/projects/<project>/agent-transcripts/<id>/<id>.jsonl` and its `subagents/` | a turn not ended (`turn_ended`), the tool it called last |
| Kimi | kimi-code's `~/.kimi-code/sessions/` and the Kimi Work app's copy, the older kimi-cli's `~/.kimi/sessions/` | a prompt with no turn end, a tool call with no result |
| Grok | Grok Build's `~/.grok/sessions/<folder>/<id>/updates.jsonl` and `summary.json` | a tool call with no completed update, until `turn_completed` |

None of them keeps a record of a running process, so a session of theirs sits at its desk while its file was written in the last 30 minutes: working while a turn is open (stopped after 10 minutes without a write), done once it ended (stopped when Codex says the turn was aborted, an error when Antigravity says so), on the coat rack for 15 minutes after. Cursor writes no timestamps, so its agent-time is an estimate: the lines of a chunk are spread over the time it was written in, each worth 30 seconds at most.

If you use [novibenolife](https://novibenolife.com), the office asks it for the agents it has no reader of its own for (Aider, Amp, Cline, Goose…) with `novi <range> --facts --no-ingest`. They appear as visitors, little grey robots. Turn this off with `--no-novi`.

## Privacy

- **Read-only on your sessions.** The collector leaves your agents’ sessions, transcripts and settings unchanged. It reads the session files listed in [How it works](#how-it-works) and skips agent databases and credential files such as `auth.json`, OAuth tokens and `.key` files.
- **Local cache.** The Office keeps private activity summaries, which can include titles, edited file paths and commit subjects, even after transcripts are removed. The dashboard can index these summaries in its own SQLite file, `history-v1.sqlite`. Drawings and exports from `--pixel` and `--export` go in the cache’s `pixel/` folder. The collector uses `$THEOFFICE_CACHE_DIR` if set, then `$CLAUDE_PLUGIN_DATA` if supplied by Claude Code, otherwise `~/.cache/theoffice/`. The shared dashboard and Frame keep their connection details in `~/.cache/theoffice/` unless you set `$THEOFFICE_CACHE_DIR`.
- **Local by default.** The dashboard binds to loopback. The MCP host receives the local link and selected view from `open_office`, or aggregate counts from `office_status`. Chat exports share the requested content with your host. Only enable [Frame or Canvas sharing](#tablets-and-second-screens) on a trusted network. Each uses its own link and sends data over unencrypted HTTP. The Claude Code pane [asks for the newest version number](#checking-for-updates) once a day, which you can turn off.
- **Exports.** When you request an HTML export, `--html` creates a new file or updates one of its own earlier pages. The timelapse page and the month's export pages load nothing from the network (their own rules forbid it), and their PNG, GIF, video and SVG are made in your browser and saved where you say.
- **What gets shown.** The Office measures prompts without displaying their text. Pictures and exports can include session titles, project names, tool labels and commit subjects. The Office filters common secrets from titles. Review the result before sharing.

## Development

Run `npm ci` to install the locked development dependencies. Use `npm run build:release` to build both websites, two editor extensions and three portable plugin ZIPs. This command leaves the website in `dist/site/` and writes the five download filenames and SHA-256 checksums to `dist/releases.json`. The release ZIPs always use JavaScript so a local Mac build cannot put machine-specific executables in them.

The [2.0.0 release notes](releases/2.0.0.md) cover upgrading from 1.x. `site/build.mjs` writes the update feed, `releases.json`, with the version in `plugin/.claude-plugin/plugin.json`. A push to `main` with a higher version is what offers the update to everyone. Without one, nobody who has the plugin gets the new code.

```bash
npm test
```

This runs the node tests: the collector, the CLI, formatting, the text office (`plugin/lib/ascii.mjs`), the SVG and the HTML page.

```bash
npm run test:mod
```

This runs the mod's tests (`tests/`) with `claude plugin test`, on a scratch copy of `plugin/` with the tests beside it, so they never ship with the plugin. It needs Claude Code 2.1.308 or newer; `CLAUDE_BIN` picks another `claude` binary.

```bash
pnpm dev
```

This runs `claude --plugin-dir plugin`, which loads the plugin from this checkout's `plugin/` folder for one session. Claude Code also writes the mod's type definitions to `plugin/.claude-plugin/types/` (gitignored), which `tsc -p .` needs: run one such session before type-checking a fresh checkout.

```bash
pnpm site
```

This draws the site's pictures (`site/build.mjs`) and serves `site/` with no cache, on `http://127.0.0.1:4173/` or the next free port (it prints which).

`claude plugin validate --strict .` passes on Claude Code 2.1.308. Older builds (2.1.233, for one) do not know the `types` field of `plugin.json` and warn about it, which `--strict` turns into a failure. They ignore the field when loading the plugin, and 2.1.308 needs it for the mod's state contract, so it stays.

Environment overrides for tests and odd setups:

- `THEOFFICE_HOME` (the folder the agents' homes are looked for in; `$HOME` otherwise)
- `THEOFFICE_AGENTS` (`claude,codex,…`: the agents to read)
- `THEOFFICE_CLAUDE_DIR` (one Claude folder, read alone, unless `THEOFFICE_HOME` is set too)
- `THEOFFICE_CACHE_DIR`
- `THEOFFICE_NOW` (an ISO timestamp)
- `THEOFFICE_NO_GIT=1`
- `THEOFFICE_NO_NOVI=1`

## License

MIT © Makio64 (David Ronai)
