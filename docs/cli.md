# The kanban CLI

`cli/kanban` is the board's command line tool: Python 3, standard library only. Agents call it through the launcher, `~/.local/share/agent-kanban/bin/kanban`, which runs the copy inside the loaded plugin with the `python3` on your `PATH`. On Windows the launcher is a Python file, run as `python -I C:/Users/<you>/.local/share/agent-kanban/bin/kanban.py`, with `py` or `python3` in place of `python` when that is the one that works there; a path with a space, an apostrophe, a parenthesis or a comma goes in double quotes. A path with any character besides those, letters, digits and `._/+@:-` (`&`, `;` or `%`, for instance) could be split or run by a Windows shell: Send to agent refuses it, the agent skill is not written, and the CLI's own texts name the command as plain `kanban`. `kanban -h` lists every command and its options; this page covers what the help leaves out.

To call it yourself, link the launcher onto your `PATH` as `kanban`. On Windows, add this function to your PowerShell profile (the file `$PROFILE` names) instead, with the Python name and the path written as above:

```powershell
function kanban { python -I C:/Users/<you>/.local/share/agent-kanban/bin/kanban.py @args }
```

PowerShell drops a bare `--` passed to a function and splits a bare list at its commas, so quote both: `kanban note app-1 '--' "-h is documented"`, `--deps "app-1,app-2"`.

## Quick start

```sh
cd ~/code/my-app
kanban init                                # register this folder with a new board
kanban phase app add Prototype             # phase 1 of the project "app"
kanban add app "Sign-in page" --model sonnet
kanban move app-1 progress
kanban note app-1 "Form and validation done"
kanban close app-1 "Merged"                # adds the verdict and moves the card to done
kanban -h                                  # every command
```

## Where boards live

Boards live outside the workspaces, in `~/.local/share/agent-kanban` (`$KANBAN_HOME` overrides it). A board is two files: `<name>.json` holds its pending, progress, review and blocked cards, its projects' phases, the ids of its deleted cards and a summary of the archive (the ids, counts and repos of its finished cards), and `<name>.json.archive` beside it holds its done and archived cards. Beside the boards, `registry.json` maps each registered folder to its board's name, and `.settings.json` holds the settings every board shares (see Sizes). `close` and a `move` to done or archived put a card in the archive, and a move to any other status brings it back. Plain `list` and the default view read only the first file, so they stay fast however many cards a board has finished; `show`, `list -a` and `list -s done` read the archive too. A board named by `KANBAN_FILE` has its archive at that path plus `.archive`. Each board has a `.lock` beside it: a write holds it, and a read shares it until what it prints is ready, so a reader of its output that stops reading never holds up a write. A write that touches both files writes the archive first, keeping its copy of a card that moves back out, so a write cut short loses no card; a card in both files is where the board file has it.

Both files carry a format number, and a CLI refuses a format newer than it knows. A board kept in one file, as Agent Kanban wrote them before, moves to two files on the first command that uses it: the cards are counted and their ids compared before anything is replaced, and the old file stays as `<name>.json.migrated`. One that gives an id to more than one card is refused until each card has its own. A board file in the one-file format beside an archive it was not split into, such as an empty board put back by an older `kanban init`, is refused and left as it is; the message says what each file holds, and to keep one and move the other away. A lone archive gets its board file back with `kanban init` in the board's folder. An older Agent Kanban fails on a board in two files with `KeyError: 'cards'`, and changes nothing but a phase's name, number or current mark.

`kanban edit` opens the whole board as one file, every card under `cards`, and on save puts each card in the file its status belongs in. It refuses an edit with a card that has no `id`, `project` or `status`, or an id on more than one card, and keeps the edit for another try. It runs the editor `VISUAL` names, else `EDITOR` (either may carry arguments, as `code -w`), else the first of `editor`, `nano`, `vi`, `edit` and `notepad` on your `PATH`. With none of them it stops and says to set `EDITOR`. A program in the current folder is never taken for the editor.

`kanban link <name>` lets a folder outside the board's first one use it too, such as another repo or a worktree elsewhere. `link` refuses what `init` refuses: a folder already registered, and one under a registered folder unless `--nested`. It also refuses a board name that is not registered.

`kanban unlink` runs only in a registered folder itself, not below one. It refuses when no other folder of the board still exists. It removes the placeholder and its `.gitignore` only while they hold exactly what the CLI wrote, then the `.agent-kanban` folder when nothing else is left in it. The registry stays locked until each command's placeholder is written or removed.

The sidebar finds the board the way the CLI does: the nearest registered folder at or above the workspace, a linked one like any other. A workspace with no registered folder at or above it has no board. The plugin reads boards only from the store and runs no program a workspace holds.

## Commands

The plugin's worker runs its own copy, found from its location in the plugin folder, never one from the `PATH`. `--board <name>` (or `--board=<name>`) runs a board command on the registered board of that name from any folder: the default view, `list`, `show`, `add`, `move`, `note`, `close`, `set`, `delete`, `phase`, `edit` and `where`. `init`, `link` and `unlink` act on the current folder and refuse it; `prime` and help ignore it, and `sizes` refuses it. An unknown board name is refused. So is a word starting with `--board` after the command word; put it after `--` to mean the text.

`kanban prime` prints the guide agents run first and keep in context: what the board is, when to use it and how to work a card. `kanban prime cards` prints the rules for adding cards and writing each field, and how to start a board; `kanban prime phases` prints the phase commands and when to use them. Each ends with where the current folder stands. Any other word after `prime` is refused. The commands in them name the launcher, or, while the store has none, this CLI (after `KANBAN_HOME=<store>` when it is set). On Windows they have no `KANBAN_HOME=`, since the launcher holds its store, and a path with a character one of the Windows shells could split or run (anything but letters, digits, spaces and `._/+@:-`) is left out: the commands then say `kanban`.

## Cards

A card's title is a short name: one line, at most 60 characters. `add` and `set <id> title` refuse a longer one or one with a line break and change nothing, and the message names `kanban prime cards`, the rules agents follow to write a card; a card whose title is already longer still takes every other command. The details go in the optional description, Markdown that may span lines: `kanban add app "Sign-in page" --description "..."`, or `kanban set app-1 description "..."` (an empty value clears it). A description is at most 4000 characters, and one longer is refused; the panel's board list carries no descriptions, only the open card does. The panel shows it in its own section above the check, folded when it is long, and Find in card searches it.

A card's ref names where the work comes from outside the board: the link to its ticket or issue when the agent making the card has it (`https://acme.atlassian.net/browse/ACME-123`), otherwise a ticket key (`ACME-123`), another URL, or a GitHub `owner/repo#12`. `add --ref` and `set <id> ref` refuse any other value and change nothing; an empty value clears it. Refs already on a board are left as they are, and their cards take every other command. The panel shows a link to a ticket or issue by its key (`ACME-123`), a link to a GitHub pull request or issue as `owner/repo#12`, and any other URL as its host and path; the open card's ref opens in the browser, `owner/repo#12` on its GitHub page. A bare key, and any older ref, shows as it is and opens nothing.

A card's deps are the cards it waits on, by id. `add --deps` and `set <id> deps` take a comma separated list of ids of cards on the board, active or archived, of any project; spaces around an id and repeats are dropped. Any other value (a ticket key, free text, an id no card has) is refused and changes nothing, and so is a card naming itself; the message says where a ticket goes instead. An empty value clears the deps. Deps already on a board are left as they are, and their cards take every other command; a dep that names no card counts as not done.

A card's model names who does the work: `you` (the user), `main` (the session that works the card), or a model's short name, such as `sonnet` or `flash`. `add --model` and `set <id> model` take letters and digits joined by single dots or hyphens, at most 20 characters, and store them in lower case; any other value is refused and changes nothing, and so is a tier's name (`light`, `standard`, `strong`, `max`), and an empty value clears the model. `kanban prime cards` describes four tiers by the kind of work (light, standard, strong, max), and the agent writing a card puts its own model of the tier that fits; `kanban prime` tells an agent working a card marked with another provider's model to use its own model of the same tier. The guide names no provider's models: each agent knows its own, and writes its short name, without provider or version.

`add` without `--model`, or with an empty one, adds the card and prints its id as usual, and says on stderr that the card has no model, with the `set` command that gives it one.

`move <id> <status> [<text>]` saves the words after the status as a dated note, prefixed `<status>: `, in the same write as the status; blank text and an unknown status are refused and change nothing.

`show` prints the description after the title. The second and later lines of a multi-line description, check or note are indented by two spaces. `list --json` and `show --json` carry `description` (null when there is none); `list` is unchanged. A board without descriptions needs no migration.

`delete <id>` removes a card for good, from whichever file holds it, and prints `<id>: deleted`. It is refused, and changes nothing, when the id is unknown, when it is missing or followed by more words, and while another card, active or archived, names the card in `deps` or `parent`: the message lists those cards and how each names it, and `kanban set` clears the reference. A card that names itself in `deps` can be deleted. A deleted card's id is kept on the board and never given to another card. A project leaves the panel's project menu when its last card is deleted; its phases stay under `projects`.

## Sizes

A card can carry a size, a rough estimate of the whole effort: `XS`, `S`, `M`, `L` or `XL`. `add --size <size>` and `set <id> size <size>` take exactly those five, and accept them in lower case (stored in upper case); any other value is refused with the list of sizes, and nothing changes. `set <id> size ""` clears the size, and the card then has no `size` key. A card without a size, and a board written before sizes existed, load and take every command as before. `show` prints a `size:` line after `model` when the card has one, and `list --json` and `show --json` carry `size` on each card (null when there is none).

Sizes are opt-in for the whole store: one setting for every board. `kanban sizes` prints whether sizes are `on` or `off`; `kanban sizes on` and `kanban sizes off` set it and print the new state. It works from any folder, with or without a board there, and takes no `--board`, which it refuses, since the setting belongs to no board. It is off unless turned on. The store keeps it in `.settings.json` beside `registry.json` (`{"sizes": true}`; a missing file or key means off), written under a lock like the registry; its name starts with a dot, which no board file does. `list --json` carries it at the top level as `sizes`, `true` or `false`.

With sizes off, the board looks as it did before sizes: `list` and the default view print id, status, model and title, `add` prints no hint about a missing size, and `kanban prime cards` says nothing about sizes. `add --size` and `set <id> size` still work, so a card can be sized by hand. With sizes on, `list` and the default view print the size after the model (`-` when unset), `add` without `--size`, or with an empty one, says on stderr that the card has no size and gives the `set` command, and `kanban prime cards` ends its list of how to write a card with the Size bullet (the text in `sizes.txt`), asking agents to size every card. `kanban prime` itself never mentions sizes.

## Sessions

Inside Orca, `move <id> progress` records the agent session that runs it on the card: a terminal agent by its `ORCA_TERMINAL_HANDLE` (with `ORCA_PANE_KEY` and `ORCA_WORKSPACE_ID`, kept as `worktree`), else a chat by its `ORCA_AGENT_SESSION_ID`, and with `CLAUDE_CODE_SESSION_ID` the agent's own session id (for other agents the plugin's worker records the one Orca reports, with `kanban session`). Each session is recorded once: the same terminal, the same chat or the same agent session id. A session found by its agent session id in another terminal (the conversation reopened there) takes that terminal and its pane. A `move`, `note`, `close` or `set` from a session already on the card fills in the keys its entry lacks; from any other session it records nothing. `kanban session` is what the panel runs after Send to agent: it records the session the card went to, and with `--progress <status>` moves the card to progress in the same write, only while it still has that status (the one the send saw, pending, blocked or review): a card the agent has already moved on keeps its status. `--progress <status>` alone, for a send Orca named no session for, only moves the card.

`show` prints one line per session; `list --json` and `show --json` carry them as `sessions`, absent on a card without any. A board without sessions needs no migration.

## Phases

Phases belong to a project: the board keeps, under `projects`, each project's ordered phases and its current one (`{"web": {"phases": [{"n": 1, "name": "Prototype"}], "current": 1}}`), and a card names its phase by number. A board without the key, or a project without phases, reads as it always has.

`list` and `show` print a card's phase; `list --json` carries it on each card and the phased projects under `projects`. A card moved to another project leaves its phase behind.
