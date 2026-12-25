"""The board's data: statuses, models, sizes and fields, cards, the Orca sessions that worked them
and each project's phases."""

import re
import sys
from datetime import datetime

from kanban_cli.texts import agent_cli

STATUSES = ["progress", "review", "blocked", "pending", "archived", "done"]
MODEL_MAX = 20
# The tiers the guide sorts work into: a tier's name is not a model.
TIERS = ["light", "standard", "strong", "max"]
MODEL_SHAPE = re.compile(r"[a-z0-9]+(?:[.-][a-z0-9]+)*")
SIZES = ["XS", "S", "M", "L", "XL"]
FIELDS = [
    "title",
    "description",
    "model",
    "size",
    "ref",
    "repo",
    "deps",
    "check",
    "parent",
    "project",
    "phase",
]
TITLE_MAX = 60


DESCRIPTION_MAX = 4000


def checked_description(text):
    """The description, or an exit when it is longer than the panel carries."""
    if len(text) > DESCRIPTION_MAX:
        sys.exit(
            f"kanban: A description is at most {DESCRIPTION_MAX} characters (this one has "
            f"{len(text)}). Keep the details that matter; put the rest in notes."
        )
    return text


def checked_title(title, cmd, cid=None):
    """The title stripped, or an exit when it is not a short name: a long title and a title with a
    line break are refused, whichever command carries them (cmd: add or set)."""
    title = title.strip()
    if not title:
        sys.exit("kanban: A title cannot be empty.")
    if "\n" in title or "\r" in title:
        sys.exit("kanban: A title is one line.")
    if len(title) > TITLE_MAX:
        how = '--description "..."' if cmd == "add" else f'kanban set {cid} description "..."'
        sys.exit(
            f"kanban: A title is a short name, at most {TITLE_MAX} characters (this one has "
            f"{len(title)}). Put the details in the description: {how}. {agent_cli()} prime cards "
            "has the rules for writing a card."
        )
    return title


def checked_model(model):
    """The model stripped and in lower case, or an exit when it is not a short name: you, main, or
    a model's short name of letters and digits, joined by single dots or
    hyphens, at most MODEL_MAX characters. An empty model is returned empty (it clears the
    model)."""
    model = model.strip().lower()
    if model in TIERS:
        sys.exit(
            f"kanban: {model} is a tier, not a model. Write the short name of your own model of "
            "that tier."
        )
    if model and (len(model) > MODEL_MAX or not MODEL_SHAPE.fullmatch(model)):
        sys.exit(
            "kanban: A model is you, main, or a model's short name: letters and digits, joined "
            f"by dots or hyphens, at most {MODEL_MAX} characters. "
            f"{agent_cli()} prime cards says who each model is for."
        )
    return model


REF_SHAPES = re.compile(
    r"[A-Z][A-Z0-9_]+-\d+|(?i:https?)://\S+|[A-Za-z0-9-]+/[A-Za-z0-9._-]+#\d+",
)


def checked_ref(ref, cmd, cid=None):
    """The ref stripped, or an exit when it is not a ticket key, a URL or a GitHub owner/repo#n.
    An empty ref is returned empty (it clears the ref). cmd: add or set."""
    ref = ref.strip()
    if not ref or REF_SHAPES.fullmatch(ref):
        return ref
    if cmd == "add":
        sys.exit(
            "kanban: A ref is a ticket key (ACME-123), a URL or a GitHub owner/repo#12; leave it "
            "out when there is none. Put the card the work comes from in --parent, the cards it "
            "waits on in --deps (their ids), and files in --description."
        )
    sys.exit(
        "kanban: A ref is a ticket key (ACME-123), a URL or a GitHub owner/repo#12. Put the card "
        f"the work comes from in its parent (kanban set {cid} parent <id>), the cards it waits on "
        f"in its deps (kanban set {cid} deps <id>,<id>), and files in its description (set "
        "replaces the description, so keep its text)."
    )


def checked_deps(value, board, cmd, cid=None):
    """The deps listed in value (comma separated, stripped, empties dropped), or an exit when one
    is not the id of a card on the board, in either file, or is the card itself. An empty value
    gives an empty list (it clears the deps). cmd: add or set."""
    deps = list(dict.fromkeys(d.strip() for d in value.split(",") if d.strip()))
    if cid is not None and cid in deps:
        sys.exit(
            f"kanban: {cid} cannot wait on itself; nothing was changed. Its deps name other cards."
        )
    unknown = [f'"{d}"' for d in deps if board.find(d) is None]
    if not unknown:
        return deps
    names = ", ".join(unknown)
    lead = f"no card {names}" if len(unknown) == 1 else f"no cards {names}"
    if cmd == "add":
        sys.exit(
            f"kanban: {lead} on this board; nothing was added. --deps takes the ids of cards on "
            "this board that the new card waits on, comma separated (kanban list shows them; add "
            "a missing card before this one). The ticket the work comes from goes in --ref, and "
            "anything it waits on outside the board in --description."
        )
    sys.exit(
        f"kanban: {lead} on this board; nothing was changed. A card's deps are the ids of cards "
        f"on this board it waits on (kanban set {cid} deps <id>,<id>; kanban list shows them, "
        "and kanban add makes a missing one). "
        f"The ticket the work comes from goes in its ref (kanban set {cid} ref <ticket>), and "
        "anything it waits on outside the board in its description (set replaces the "
        "description, so keep its text)."
    )


def checked_parent(value, board, cmd, cid=None):
    """The parent's id stripped, or an exit when it is not the id of a card on the board, in either
    file, or is the card itself. An empty value is returned empty (it clears the parent). cmd: add
    or set."""
    parent = value.strip()
    if not parent:
        return parent
    if parent == cid:
        sys.exit(
            f"kanban: {cid} cannot be its own parent; nothing was changed. Its parent names "
            "another card."
        )
    if board.find(parent) is not None:
        return parent
    if cmd == "add":
        sys.exit(
            f'kanban: no card "{parent}" on this board; nothing was added. --parent takes the id '
            "of the card on this board that the new card comes from (kanban list shows them; add "
            "a missing card before this one)."
        )
    sys.exit(
        f'kanban: no card "{parent}" on this board; nothing was changed. A card\'s parent is the '
        f"id of the card on this board it comes from (kanban set {cid} parent <id>; kanban list "
        "shows them, and kanban add makes a missing one)."
    )


PHASE_STATES = {"done": "done", "current": "current", "todo": "not started"}


def phases_of(data, project):
    """A project's phases ({'phases': [{'n', 'name'}], 'current': n or None}); a project without
    any, or a board from before phases, has an empty list."""
    p = (data.get("projects") or {}).get(project) or {}
    return {"phases": list(p.get("phases") or []), "current": p.get("current")}


def phase_of(data, project, value):
    """The number of the project's phase named by its number or its name (any case)."""
    phases = phases_of(data, project)["phases"]
    if not phases:
        sys.exit(f"kanban: project {project} has no phases (kanban phase {project} add <name>)")
    for p in phases:
        if str(p["n"]) == value.strip() or p["name"].lower() == value.strip().lower():
            return p["n"]
    sys.exit(
        f"kanban: project {project} has no phase {value}; its phases: "
        + ", ".join(f"{p['n']} {p['name']}" for p in phases)
    )


def phase_states(data, project, archived=()):
    """Each phase with its state, as the board's phase row shows it: the current one is current;
    another is done once it has cards and each is done or archived; the rest are not started. A card
    without a phase counts in the one the project opens on: the current one, else the first.
    archived: the archive's counts, rows of [project, phase or None, done, archived]."""
    ph = phases_of(data, project)
    home = (
        ph["current"]
        if any(p["n"] == ph["current"] for p in ph["phases"])
        else (ph["phases"] or [{"n": None}])[0]["n"]
    )
    out = []
    for p in ph["phases"]:
        mine = [
            c
            for c in data["cards"]
            if c["project"] == project
            and (c.get("phase") if isinstance(c.get("phase"), int) else home) == p["n"]
        ]
        rows = [
            r
            for r in archived
            if r[0] == project and (r[1] if isinstance(r[1], int) else home) == p["n"]
        ]
        done = sum(c["status"] == "done" for c in mine) + sum(r[2] for r in rows)
        shelved = sum(c["status"] == "archived" for c in mine) + sum(r[3] for r in rows)
        total = len(mine) + sum(r[2] + r[3] for r in rows)
        finished = total > 0 and all(c["status"] in ("done", "archived") for c in mine)
        state = "current" if p["n"] == ph["current"] else "done" if finished else "todo"
        out.append((p, state, done, total - shelved))
    return out


def phase_name(name):
    name = " ".join(name.split())
    if not name or name.isdigit():
        sys.exit("kanban: a phase name has a letter in it, so it never reads as a number")
    return name


# A session entry's keys after kind, at and via, in the order the board file keeps them.
SESSION_KEYS = ["agent", "workspace", "worktree", "chat", "terminal", "pane", "resume"]
SESSION_VALUE_MAX = 1024


def caller_session(env):
    """The Orca session this process runs in, as a card's session entry without at and via, or None
    outside Orca. A terminal agent has ORCA_TERMINAL_HANDLE (and its pane and workspace); a chat has
    ORCA_AGENT_SESSION_ID. Claude Code's own session id (CLAUDE_CODE_SESSION_ID) is the one Orca
    resumes it by; the plugin's worker records other agents' ids as Orca reports them (src/live.ts
    fillsOf). ORCA_WORKSPACE_ID is the workspace's worktree id (`<repo-uuid>::<path>` for a git
    worktree), not always the id Orca's host workspace.list gives, so it is kept as `worktree`."""
    if env.get("ORCA_TERMINAL_HANDLE"):
        found = {
            "kind": "terminal",
            "terminal": env["ORCA_TERMINAL_HANDLE"],
            "pane": env.get("ORCA_PANE_KEY"),
            "worktree": env.get("ORCA_WORKSPACE_ID"),
        }
    elif env.get("ORCA_AGENT_SESSION_ID"):
        found = {"kind": "chat", "chat": env["ORCA_AGENT_SESSION_ID"]}
    else:
        return None
    if env.get("CLAUDE_CODE_SESSION_ID"):
        found.update(agent="claude", resume=env["CLAUDE_CODE_SESSION_ID"])
    return {k: v for k, v in found.items() if v}


def same_place(entry, session):
    """Whether entry has session's terminal handle or chat."""
    return any(session.get(k) and entry.get(k) == session[k] for k in ("terminal", "chat"))


def entry_of(sessions, session):
    """The card's entry for session, one entry per agent conversation. A write that names its
    conversation (resume) is the entry with the same resume, wherever that conversation runs now,
    else the newest entry of the same terminal or chat that has no resume yet (a send recorded
    before the conversation was known). A write without resume is the newest entry of the same
    terminal or chat. None when no entry is it."""
    if session.get("resume"):
        found = next((e for e in sessions if e.get("resume") == session["resume"]), None)
        if found is not None:
            return found
        return next(
            (e for e in reversed(sessions) if same_place(e, session) and not e.get("resume")), None
        )
    return next((e for e in reversed(sessions) if same_place(e, session)), None)


def link_session(target, session, via, add):
    """Fills in the keys the card's entry for session (entry_of) lacks. When the card has no entry
    for it, appends one dated now if add is true or the card already has an entry of the same
    terminal or chat (one that came back to the card in another conversation). Entries stay oldest
    first. An entry found by its agent session id in another terminal takes that terminal, its pane
    (one the write lacks is dropped), and its workspace and worktree when the write names either; a
    move that names neither stays in the entry's workspace, as Resume reopens a session there. A
    chat's write that names no conversation drops the resume of the entry it finds: a send to a
    chat never knows the chat's conversation (Orca gives none), so the entry follows the chat's
    live state until the next write that names a conversation fills it in on the same entry. A
    terminal's write without one leaves the resume as it is: its entry follows the terminal's row
    whenever that row names no conversation."""
    sessions = target.get("sessions") or []
    entry = entry_of(sessions, session)
    if entry is not None:
        if session["kind"] == "chat" and not session.get("resume"):
            entry.pop("resume", None)
        moved = session.get("terminal") and entry.get("terminal") not in (None, session["terminal"])
        if moved:
            entry["terminal"] = session["terminal"]
            entry.pop("pane", None)
            if session.get("workspace") or session.get("worktree"):
                entry.pop("workspace", None)
                entry.pop("worktree", None)
        for k in SESSION_KEYS:
            if session.get(k) and not entry.get(k):
                entry[k] = session[k]
        ordered = {k: entry[k] for k in ["kind", "at", "via", *SESSION_KEYS] if k in entry}
        merged = {**ordered, **entry}
        entry.clear()
        entry.update(merged)
        return
    if not (add or any(same_place(e, session) for e in sessions)):
        return
    entry = {"kind": session["kind"], "at": datetime.now().strftime("%Y-%m-%d %H:%M"), "via": via}
    entry.update({k: session[k] for k in SESSION_KEYS if session.get(k)})
    target["sessions"] = sessions + [entry]
