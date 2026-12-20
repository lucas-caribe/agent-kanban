# Agent Kanban

[![CI](https://github.com/lucas-caribe/agent-kanban/actions/workflows/ci.yml/badge.svg)](https://github.com/lucas-caribe/agent-kanban/actions/workflows/ci.yml)

With agents doing the work, the hard part is knowing where it stands. Agent Kanban is the board they keep for you.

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

Orca lists the access the plugin asks for and prints the command that approves it. Approving lets the plugin run with your user's access, so it can keep your boards and hand cards to your agents. It needs Orca 1.4.291 or later and Python 3, on your `PATH` as `python3`.

## Agents

Agents reach your boards through a Claude skill that you turn on in the panel: press **Turn on** on the card it shows the first time (or on the first step of a folder with no board), or use the switch in its footer at any time. The skill is one file, `~/.claude/skills/agent-kanban/SKILL.md`, and Claude uses it when you ask it to track work or name a card. Turning the switch off removes the file. Send to agent and the `kanban` command work without it. An agent makes the board for a folder the first time you ask it to track work there. To make one yourself, run `kanban init` in the folder (the [CLI reference](docs/cli.md) shows how to call it).

## Sizes

Sizes are off by default. Ask an agent to turn on card sizes, or run `~/.local/share/agent-kanban/bin/kanban sizes on`. From then on, agents give each card they add a size from XS to XL, and the board shows it on the card. You change a size from the Size row of a card's detail. Sizing asks a little more of agents: they read a short size guide when they add cards, and set a size on each one. The same command with `off` turns them off again.

## Your data

Boards live in `~/.local/share/agent-kanban`, outside your repos. A repo gets only a small `.agent-kanban` folder that keeps itself out of git.

## Learn more

Agents drive the board through a bundled command, `~/.local/share/agent-kanban/bin/kanban`, and its `-h` lists everything. The [CLI reference](docs/cli.md), which also shows how to call it as plain `kanban`, and [how the plugin works](docs/internals.md) go deeper.

## Develop

Working on the plugin? Start with [AGENTS.md](AGENTS.md).

## License

MIT, see [LICENSE](LICENSE).
