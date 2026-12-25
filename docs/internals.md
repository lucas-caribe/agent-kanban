# How Agent Kanban works

For people who work on the plugin's code. The [guide](guide.md) covers using the board, the [CLI reference](cli.md) covers the commands, and [AGENTS.md](../AGENTS.md) maps the code, the checks and Orca's grants.

The sidebar and the tab are sandboxed pages. They ask the plugin's worker, which runs in Node with the user's access and runs the `kanban` CLI for every read and write of a board. The worker runs the CLI in its own plugin folder, never one from the `PATH`.

## The store

Boards live outside the repos, in `~/.local/share/agent-kanban` or the folder `KANBAN_HOME` names.

| Path in the store | Holds |
|---|---|
| `registry.json` | Each registered folder and the name of its board |
| `.settings.json` | The settings every board shares, such as whether sizes are on |
| `<name>.json` | The board file: open cards, phases, deleted ids and a summary of the archive |
| `<name>.json.archive` | The archive: done and archived cards |
| `<name>.json.migrated` | The old file of a board that moved from one file to two |
| `files/<name>/<card id>/` | The images on the card's notes |
| `bin/kanban` | The [launcher](#the-launcher), `bin/kanban.py` on Windows |
| `*.lock` | The locks |

Deleted ids are kept so that no id is given twice. `KANBAN_FILE` names a board file outside the store, whose archive is at that path plus `.archive`.

### Registered folders

A folder uses the board of the nearest registered folder at or above it. The plugin registers none itself: an agent runs `kanban init`. Until then both pages show the no-board steps, and `kanban.openTab` refuses the folder.

### The tab's placeholder

Orca opens tabs only on files inside a workspace. Registering a folder therefore adds `.agent-kanban/Agent Kanban`, a file that names the board's root, and a `.gitignore` that keeps the folder out of git.

The tab shows the board its placeholder names, whichever workspace has focus. When the focused workspace sits below the board's root, opening the tab writes a placeholder in the workspace's own folder.

`kanban unlink` removes the placeholder and its `.gitignore` only while they hold exactly what the CLI wrote, and the folder only when nothing else is in it.

## Writes, locks and formats

### Which files a command reads

Plain `kanban` and `kanban list` read only the board file. `list -a`, `list -s done` and `list -s archived` read the archive too, and `show` reads it when the card is there.

### Writes to both files

A write that touches both files writes the archive first, and leaves there a copy of any card that moves back out. If it is cut short, no card moving between the files is lost. A card in both is where the board file has it.

### Locks

- Each board has one lock file. A write holds it until the CLI exits.
- A read shares it and lets go before it prints, so a stalled reader never holds up a write. On Windows, readers take turns.
- The registry and `.settings.json` have locks of their own. `init`, `link` and `unlink` hold the registry's until the placeholder is written or removed.

### Formats and the move to two files

Both files carry a `format` number, and the CLI refuses one newer than it knows. The first command that uses a one-file board moves it to two files. It compares the cards' ids before it replaces the board file, and keeps the old file as `<name>.json.migrated`.

It refuses:

- a board that gives one id to several cards
- a one-file board beside an archive that was not split from it
- a one-file board beside an earlier `.migrated` file

`kanban init` in the board's folder gives a lone archive its board file back.

### `kanban edit`

`kanban edit` joins the two files into one, with every card under `cards`. On save, each card goes to the file its status belongs in.

It holds no lock while the editor is open. Before it saves it compares both files with what it opened, and refuses when either changed.

The editor is the one `VISUAL` names, else `EDITOR`, else the first of `editor`, `nano`, `vi`, `edit` and `notepad` on `PATH`. A name without a path is looked up only in the absolute folders on `PATH`, never in the current folder.

## How the pages read a board

The pages refresh from the board file alone, so a refresh stays small however long the board lives.

- A page reloads on the worker's `kanban.changed` event. The sidebar also reloads when another workspace takes focus.
- While visible, it also asks every 5 seconds whether the board file or `.settings.json` changed, which catches writes made by agents.
- `kanban.list` leaves out descriptions and checks, since Orca caps an answer at 1 MiB. `kanban.show` gives the full card.

### Done and archived cards

The board file's summary holds, for each project and phase, how many done and archived cards there are, and the repos they name. Progress bars, phase steps, the project menu and the followed project count the summary with the cards on screen.

The cards themselves come from the archive in chunks of at most about 512 KiB. They load while one of these is true, and again whenever the archive changes:

- a Done or Archived list or open column is on screen
- the search box has text
- a filter is set

Until they arrive, and while a column is folded, its count comes from the summary. Opening a done card, or a dependency in the archive, reads that card on its own.

### Images

The worker reads a note's image from the store's `files` folder, and nothing outside it. It answers in parts that fit Orca's cap, and the page joins them.

## How the sidebar picks a project

`projectForWorkspace` in `ui/model.ts` applies the signals [the guide lists](guide.md#which-project-the-sidebar-shows), in that order. Details that matter in the code:

- A worktree counts as its repo: the name comes from the path of its Orca project.
- The repo signal counts open cards and, through the summary, finished ones. A tie names no project, and the message lists the tied ones.
- The signal for the name before the first dash needs exactly one matching project, by its own name or by the repos its cards name.

The pick is kept in the plugin's storage, which both pages read. Only the sidebar follows focus; the tab shows what the sidebar or a pick by hand saved.

## How Send to agent works

`src/send.ts` builds the prompt and the targets, and `src/worker.ts` makes the calls. [The guide](guide.md#send-a-card-to-an-agent) covers what the user sees.

### Targets

- Chats come from `orca agent list --json`: those in the focused workspace, on this machine, that are idle or working. A working chat queues the prompt.
- New agents come from `orca agent installed --json`, Orca's default first. When that list is empty or cannot be read, the only one is Claude.
- Agents running in a terminal are never offered, since the plugin does not type into a running terminal. They only decide whether the menu shows its note.

### The prompt

The prompt holds only values the worker resolved: the card's id, the board's name and the CLI's path, plus `KANBAN_HOME` when the store is not the default. No card text goes in.

The user's own words go after it on the same line. The worker flattens them to one line, since a line break typed into an agent would submit the prompt early, and refuses more than 2000 characters.

### Checks before a send

- The prompt must be the one the page showed.
- The target must still be one Orca lists in the focused workspace.
- Each target takes one send at a time, then none for 5 seconds.

### How the prompt gets there

| Target | Call | What Orca confirms |
|---|---|---|
| Existing chat | `orca agent send` | That the chat took the prompt |
| New chat | `orca agent launch --surface chat` | What started, and whether the prompt arrived |
| New terminal | The host's `agent.launch` | Only that the terminal exists |

For a terminal, Orca puts the prompt on the agent's command line or types it in once the agent is up, depending on the agent. It does not check that the agent took it.

Orca refuses a chat before starting anything when the agent cannot open as one. When it cannot check, it may open a terminal instead, and the page shows its reason. A launch that times out or gives no clear answer is reported as possibly sent, and never retried.

### After a send

The worker runs `kanban session` once to record the session and move the card. The move names the status the send saw (pending, blocked or review), so a card the agent has already moved keeps its status. When Orca could not confirm the prompt, only the session is recorded.

A new agent's tab is then named after the card. A failed rename only goes to the log.

## How sessions are recorded

A card keeps its Orca agent sessions, oldest first. Each entry holds:

- its kind (terminal or chat) and when it took the card
- `via`: sent from the board, or picked up by the agent
- the ids Orca knows it by: terminal handle and pane, or chat session id, and its workspace
- the agent's name and `resume`, the agent's own session id, where known

### Who records

- Send to agent records the session it reached, with `kanban session`.
- An agent inside Orca that runs `kanban move <id> progress` records itself.
- Its later `move`, `note`, `close` and `set` fill in what the entry lacks.
- Outside Orca nothing is recorded. The worker's own CLI runs never carry the variables below.

`kanban session --progress <status>` moves the card to progress in the same write, only while it still has that status (pending, blocked or review). Without a session, it only moves the card.

### How the CLI knows its session

| Variable | Gives |
|---|---|
| `ORCA_TERMINAL_HANDLE` | The terminal, with `ORCA_PANE_KEY` and `ORCA_WORKSPACE_ID` (kept as `worktree`) |
| `ORCA_AGENT_SESSION_ID` | The chat, when there is no terminal handle |
| `CLAUDE_CODE_SESSION_ID` | Claude Code's own session id, kept as `resume` |

### One entry per conversation

- A conversation reopened in another terminal keeps its entry, which takes the new terminal and pane.
- Another conversation in a terminal or chat already on the card gets its own entry, on a `move`, `note`, `close` or `set`.

### Session ids of other agents

Only Claude Code tells the CLI its session id. For any other agent Orca can resume, the worker records the id Orca reports for the terminal. It does so when Orca reports a status change there, even with no panel open, and when a page reads the board's sessions.

## How live state is read

`kanban.sessions` reads the state from Orca on request, and `src/live.ts` matches it to the cards:

- Chats come from one run of `orca agent list --json`.
- Terminal agents come from the host's `agents.list`, once for each workspace the sessions name.
- For a chat whose entry has a session id, `agents.list` also tells whether the chat has moved on to another conversation.

A session is **closed** when a listing that worked does not hold it, when Orca no longer lists its workspace, or when its terminal or chat runs another conversation. When a listing fails, its sessions have no state at all.

### When the pages ask

The pages ask when the board loads or changes, and about every 15 seconds while they are visible and some session is not known to be closed. In between, `agent.status.changed` updates a terminal agent at once.

### What the pages show

- A row or tile has a label only while its card is in progress or blocked, for the newest live session.
- Orca's `blocked` and `waiting` read as Needs you, `done` as Idle.
- A session Orca still lists goes by Orca's title, otherwise by its agent and kind.

### Show and Resume

Show focuses a terminal only when the card records it, or when this worker just sent a card to it. Resume needs a closed terminal entry with an agent Orca resumes, its `resume` id and its workspace. It records the new terminal on the same entry and does not move the card.

## How agents learn the board

### The launcher

Each time the worker starts, it writes `bin/kanban` in the store, a script that runs this copy of the plugin's CLI. Prompts, the skill and the CLI's texts name the launcher, so they hold wherever the plugin is loaded from.

While the store has no launcher, the CLI's texts name the CLI's own path, on Linux and macOS after `KANBAN_HOME=<store>` when that is set.

On Windows the launcher is a Python file, `bin/kanban.py`, run as `python -I <launcher>`. A batch file would cut a note of several lines at its first line break.

- The worker looks for a Python that runs and is 3.10 or later, trying `python`, `py` and `python3`. The skill, the prompts and the CLI's texts all name the one it finds.
- A path with a space, an apostrophe, a parenthesis or a comma goes in double quotes.
- A path with any other character a Windows shell could split or run, such as `&`, `;` or `%`, is refused: Send to agent stops, the skill is not written, and the CLI's texts say plain `kanban`.
- The worker finds Orca's own CLI beside the running Orca, never on `PATH`, and logs where it found it and Python when it starts.

### The skill

The skill is one short file that tells an agent to run `kanban prime` before it touches a card. The guide lists [its files and what the switch does](guide.md#turn-the-agent-skill-on-or-off). In the code (`src/agents.ts`):

- The choice is kept in the plugin's storage. While it is on, each start refreshes the copies.
- The last line holds the skill's version and a hash of the text, which tell an edited copy and one from a newer plugin. Neither is overwritten.
- A link at the skill's path, or a file the plugin did not write, is never written or removed.
- Each folder is handled on its own. One that leads outside the home folder or is not a folder is left alone, the other still gets the skill, and the footer names the agents left out.
- `~/.agents` is made when missing, `~/.claude` never.

### `kanban prime`

`kanban prime` prints the guide an agent keeps in context: what the board is, when to use it and how to work a card. Two parts load only when needed:

| Command | When | Covers |
|---|---|---|
| `kanban prime cards` | Before the agent adds its first card or rewrites one | How to write each field, and how to start a board |
| `kanban prime phases` | When the user asks for phases or a roadmap, or a plan has clear stages | The phase commands |

Each ends with where the current folder stands: its board and registered folder, or no board yet. `kanban add` without a model, `add -h`, `set -h` and the refusal of a long title also point to `kanban prime cards`.

### The texts

The texts are plain files in `cli/kanban_cli/texts/`, with `{L}` where the command agents type goes:

| File | Printed by |
|---|---|
| `help.txt` | `kanban -h` |
| `prime.txt` | `kanban prime` |
| `cards.txt` | `kanban prime cards` |
| `sizes.txt` | `kanban prime cards`, at its end, while sizes are on |
| `phases.txt` | `kanban prime phases` |
