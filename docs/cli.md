# The kanban CLI

`kanban` shows and changes your boards from a terminal: the same boards you see in Orca, and the same command your agents use. `kanban -h` lists every command and option.

## Set up

Install the plugin and start Orca once: that writes the command. Then put it on your `PATH`.

### Linux and macOS

```sh
mkdir -p ~/.local/bin
ln -s ~/.local/share/agent-kanban/bin/kanban ~/.local/bin/kanban
kanban -h
```

If the shell answers `command not found`, add this line to `~/.zshrc` or `~/.bashrc` and open a new terminal:

```sh
export PATH="$HOME/.local/bin:$PATH"
```

### Windows

Open your PowerShell profile:

```powershell
if (!(Test-Path $PROFILE)) { New-Item -ItemType File -Force $PROFILE }
notepad $PROFILE
```

Add this function, save, and open a new PowerShell window:

```powershell
function kanban { python -I "$env:USERPROFILE/.local/share/agent-kanban/bin/kanban.py" @args }
```

- If `python` does not run there, write `py` or `python3` in its place.
- If PowerShell says that running scripts is disabled, run `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` once.
- Quote a bare `--` and any list with commas, or PowerShell changes them: `'--'`, `--deps "app-1,app-2"`.
- Windows PowerShell 5.1, the version built into Windows, also drops empty values and the double quotes inside a text. Write them as `'""'` and `\"`: `kanban set app-2 ref '""'`, `kanban note app-2 'The \"Save\" button'`.

## Quick start

Cards usually come from your agents: ask one to track its work, and it makes the board and adds them. From the project's folder, you can then look at the board and adjust it:

```console
$ cd ~/code/my-app
$ kanban
app
  app-2  progress  sonnet  Sign-in page
  app-3  blocked  you  Pick an email provider
  app-5  pending  sonnet  Rate limit on sign-in
$ kanban close app-3 "We use the provider we already pay for"
app-3: done
$ kanban note app-2 "Keep the old URL working"
app-2: noted
$ kanban list
app
  app-2  progress  sonnet  Sign-in page
  app-4  pending  sonnet  Password reset email
  app-5  pending  sonnet  Rate limit on sign-in
```

Each line is a card's id, status, model and title. Plain `kanban` leaves out `app-4` at first, because that card waits on `app-3`.

## Commands

### See the board

| Command | Shows |
|---|---|
| `kanban` | Cards in progress, in review and blocked, and the next card to start in each project |
| `kanban list` | Every card that is not done or archived |
| `kanban list -a` | Every card |
| `kanban list -s blocked` | The cards with one status |
| `kanban list -p app` | The cards of one project |
| `kanban show app-2` | One card, with its fields and notes |

The statuses are `pending`, `progress`, `review`, `blocked`, `done` and `archived`.

### Add and change cards

| Command | Does |
|---|---|
| `kanban add app "Sign-out button" --model sonnet` | Adds a pending card to the project `app` and prints its id |
| `kanban set app-2 title "Sign-in form"` | Renames a card; `set` changes any of the [card fields](#card-fields) |
| `kanban set app-2 ref ""` | Clears a field |
| `kanban move app-2 review` | Changes the status |
| `kanban move app-2 blocked "Waiting for the logo"` | Changes the status and notes why |
| `kanban note app-2 "Works in Safari too"` | Adds a dated note |
| `kanban note app-2 "New layout" --image shot.png` | Adds a note with an image: PNG, JPEG or WebP, up to 10 MB |

`add` takes the other fields as options too, such as `--description`, `--check`, `--repo` and `--deps`.

### Finish, reopen and remove cards

| Command | Does |
|---|---|
| `kanban close app-2 "Merged"` | Moves the card to done, with a closing note (optional) |
| `kanban move app-1 pending` | Reopens a finished card; any status that is not done or archived works |
| `kanban move app-4 archived "Not needed"` | Puts the card away, and keeps it |
| `kanban delete app-5` | Removes the card and its images for good |

### Phases

Phases split a project into ordered stages. New cards go in the current one.

| Command | Does |
|---|---|
| `kanban phase app` | Lists the project's phases, with how many cards are done |
| `kanban phase app add "Beta"` | Adds a phase at the end |
| `kanban phase app current 2` | Makes phase 2 the current one |
| `kanban phase app rename 2 "Public launch"` | Renames a phase |
| `kanban set app-4 phase 2` | Moves a card to a phase |

Give a phase by its number or its name.

### Folders and boards

A folder and everything below it share one board.

| Command | Does |
|---|---|
| `kanban where` | Shows which board this folder uses, and its file |
| `kanban init` | Starts a board for this folder, named after it |
| `kanban init shop` | Starts a board with another name |
| `kanban init --nested` | Starts a separate board in a folder that is below another board's folder |
| `kanban link my-app` | [Uses an existing board](#use-one-board-from-several-folders) in this folder too |
| `kanban unlink` | Stops using the board in this folder, and keeps the board |
| `kanban --board my-app list` | Runs a command on a board from any folder; `--board` goes before the command |

### Settings

Card sizes are the one setting. It covers all your boards, and is off at first.

| Command | Does |
|---|---|
| `kanban sizes` | Shows whether sizes are on |
| `kanban sizes on` | Agents size each card they add, and lists show the size after the model |
| `kanban sizes off` | Turns sizes off; cards keep theirs |
| `kanban set app-4 size M` | Sizes a card yourself, with the setting on or off |

## Card fields

Change a field with `kanban set <id> <field> <value>`.

| Field | Holds | Accepts |
|---|---|---|
| `title` | The work's short name | One line, up to 60 characters |
| `description` | What the work is and why | Markdown, up to 4000 characters |
| `check` | How to tell the work is done | Markdown |
| `model` | Who does the work | `you`, `main` (the agent session that works the card) or a model's short name, such as `sonnet`: up to 20 letters and digits, with single dots or hyphens between them |
| `size` | A rough estimate of the effort | `XS`, `S`, `M`, `L` or `XL` |
| `ref` | Where the work comes from | A ticket key (`ACME-123`), a URL or a GitHub `owner/repo#12` |
| `repo` | The repo the work happens in | The repo's folder name; several, separated by commas |
| `deps` | The cards this one waits on | Ids of cards on the same board, separated by commas: `app-1,app-3` |
| `parent` | The card this one came from | One card id |
| `project` | The project the card belongs to | A short name; the card keeps its id and leaves its phase |
| `phase` | The project's phase the card is in | A phase's number or name |

The status is not a field: change it with `kanban move`.

## Edit the whole board

`kanban edit` opens every card as one JSON file in your editor. Save and close the file to apply the changes.

It uses `$VISUAL` or `$EDITOR`, else an editor it finds on your `PATH`. An editor with its own window must wait for the file to close:

```sh
EDITOR="code -w" kanban edit
```

If the file is not valid, or the board changed while you had it open, the board stays as it was and the message says where your edit is.

## Use one board from several folders

Folders below a board's folder use it already. For a repo or worktree elsewhere, link it to the board by name:

```sh
cd ~/code/my-app
kanban where            # the board's name, here my-app

cd ~/code/my-app-api
kanban link my-app
```

Both folders then show the same cards, in the terminal and in Orca. `kanban unlink` in a folder undoes it.

## JSON for scripts

Add `--json` to `list` or `show`:

```sh
kanban list --json                  # the open cards
kanban list -a --json               # every card
kanban show app-2 --json            # one card
kanban list --json | jq -r '.cards[] | select(.status == "blocked") | .id'
```

`list --json` prints one object with the cards under `cards`. Each card has its fields, its `status` and:

| Key | Holds |
|---|---|
| `notes` | The notes, each with `at` (the date) and `text` |
| `unmet` | The ids in `deps` that are not done yet |
| `verdict` | The text of its last `close`, or `null` |

`add` prints only the new card's id to standard output; its hints go to standard error.

## Text that starts with a dash

Put `--` before a title or note that starts with a dash, so it is not read as an option. Options go before it:

```sh
kanban add app --model sonnet -- "--dry-run for the importer"
kanban note app-2 -- "--board goes first"
```

In PowerShell, write it as `'--'`.

## Keep boards somewhere else

Boards live in `~/.local/share/agent-kanban`. To use another folder, set `KANBAN_HOME` to its full path, for your shell and for Orca, then restart Orca. It writes the command in that folder, so point your link there:

```sh
export KANBAN_HOME="$HOME/boards"
ln -sf "$KANBAN_HOME/bin/kanban" ~/.local/bin/kanban
```

On Windows, change the path in the PowerShell function. Boards you already have stay in the old folder.
