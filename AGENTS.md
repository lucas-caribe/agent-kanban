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
| `ui/` | The sandboxed pages: the sidebar (`sidebar.html`) and the kanban tab (`kanban.html`), with `app.ts`, `store.ts`, `view.ts`, `model.ts`, `images.ts` (loads the open card's images), `zoom.ts` (zooming and dragging the open image) and the fonts. |
| `scripts/` | `agent-checks.sh`, the live check with fresh Claude sessions; `preview.sh` and `preview/`, every page state rendered, screenshotted, and checked for layout and contrast (`pages.ts` builds them, `tests/pages.test.ts` keeps them in step with `ui/view.ts`, `shoot.mjs` shoots them with Playwright core, `layout.ts` measures each page and turns the measurements into problem lines, tested by `tests/layout.test.ts`; `contrast.ts` does the same for contrast, tested by `tests/contrast.test.ts`); `store-images.sh` and `store-images/`, the generator of the store images in `images/` (`demo.ts` builds the demo board with the real CLI, `frames.ts` has one frame per image, `tests/frames.test.ts` keeps them in step with the manifest, `frame.css` holds the frames' shared styles); `chrome.sh`, the Chromium lookup both screenshot scripts share (`preview.sh` hands its result to Playwright core as the executable, so no browser is downloaded). |
| `images/`, `icons/` | Store listing images and panel icons. |
| `.orca/`, `node_modules/` | Generated (`orca plugin types .`, `npm install`) and ignored. Dev tools only: the plugin needs neither at runtime. |

Tests are `*.test.ts` files in a `tests/` folder inside the folder of the code they test (`src/tests/`, `ui/tests/`,
`scripts/preview/tests/`, `scripts/store-images/tests/`); the CLI also has `cli/tests/test_kanban.py`.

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
```

`npm run check` needs `ruff` and `shellcheck` on PATH (`uv tool install ruff shellcheck-py`). Without
`shellcheck` the launcher test skips with a message.

`scripts/agent-checks.sh [--model haiku|sonnet|opus]` starts real `claude` sessions in throwaway repos, on Sonnet
unless `--model` names another model, so it spends tokens and takes minutes. After a change to the skill, `kanban
prime` or the launcher, run the checks that change touches: `ONLY="<function> ..." scripts/agent-checks.sh`, where
each function is the first word after `check` in `all_checks` at the end of the script (`ONLY="later_no send_check"`);
any other name stops the script with the list of checks. Run the full suite only when a change reworks the guide or the
skill broadly, and never on every edit.

`npm run preview` renders every page state with the real markup and stylesheet and shoots them with one Chromium
driven by Playwright core (`PREVIEW_CHROME`, then Playwright's headless shell, then `chromium` or Chrome on PATH). It
prints each shot's path and, indented below it, the layout problems found in that page: the page or an element
scrolling sideways (apart from the scrollers by design listed in `scripts/preview/layout.ts`), an element reaching past
the window's left or right edge, and a vertical scroller whose content sits unevenly between its left edge and its
scrollbar (again apart from the scrollers by design, which scroll both ways). Below them come the contrast problems
(`scripts/preview/contrast.ts`), in every state, the `-light` ones included. axe-core's `color-contrast` rule checks
the text against WCAG AA (4.5:1, or 3:1 for large text): a failing element prints its ratio, the ratio it needs, its
colours and its font, and text axe cannot measure prints `needs review` with axe's reason. Each review is settled by
making the text measurable or by listing it with its reason in `CONTRAST_BY_DESIGN` (text checked by hand) or `COVERS`
(elements that lie over text on purpose, such as the sidebar's sticky header and the open send menu). Icons, status
marks, switch knobs, the dashed border of a card whose move is being saved, the ring of a pressed toggle (the sort and
filter panel's, and a segmented control's picked option), and the focus ring need 3:1 against what they sit on (WCAG
1.4.11, which axe does not check): a failing one prints `icon`, `status`, `switch`, `border`, `pressed` or `ring
contrast` with its ratio and colours, and a picked option with no ring is a `pressed contrast` problem too;
`MARKS_BY_DESIGN` lists the ones left out. Text field borders are not measured:
each field is known by its label, placeholder, icon or button, so under WCAG 1.4.11 its border is decoration.
Placeholders, which axe does not measure, need 3:1 against their field and print `placeholder contrast` when they fall
short: they are the one text left lighter than 4.5:1, so that they do not read as typed text. Disabled controls are
exempt. The light states use Orca's light theme variables, the dark ones its dark theme (`THEME` in
`scripts/preview/pages.ts`). The last line counts the shots and those with layout or contrast
problems, and the exit status is 1 when there is any. The optional argument keeps the states whose name contains it.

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
  more, so an empty field never reads as filled in; and a text field's border stays at the theme's border, since each
  field is identified by its label, placeholder, icon or button.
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
