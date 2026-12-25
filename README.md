# Agent Kanban

[![CI](https://github.com/lucas-caribe/agent-kanban/actions/workflows/ci.yml/badge.svg)](https://github.com/lucas-caribe/agent-kanban/actions/workflows/ci.yml)

With agents doing the work, the hard part is knowing where it stands. Agent Kanban is the board they keep for you.

**Works with** ![Claude Code](https://img.shields.io/badge/Claude_Code-B5562F?logo=claude&logoColor=white) ![Codex](https://img.shields.io/badge/Codex-555555) ![Gemini CLI](https://img.shields.io/badge/Gemini_CLI-4C5FD5?logo=googlegemini&logoColor=white) ![Copilot CLI](https://img.shields.io/badge/Copilot_CLI-555555?logo=githubcopilot&logoColor=white) ![OpenCode](https://img.shields.io/badge/OpenCode-555555?logo=opencode&logoColor=white) ![Cursor](https://img.shields.io/badge/Cursor-555555?logo=cursor&logoColor=white) and any other agent that reads skills from `~/.agents/skills`.

![The Agent Kanban icon, name, tagline "Stop asking agents for status" and status color bar, beside the kanban tab of the demo board lumen](images/cover.webp)

| | |
|---|---|
| ![An agent chat turning docs/launch-plan.md into four cards in phase 3 with kanban add, beside the kanban tab showing them under Pending](images/plans.webp) | ![A terminal where an agent runs kanban show web-7, kanban note and kanban move to review, beside the sidebar panel showing card web-7 in review with the note](images/cli.webp) |
| ![Card web-6 with Send to agent open: an idle Claude chat as the target, the prompt naming the card, board and kanban command, and a field to add to it](images/send-to-agent.webp) | ![The kanban tab on the demo board lumen: its three phases, phase 2's progress bar, and cards under Pending, In progress, In review, Blocked and Done](images/board.webp) |
| ![The sidebar panel on the demo board lumen, project web: its three phase steps, phase 2's progress bar and the Active tab listing the cards in progress](images/sidebar.webp) | ![The kanban tab on the demo board lumen with a size from XS to XL on each card, beside card web-6 in the sidebar with its size menu open on M](images/sizes.webp) |

## How it works

1. **Plan with an agent.** Point it at a plan, or talk the work through. It turns the work into cards, and into phases when the work has stages.
2. **Keep talking.** Agents move their cards as they work. When new work comes up, the agent offers a card the first time, then adds them on its own once you've said yes.
3. **Hand off and check in.** Send a card to an agent from the board. Look up to see what's stuck.

Using Jira or another tracker? Point the agent at a ticket too.

## Install

```sh
orca plugin install lucas-caribe/agent-kanban
```

Orca lists the access the plugin asks for and prints the command that approves it. Approving lets the plugin run with your user's access, so it can keep your boards and hand cards to your agents. It needs Orca 1.4.291 or later and Python on your `PATH`:

| System | Python | |
|---|---|---|
| Linux | Python 3, as `python3` | Tested |
| Windows | 3.10 or later, as `python`, `py` or `python3` | Tested |
| macOS | Python 3, as `python3` | Runs the same code as Linux, not tested |

## Agents

Agents reach your boards through a skill that you turn on in the panel: press **Turn on** on the card it shows the first time (or on the first step of a folder with no board), or use the switch in its footer at any time. The skill is one file, written to `~/.claude/skills/agent-kanban/SKILL.md` for Claude Code (once Claude Code has run on this machine) and to `~/.agents/skills/agent-kanban/SKILL.md` for the others, and an agent uses it when you ask it to track work or name a card. Turning the switch off removes both. Send to agent starts any agent Orca has installed, and a card's Resume reopens a session of any agent Orca can resume. Send to agent and the `kanban` command work without the skill. An agent makes the board for a folder the first time you ask it to track work there. To make one yourself, run `kanban init` in the folder (the [CLI reference](docs/cli.md) shows how to call it).

## Sizes

Sizes are off by default. Ask an agent to turn on card sizes, or run `kanban sizes on`. From then on, agents give each card they add a size from XS to XL, and the board shows it on the card. You change a size from the Size row of a card's detail. Sizing asks a little more of agents: they read a short size guide when they add cards, and set a size on each one. `kanban sizes off` turns it off again.

## Your data

Boards live in `~/.local/share/agent-kanban`, outside your repos. A repo gets only a small `.agent-kanban` folder that keeps itself out of git.

## Learn more

Agents drive the board through a bundled `kanban` command, and `kanban -h` lists everything. The [CLI reference](docs/cli.md) and [how the plugin works](docs/internals.md) go deeper.

## Develop

Working on the plugin? Start with [AGENTS.md](AGENTS.md).

## License

MIT, see [LICENSE](LICENSE).
