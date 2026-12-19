"""The help text (DOC), the guide for agents (PRIME) and the command line agents are told to run."""

import os
import shlex

from kanban_cli.storage import store

# The cli folder's own `kanban`, the command to name while the store has no launcher.
ENTRY = os.path.join(os.path.dirname(os.path.dirname(os.path.realpath(__file__))), "kanban")

DOC = """A personal task board kept in a central store (~/.local/share/agent-kanban, or $KANBAN_HOME).

The store holds registry.json (each registered folder and its board's name) and, per board,
<name>.json with its pending, progress, review and blocked cards and <name>.json.archive with its
done and archived cards; a board may have several registered folders (kanban link). The board is the one named by --board, else $KANBAN_FILE, else the one registered for
the nearest folder at or above the current directory. Every edit goes through this command; notes
append, never replace.

  kanban --board <name> <command> ...    a board command on the registered board <name>, from any folder
                                         (--board <name> or --board=<name>, before the command only)

  kanban                                 cards in flight and next up, by project
  kanban list [-p project] [-s status] [-a] every card (-a includes done and archived)
  kanban show <id>                       one card with its notes
  kanban add <project> <title> [--description text] [--model m] [--ref r] [--repo r] [--deps id,id] [--check text] [--parent id] [--phase p]
                                         (--phase defaults to the project's current phase)
  kanban move <id> <status> [<text>]     pending | progress | review | blocked | archived | done
                                         (a text is appended as a dated note "<status>: <text>", in the same write)
  kanban note <id> <text>                append a dated note
  kanban close <id> [<verdict>]          append the verdict, if any, and move to done
  kanban set <id> <field> <value>        title, description, model, ref, repo, deps, check, parent, project, phase
                                         (an empty value clears the field)
  kanban delete <id>                     remove the card for good; refused while another card names it in deps or parent
  kanban phase <project>                 the project's phases in order, with each one's state
  kanban phase <project> add <name>      append a phase; it takes the next number
  kanban phase <project> rename <p> <name>
  kanban phase <project> current <p>     the phase the project is in now
                                         (p: a phase's number or its name)
  kanban session <id> (--terminal <handle> | --chat <id>) [--pane <key>] [--workspace <id>] [--resume <id>] [--agent <name>] [--progress <status>]
                                         what the Orca panel runs after Send to agent: records the
                                         Orca session on the card; --progress <status> also moves the
                                         card to progress while it still has that status, one of
                                         pending, blocked or review (alone, it only moves it)
  kanban edit                            open the whole board, both files as one, in $EDITOR
  kanban where                           the registered folder, the board's name and its file
  kanban prime                           the guide for agents: what a board is, when and how to use it
  kanban init [name] [--nested]          register this folder with a new board (name: the folder's
                                         name; --nested: inside another registered folder)
  kanban link <name> [--nested]          register this folder as another root of the board <name>
                                         (--nested: inside another registered folder)
  kanban unlink                          take this folder out of the registry, with its tab
                                         placeholder; never the board, nor its only root

Inside Orca, move <id> progress records the agent session that runs it on the card (a terminal's
ORCA_TERMINAL_HANDLE, else a chat's ORCA_AGENT_SESSION_ID), once per conversation (the same agent
session id, or the same terminal or chat while its conversation is unknown); move, note, close and
set from a session already on the card fill in what its entry lacks, and from its terminal or chat
in another conversation add an entry for that conversation. show lists them.

-h or --help anywhere in the arguments prints the command's usage and changes nothing. Words after
-- are taken as they are: kanban add orca -- -h adds a card titled -h.
"""

PRIME = """Agent Kanban: how to keep the user's task board

What it is: the user's task board, which they watch in Orca (the Agent Kanban panel in the right
sidebar, and its tab). Each card has an id (web-12: project web, card 12), a short title, a
description, a check, a status and dated notes. Change it only through the commands below, never
by editing its files.

Which board: the one registered for the nearest folder at or above the current directory.
  {L} where                  the registered folder, the board's name and its file
  {L} --board <name> ...     a board command (not init, link, unlink) on <name>, from any folder
A card named to you with --board <name> lives on that board, whatever board this folder has:
while you work it, run every command as {L} --board <name> ..., list and add included.

When to act:
- The user asks you to track work ("track this", "add these to my board, to-do or task list",
  "make cards for ..."): add one card per piece of work, then tell them the ids.
- The user names a card id (web-12), or a message starts "Board card <id>:": read it with show,
  then work it as below.
- No board here and the user asked for tracking: run {L} init in the root of the repo or
  workspace (it registers that folder with a new board), then add the cards.
- Project: the repo's folder name, unless {L} list -a shows the board already uses another for it.
Planning, notes to yourself and listing files are not tracking. Unless the user asked you to track
work in this conversation or you are working a card, create no cards and no board.

Work for later, once the board is in play (the user asked you to track work in this
conversation, or you are working a card):
- The first time work for later comes up ("we'll need to look at X after this"), ask once:
  "Want a card for X?" Add nothing until they answer.
- Yes: add it. From then on in this conversation, add a card for each new piece of later work
  without asking, with one line saying so ("Added web-14 for the slow login page").
- No: offer no more cards in this conversation.

Problems in your way, once the board is in play: when something outside your task gets in the
way (a failing test, a bug, an error), run {L} list and look for a card on it before you
investigate. If one covers it, leave it to that card: say in your report that you hit it and
name the card, then carry on. If none does, it is work for later (above).

Phases, for users who keep roadmaps: a project's cards can sit in ordered phases. Create phases
only when the user asks for phases or a roadmap. When a plan clearly has stages, you may ask once
whether to set them up as phases; never create them unasked.
  {L} phase <project>                    the project's phases in order, with each one's state
  {L} phase <project> add "<name>"       append a phase; it takes the next number
  {L} phase <project> current <p>        the phase the project is in now (its number or name)
  {L} add <project> "<title>" --phase <p>   a card in phase p (without it: the current phase)

Writing a card (the panel renders Markdown in the description, the check and notes):
- Title: the work's name in a few words, like a commit subject, at most 60 characters
  ("Stale PR label on build alerts"). No causes, paths, fixes, asides in parentheses or
  step codes like [A7]: order goes in --deps, grouping in --parent or phases, the rest in
  the description. add refuses titles over 60.
- Description: what the work is and why, for whoever picks the card up: context, cause,
  files, plan. Short paragraphs, a list for several points, `code` for commands, paths and ids.
- Check: how to tell it is done: one sentence, or a short list of testable conditions.
- Repo (--repo): the folder name of the git repo the work happens in, usually the one you are
  in; several, comma separated. Set it whenever the work is in a repo: the panel uses it to show
  a workspace its project's cards.
- Ref (--ref): where the work comes from outside the board, if it does: the ticket's or issue's
  link when you have it (https://acme.atlassian.net/browse/ACME-123), else its key (ACME-123),
  another URL (a doc, an error report) or a GitHub owner/repo#12. Leave it out otherwise. The
  card it comes from goes in --parent, the cards it waits on in --deps (their ids), and the files
  it reads or changes (a plan, a spec) in the description. add and set refuse any other ref.
- Model (--model): who should do the work, the cheapest that will finish it in one go:
  you when only the user can do it (a decision, a login, a purchase); haiku for mechanical
  edits whose every change is spelled out; sonnet for a build with a spec and a clear check;
  opus for design, or decisions that cross several files or systems; main when the session
  that works the card should do it itself (back-and-forth with the user, coordination); fable
  only when the user asks for it. Set it on every card; a model the user names wins.
- Notes: the result first, in one sentence; a short list for several points. A few lines,
  not a report. A quoted argument can span lines:
    {L} note web-12 "Login fixed: the session cookie lacked SameSite.
    - added the flag to the cookie settings
    - the login tests pass"

Working a card:
1. {L} move <id> progress when you start it, and again when you take it up from review or blocked
   (a fix, review findings, what it waited on).
2. {L} note <id> "<what you did or found>" when you have a result (a part of the work done, a
   cause found); each note is dated. Note results, not plans: no note to say you started.
3. Set the status from the state of the work, not from the end of your turn:
   - progress: you and the user are going back and forth (updates, questions, answers), or you
     wait on CI, a review or a merge. A turn that ends on a question to the user stays here.
   - review: the work is done and the user still has to check or validate it (a pull request:
     open, checks passing, its merge left to the user). When you report that, {L} note <id> what
     you did and how you tested it against the card's check, then {L} move <id> review.
   - blocked: the work cannot go on without something outside you and this conversation (a
     decision the user will make later, a login, another card):
     {L} move <id> blocked "<what it waits on>" (the move saves the reason as a note).
   Never go from progress straight to done.
4. {L} close <id> "<verdict>" only when the card's check holds; say what you checked.
Who does the work, from the card's model:
- you: it is the user's own task. Say what they need to do, and do only the parts they ask you to.
- main, no model, or a change of a few small edits you can make from where you are: do it yourself.
- haiku, sonnet, opus or fable: hand it to one subagent on that model. Brief it with the card's
  description and check and what you already know (files, causes), so it does not search again;
  send follow-ups to that same subagent rather than a new one; check its result against the
  card's check without redoing its work. The card's notes and status stay with you.
- The user's own instructions about subagents win. When you cannot choose a subagent's model, do
  the work yourself.
Never move, note or close a card that was not named to you or added by you in this conversation,
and leave other people's and agents' cards alone.

Commands:
  {L}                                    cards in flight and next up
  {L} list [-p <project>] [-a]           every card (-a: done and archived too)
  {L} show <id>                          one card: its description, check and notes
  {L} add <project> "<title>" [--description "<what and why>"] [--check "<how to tell it is done>"] [--deps <id>,<id>]
                                         [--repo <repo>] [--ref <ref>] [--model <model>]
                                         [--parent <id>]
  {L} move <id> <status> ["<note>"]      pending, progress, review, blocked, archived or done, with an optional note
  {L} note <id> "<text>"                 append a dated note
  {L} close <id> "<verdict>"             append the verdict and move the card to done
  {L} set <id> <field> <value>           title, description, check, deps, repo, ref, model, parent, project, phase
  {L} init                               register the current folder with a new board
-h after any command prints its usage and changes nothing; {L} -h lists every command."""


def usage(cmd):
    """The docstring's lines for one command (with their continuation lines), or all of it."""
    lines, out, keep = DOC.strip().splitlines(), [], False
    for ln in lines:
        if ln.startswith("  kanban "):
            keep = ln.split()[1:2] == [cmd]
        elif not ln.startswith("    "):
            keep = False
        if keep:
            out.append(ln)
    return "\n".join(out) if out else DOC.strip()


def shown(path):
    """A path with the home folder as ~, as an agent types it."""
    home = os.path.expanduser("~").rstrip("/")
    return "~" + path[len(home) :] if home and path.startswith(home + "/") else path


def shell_word(path):
    """shown(path) as one shell word: quoted when it needs it, the leading ~/ left for the shell."""
    text = shown(path)
    return "~/" + shlex.quote(text[2:]) if text.startswith("~/") else shlex.quote(text)


def agent_cli():
    """The command agents run: the launcher Agent Kanban writes in the store (<store>/bin/kanban),
    which follows the plugin wherever it is loaded from; this file while there is none."""
    launcher = os.path.join(store(), "bin", "kanban")
    if os.path.isfile(launcher):
        return shell_word(launcher)
    home = os.environ.get("KANBAN_HOME")
    return (f"KANBAN_HOME={shlex.quote(home)} " if home else "") + shell_word(ENTRY)
