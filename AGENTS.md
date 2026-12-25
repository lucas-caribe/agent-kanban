# Agent Kanban: working on the plugin's code

An Orca plugin (id `agent-kanban`): a board of cards for the work agents do, a Python CLI over it, and a
sidebar and kanban tab in Orca. Orca transpiles the TypeScript when it loads, so there is no build step.

## Layout

| Path | What it holds |
|---|---|
| `cli/kanban` | The board CLI's entry point, a short Python file with no extension, run in isolated mode (`-I`). It adds only its own folder to `sys.path`. Boards live in its central store. |
| `cli/kanban_cli/` | The CLI's package: `cli.py` (argument parsing, dispatch), `commands.py` (one function per command), `folders.py` (init, link, unlink, where), `storage.py` (store, registry, file writes, lock, tab placeholder), `board.py` (a board's active file and archive, the move from one file to two), `model.py` (statuses, cards, phases), `programs.py` (programs on PATH: the editor, and the Python named to agents on Windows), `images.py` (the images on notes, kept in the store's `files/<board>/<card id>/`), `views.py` (list and show output), `texts/` (the texts as plain files, `help.txt` for `-h` and the agents' guide in `prime.txt`, `cards.txt`, `phases.txt` and `sizes.txt`, read by `__init__.py`, which also builds the command agents type). |
| `cli/tests/test_kanban.py` | The CLI's tests that run on Windows and Linux, on Python's standard library alone: the real CLI in subprocesses with piped output (text, locks, files held open, images, folders replaced by a link). |
| `src/worker.ts` | The plugin's worker: finds boards, runs the CLI for the pages, sends cards to agents, posts `kanban.changed` after its own writes. It runs in Node with the user's access. |
| `src/agents.ts`, `src/send.ts` | The launcher (a shell script, on Windows a Python file) and the skill written for agents (`~/.claude/skills`, `~/.agents/skills`); Send to agent, and the command agents type on Windows. |
| `src/python.ts` | The Python the CLI runs under on Windows, and the PATH child processes get. |
| `src/tests/testenv.ts` | The tests' isolated environment, and what differs per system in them: how the CLI starts, stand-in programs, the launcher's command. |
| `src/images.ts` | Reads a note's image from the store for the pages, in parts under Orca's 1 MiB answer cap. |
| `src/protocol.ts` | Types shared by the worker and the pages. |
| `ui/` | The sandboxed pages: the sidebar (`sidebar.html`) and the kanban tab (`kanban.html`), with `app.ts`, `store.ts`, `view.ts`, `model.ts`, `images.ts` (loads the open card's images), `zoom.ts` (zooming and dragging the open image), the [stylesheets](#stylesheets) and the fonts. |
| `scripts/` | `agent-checks.sh`, the live check with fresh Claude sessions; `preview.sh` and `preview/`, every page state rendered, screenshotted, and checked for layout and contrast (`pages.ts` builds them, `tests/pages.test.ts` keeps them in step with `ui/view.ts`, `shoot.mjs` shoots them with Playwright core, `layout.ts` measures each page and turns the measurements into problem lines, tested by `tests/layout.test.ts`; `contrast.ts` does the same for contrast, tested by `tests/contrast.test.ts`; `README.md` explains the checks); `store-images.sh` and `store-images/`, the generator of the store images in `images/` (`demo.ts` builds the demo board with the real CLI, `frames.ts` has one frame per image, `tests/frames.test.ts` keeps them in step with the manifest, `frame.css` holds the frames' shared styles); `chrome.sh`, the Chromium lookup both screenshot scripts share (`preview.sh` hands its result to Playwright core as the executable, so no browser is downloaded); `theme-drift.mjs`, which compares `ui/theme.css` with Flow Review's copy. |
| `docs/` | `guide.md`, using the board in Orca; `cli.md`, the CLI; `internals.md`, how the plugin works, for contributors. |
| `images/`, `icons/` | Store listing images and panel icons. |
| `.orca/`, `node_modules/` | Generated (`orca plugin types .`, `npm install`) and ignored. Dev tools only: the plugin needs neither at runtime. |

Tests are `*.test.ts` files in a `tests/` folder inside the folder of the code they test (`src/tests/`, `ui/tests/`,
`scripts/preview/tests/`, `scripts/store-images/tests/`); the CLI also has `cli/tests/test_kanban.py`.

## Stylesheets

`ui/theme.css` holds what Orca plugins share: the colors, the sizes of type, spacing and corners, the resets and the
common controls (buttons, fields, tabs, menus, switches, badges, dialogs, notices, empty and error states). Flow Review
holds the same file, byte for byte, in `frontends/orca/ui/theme.css`: a change to it goes into both repositories
together. What only this plugin has, or draws its own way, goes in the other stylesheets, never in the theme.

`npm run theme:drift` compares the file with the one on Flow Review's `main` and prints the first line that differs. Run
it after a change to the theme. It needs the network, so it is not part of `npm run check` or CI. Before the other side
has merged, name its file: `npm run theme:drift -- <path>`.

Both pages link every stylesheet, in this order. The order decides which of two equal rules wins, so a new file goes in
both pages at the same place.

| File in `ui/` | What it holds |
|---|---|
| `theme.css` | The shared theme |
| `page.css` | This plugin's colors (statuses, projects, sizes, cards), the header, the summary, the search field and Find |
| `list.css` | The sidebar's list: groups, rows, the heads that stay at the top, the panel's footer |
| `setup.css` | The first-run card, the empty states, the no-board screen's steps |
| `cards.css` | What a sidebar row and a card on the board share: title, id, the two lines under them, size pill, status icon |
| `detail.css` | The open card: bar, title, status picker, sections, verdict, note field |
| `props.css` | The open card's properties: ref, size and its menu, dependencies |
| `dialogs.css` | What the dialogs hold: Send to agent's target and prompt, the notices |
| `notes.css` | The notes' timeline, their images, an image open over the page |
| `tab.css` | The tab's frame: its header and the area the board fills |
| `cues.css` | The scroll cues: the fades and buttons at the edges of the board and the list |
| `board.css` | The board: columns, cards, dragging |
| `modal.css` | The modal that holds the open card in the tab |
| `phases.css` | The phases' step row and the picked phase's bar |
| `markdown.css` | Markdown in the open card |
| `sessions.css` | Agent sessions: the live chip, the stripe of a card that needs you, the open card's Agent lines |
| `filters.css` | Sort and filter: the button, its panel, the chips |

Font sizes, spacing and corners take the theme's variables (`--text-*`, `--space-*`, `--radius*`). A value the theme has
no variable for stays in px, never rounded to fit, with its reason in a comment above it: `/* px: <reason> */`. The
comment also covers the px values right under it. `ui/tests/spacing.test.ts` checks this, and that both pages link every
stylesheet in one order.

## Commands

Use the Orca CLI shim, `~/.config/orca/linux-orca-cli-shim/orca`. `/usr/bin/orca` is the GNOME screen
reader. `npm run test` and `npm run check` use the shim (`ORCA_CLI` overrides its path).

```sh
npm install              # dev tools and the pre-commit hook (husky, lint-staged)
npm run check            # lint, format check, types, shellcheck, test:cli, orca plugin test .
npm run format           # Prettier and ruff format, in place
npm run lint:fix         # ESLint and ruff, with fixes
orca plugin test .       # the TypeScript tests alone
npm run test:cli         # cli/tests/test_kanban.py alone, seconds
scripts/agent-checks.sh  # live check, see below
npm run preview [name]   # every page state, as PNGs in .preview/ (gitignored), and its layout and contrast problems
npm run store-images [name]  # redraws images/*.webp, see below
npm run theme:drift      # compares ui/theme.css with Flow Review's copy, see Stylesheets
```

`npm run check` needs `ruff` and `shellcheck` on PATH (`uv tool install ruff shellcheck-py`). Without
`shellcheck` the launcher test skips with a message.

`scripts/agent-checks.sh [--model haiku|sonnet|opus]` starts real `claude` sessions in throwaway repos, on Sonnet
unless `--model` names another model, so it spends tokens and takes minutes. After a change to the skill, `kanban
prime` or the launcher, run the checks that change touches: `ONLY="<function> ..." scripts/agent-checks.sh`, where
each function is the first word after `check` in `all_checks` at the end of the script (`ONLY="later_no send_check"`);
any other name stops the script with the list of checks. Run the full suite only when a change reworks the guide or the
skill broadly, and never on every edit.

`npm run preview` shoots every page state, many in both themes, and prints the layout and contrast problems it finds. Run it
before calling a UI change done, and fix or explain each problem it prints. Read `scripts/preview/README.md` before UI
work: it says what is measured, how to read the output, and where an exemption goes.

`npm run store-images` redraws the store images listed in `orca-plugin.json` (`images/<name>.webp`, 1600x1000) from the
current pages and CLI. Run it after a change to the pages or the CLI's output that the images show, and commit the
files. Each image is an HTML frame (headline, mock chat or terminal) around real pages from `scripts/preview/pages.ts`;
the demo board `lumen` is made by running the CLI in a temporary home. Chromium takes the screenshot at twice the size
and ImageMagick's `convert` scales it down and writes the WebP (it needs WebP support: check `convert -list format`).
The optional argument keeps the images whose name contains it. A new image needs a frame in `frames.ts` and an entry in
the manifest.

Tools: ESLint (flat config, typescript-eslint) and Prettier for `src/` and `ui/`, `tsc --noEmit`, ruff
for `cli/`, shellcheck for `scripts/*.sh`. The pre-commit hook fixes and checks the staged files.

CI runs `npm run check` and `orca plugin validate .` against Orca's desktop package on pull requests and on
pushes to `main` and version tags; its Orca version is pinned in `.github/workflows/ci.yml`. The same workflow runs
`cli/tests/test_kanban.py` on Windows, on Python 3.10 and 3.12, and the TypeScript tests there with the test runner of Orca's
Windows package, which is unpacked and never installed. CodeQL, release-please
(`.github/workflows/release.yml`) and Dependabot run on GitHub.

The review (`.github/workflows/review.yml`) runs Claude Code's GitHub Action with Opus on each pull request that is not
a draft, a release PR, a Dependabot PR or from a fork, again on every push. It posts each finding as an inline comment
and closes with a top-level comment that names the head commit it reviewed. It needs the `CLAUDE_CODE_OAUTH_TOKEN`
secret, made with `claude setup-token`; when the token expires the review fails and the token is renewed.

## Conventions

- No dashes in prose (em or en); use a comma, colon, parentheses or a new sentence.
- Tests never touch `~/.claude/skills`, `~/.agents/skills`, `~/.local/share/agent-kanban`, real sessions or real terminals.
  They set `HOME` (on Windows also `USERPROFILE`) and `KANBAN_HOME` to temporary folders and use stand-ins for the host.
- The TypeScript tests run on Linux and Windows. A test starts the CLI with `command()` and writes stand-in programs with
  `writeProgram()` as node or Python scripts, never sh. Only a test of something POSIX is skipped on Windows, with its
  reason. Code whose rules differ per system takes the platform or the Python's name as an argument, so both run on both.
- The command agents type on Windows has one rule in two places: `windowsCommand` in `src/send.ts` and `windows_command`
  in `cli/kanban_cli/texts/__init__.py`. `src/tests/launcher.test.ts` keeps them equal.
- The CLI runs on Linux and Windows. What only one of them has (`fcntl`, `dir_fd`, `O_NOFOLLOW`, `msvcrt`) sits behind
  `WINDOWS` in `storage.py`, never behind a `getattr` default that drops a check. Files are opened with
  `encoding="utf-8"` and written as bytes, so they are the same on both.
- Text meets WCAG 2.2 AA contrast in both themes (4.5:1, or 3:1 for large text), and icons that carry meaning, marks
  that show a state and focus rings reach 3:1. Two exceptions: placeholders stay lighter than typed text, at 3:1 or
  more, so an empty field never reads as filled in; and a text field's border is the theme's `--field-border`, which
  may fall below 3:1, since each field is identified by its label, placeholder, icon or button.
- Before calling a UI change done, run `npm run preview`, look at the shots of every state it touches, fix or
  explain each layout or contrast problem it prints, then delete `.preview/`.
- When Orca loads the plugin from the live clone (see Loading the plugin in Orca), a finished change goes there before it
  merges, so the user can test it themselves: check the branch out in the live clone, reload, and tell the user it is
  live and what to look at. When the clone is not on `main`, it holds another change: ask the user before replacing it.
  Once they have tested the change, or it has merged, switch the clone back to `main`, pull and reload. A branch that
  changes the board format or the store's files never goes there.
- The Claude review on the pull request is the review. Only text typed into a terminal or sent to an agent as a
  prompt, and file deletion, also get a second, independent review before they merge.

## Branches and pull requests

- Work goes on a branch off `main` named `<type>/<topic>`: `feat`, `fix`, `refactor`, `docs`, `ci` or `chore`, then
  two or three words in kebab case, such as `fix/search-padding` or `feat/optional-verdict`.
- Every branch lands through a pull request. CI and CodeQL must pass, and the Claude review runs on it.
- The title is `<type>: <imperative line>`, using the branch's type, for example `fix: Pad the search field`. The
  squash commit takes the PR title as its subject. `feat` and `fix` are what reach the changelog and the version;
  `feat!:` (or `fix!:`) marks a change that breaks existing boards or setups.
- The body says what changed and why in a few lines, then how it was checked. Leave out how the work went and any tool
  footers.

## Releases

release-please keeps a release PR open on `main` with the next version in `orca-plugin.json` and the `CHANGELOG.md`
entries since the last release. Merging it tags `vX.Y.Z` and publishes the GitHub release, and Orca's Git installs move
to that tag on `orca plugin update`. The version is never edited by hand.

The workflow needs the `RELEASE_PLEASE_TOKEN` secret: a fine-grained token for this repository only, with read and write
access to Contents and Pull requests. When it expires the workflow fails and the token is renewed.

## Loading the plugin in Orca

Orca loads the plugin from a second clone of the repository, `agent-kanban-live` beside the main checkout, kept on
`main`. Orca restarts a development plugin's worker on file changes under the folder it loads, and the `kanban`
launcher that agents run points at that folder's `cli/kanban`. Branches, worktrees and edits stay in the main checkout,
where they leave the running plugin and the agents' CLI alone. Below, `<live>` is the live clone's path.

```sh
git clone "$(git remote get-url origin)" <live>   # once
orca plugin dev unload .                          # once, if Orca loads this checkout
orca plugin dev load <live>                       # once; prints the --approve command with its fingerprint
git -C <live> pull --ff-only                      # after a merge to main
orca plugin dev reload <live>                     # after each change in the live clone; the approval stays
orca plugin dev reload <live> --approve           # when the manifest asks for new access
orca plugin validate . && orca plugin check .     # checks, in the main checkout
```

Commands that reach the running plugin take the live clone: `orca plugin dev reload`, `orca plugin dev request` (a
worker handler called the way a panel calls it) and approvals. Against the main checkout Orca answers
`plugin_not_found`. `orca plugin logs local.agent-kanban` names the plugin, not a folder. The checks need nothing loaded
and run in the main checkout: `npm run check`, `orca plugin test .`, `orca plugin validate .`, `orca plugin check .` and
`npm run preview`.

To try a branch in Orca before it merges, check its head out in the live clone (`git -C <live> fetch origin <branch>`,
then `git -C <live> switch --detach FETCH_HEAD`) and reload; agents then run that branch's CLI too. Afterwards,
`git -C <live> switch main` and reload again. A branch that changes the board format or the store's files stays out of
the live clone: its CLI would rewrite the real boards, and switching back to `main` does not undo that.

Orca asks the user to approve the access first (fingerprints look like `ap1-...`). The manifest
(`orca-plugin.json`) holds six grants:

| Grant | Used for |
|---|---|
| `trusted-worker` | The worker runs in Node with the user's access: it runs the CLI, reads and writes the store and the board's placeholder, and writes the launcher, and the skill once the person turns it on. |
| `storage:own` | The plugin's own key-value storage, for instance whether the person turned the agent skill on or off. |
| `workspace:read` | `workspace.list` and `workspace.readContext`: the focused workspace and its folder, to find its board. |
| `workspace:write` | `editor.open` (opening the kanban tab on the board's placeholder file) and `terminal.focus` (showing an agent's terminal, or a terminal session recorded on a card). |
| `agent:launch` | `agent.launch`: Send to agent starting a new agent with the card's prompt; with `agent:read`, prompting an existing chat through Orca's CLI (`orca agent list`, `orca agent send`); `agent.resume`: Resume on a closed terminal session of a card. |
| `agent:read` | `agents.list`: the live state of a card's sessions, and the picker's note about agents running in a terminal; `agent.status.changed` on the pages, and in the worker, which records on the card the agent session id Orca reports for a terminal. |

The sidebar panel and the kanban tab show the board of the focused workspace. The tab opens on
`.agent-kanban/Agent Kanban` in the focused workspace's own folder, a self-ignoring placeholder that
names the board's root.
