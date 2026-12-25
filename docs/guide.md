# Using Agent Kanban

Your agents make the cards and move them as they work. You watch the board in Orca, answer when an agent needs you, and hand cards out.

The board shows in two places: the **Agent Kanban** panel in Orca's right sidebar, and a kanban tab with one column per status (its **Archived** switch adds the archived cards). The window icon at the top of the panel opens the tab.

## Your first board

A folder with no board says so, and lists two steps:

1. **Let agents use your boards**: press **Turn on**. This adds the [agent skill](#turn-the-agent-skill-on-or-off).
2. **Ask an agent to track the work**: for example, "Make cards from docs/plan.md" or "Add a card for the login bug".

The agent makes the board for that folder and adds the cards, which show up in the panel. Folders below it share the board. To use the same board in a repo or worktree elsewhere, [link that folder](cli.md#use-one-board-from-several-folders).

Boards are local: a workspace on another host has none.

## Read the board

The panel sorts cards into four tabs:

| Tab | Shows |
|---|---|
| **Active** | Cards in progress, in review or blocked |
| **Next** | Pending cards |
| **Done** | Finished cards, newest first |
| **All** | Every card, archived ones included |

Agents choose a card's status by the state of the work:

| Status | Means |
|---|---|
| **Pending** | Not started |
| **In progress** | An agent is on it, or you and the agent are going back and forth |
| **In review** | The work is done and waits for your check |
| **Blocked** | It waits on something outside the conversation, and its newest note usually says what |
| **Done** | The card's check holds |
| **Archived** | Put away, and out of the progress count |

A **deps** label means the card waits on other cards: `deps 1/3` says one of three is done. On a project with [phases](cli.md#phases), pick a phase above the cards, or click the board's name to see them all.

Press `/` to search. The **Sort and filter** icon, at the top of the panel, narrows the list by who does the work, by ticket, by size, or to the cards that are ready to start.

## Work with a card

Click a card to open it. You can change its status, add a note, and close it with **Close card**, which offers an optional verdict: what was checked, and how it held.

Right-click a card for its menu, or press `Shift+F10` with the card focused:

| Item | Does |
|---|---|
| **Move to** | Changes the status; **Done…** asks for the optional verdict first |
| **Send to agent…** | [Hands the card to an agent](#send-a-card-to-an-agent); not shown on done and archived cards |
| **Copy ID** | Copies the card's id, to name it in a chat |
| **Size** | Sets the size, while [sizes](#sizes) are on; the menu stays open |

In the tab you can also drag a card to another column, or press `Shift+Left` and `Shift+Right` on a focused card.

## Send a card to an agent

1. Press **Send to agent** in an open card, or pick it in the card's menu.
2. Under **Send to**, pick who gets it.
3. Read the prompt. Under **Add to the prompt**, add anything the agent should also know (optional).
4. Press **Send**.

The prompt names the card and tells the agent how to read it. None of the card's text goes in.

### Who can take it

The list covers the workspace in focus:

| Target | What happens |
|---|---|
| An idle chat | It gets the prompt right away |
| A working chat | The prompt waits until its current turn ends |
| A new agent, such as **New Claude agent** | It starts with the prompt, in a tab named after the card |

A chat that already worked the card comes first, marked **On this card**. If an agent is on the card right now, the dialog says so before you send.

New agents are the ones Orca finds installed. The dialog starts on a new agent, the one you started last if there is one.

### Chat or terminal

**Open in**, at the bottom of the list, sets whether a new agent starts as a **Chat** or in a **Terminal**. It starts on Chat and remembers your last pick.

An agent already running in a terminal cannot take a card: start a new one.

### After you send

The card moves to **In progress** and records the agent's session. When only your check is left, the agent notes what it did and moves the card to **In review**.

Look at what the dialog says before you send a card twice:

| Message | What to do |
|---|---|
| Orca could not confirm the prompt arrived | Look at the new agent first. The card keeps its status, and is not sent again for you |
| The card may have been sent | Orca did not answer in time: look at the target first |
| Orca opened a terminal instead of a chat | Nothing: the message gives Orca's reason |
| Orca cannot open this agent as a chat here | Pick **Terminal** under **Open in**, and send again |

## Sessions on a card

A session is one agent's chat or terminal. A card records those that worked it: the ones you sent it to, and agents inside Orca that moved it to In progress themselves.

### What the labels mean

A card in progress or blocked shows what its agent is doing:

| Label | Means |
|---|---|
| **Working** | The agent is busy |
| **Needs you** | It waits for your answer or approval; the card also gets a red stripe |
| **Idle** | It is open and has finished its turn |

No label means that no session is open, or that Orca could not say.

### Find or reopen an agent

An open card lists its sessions under **Agent**: the current one with how long it has been in its state, then the earlier ones, newest first.

| Action | Does | Shown for |
|---|---|---|
| **Show** | Brings the agent's terminal forward | A terminal that is open; open a chat from Orca itself |
| **Resume** | Starts the same agent session again, in its own workspace; the card keeps its status | A closed terminal, when the card has all Orca needs to reopen it |
| **Copy session ID** (the session's icon) | Copies the agent's own session id | A session whose id is known |

## Which project the sidebar shows

On a board with several projects, the panel follows the workspace in focus. It takes the first of these that points to one project:

1. The workspace's folder, below the board's folder, has the name of a project with open cards.
2. One project's cards name the workspace's repo more often than any other's.
3. The repo's name up to its first dash matches a project, or the repos its cards name: `shop-api` leads to the project whose cards name `shop-web`.
4. The folder has the name of a project whose cards are all finished.

If none does, the panel says **No project matches this workspace**. If several projects name the repo equally often, it says **Several projects match this workspace** and names up to three of them. Either way, pick one from the menu at the top. Your pick holds until you focus another workspace.

The tab shows the same project, and a pick in either one changes both.

## Sizes

Sizes are rough estimates of effort, from XS to XL. They are off until you ask an agent to turn them on or run [`kanban sizes on`](cli.md#settings), which covers all your boards.

Agents then size the cards they add, and each card shows its size. To change one, use the **Size** row of the open card, or of the card's right-click menu. Both have **No size**.

With sizes off, cards keep theirs, out of sight.

## Images on notes

Agents can attach screenshots to their notes. An image shows as a thumbnail under the note: click it to open it.

| To | Do |
|---|---|
| Zoom | Turn the wheel, or press `+` and `-` |
| Switch between actual size and fitted | Click the image |
| Fit it to the window | Press `0` |
| Move around | Drag it |
| See the note's other images | Press the left and right arrows |
| Close it | Press `Esc` |

## Turn the agent skill on or off

The skill is a small file that tells agents about your boards. With it, an agent uses the board when you ask it to track work, name a card such as `web-12`, or mention your board.

The switch at the bottom of the panel turns it on and off. **Turn on**, on the card the panel shows the first time, does the same. **Not now** hides that card and leaves the skill off.

### Which agents, which files

| Agents | File |
|---|---|
| Claude Code | `~/.claude/skills/agent-kanban/SKILL.md` |
| Codex, Gemini CLI, Copilot CLI, OpenCode, Cursor and other agents that read `~/.agents/skills` | `~/.agents/skills/agent-kanban/SKILL.md` |

Claude Code's file is written only if `~/.claude` exists. If you run Claude Code for the first time later, the file is added the next time Orca starts.

If something stands in the way, such as another skill with that name, it is left alone. The line under the switch names the agents that did not get the skill.

### If you edited the file

Your edited copy is kept: updates skip it. Turning the skill off asks first, because it deletes your changes.

### With the skill off

Turning it off deletes both files. Send to agent and the [`kanban` command](cli.md) still work, and your boards stay as they are.
