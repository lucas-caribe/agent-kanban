"""The board commands, one function each. A command takes a Call: the board file, its loaded data
and the words after the command; it saves the board itself when it changes it."""

import contextlib
import filecmp
import json
import os
import re
import secrets
import shlex
import shutil
import subprocess
import sys
import tempfile
from datetime import datetime

from kanban_cli.board import (
    FINISHED,
    archive_path,
    combined,
    lock_board,
    release_board,
    save_board,
    save_combined,
    twice,
)
from kanban_cli.images import added_images, drop_unnamed, images_of
from kanban_cli.model import (
    FIELDS,
    PHASE_STATES,
    SESSION_VALUE_MAX,
    SIZES,
    STATUSES,
    caller_session,
    checked_deps,
    checked_description,
    checked_model,
    checked_parent,
    checked_ref,
    checked_title,
    link_session,
    phase_name,
    phase_of,
    phase_states,
    phases_of,
)
from kanban_cli.programs import on_path
from kanban_cli.storage import (
    WINDOWS,
    Refused,
    read_registry,
    registered_at,
    set_sizes,
    sizes_on,
    valid_name,
    write_json,
)
from kanban_cli.texts import PRIME_PARTS, agent_cli, board_cli, read_text, shown, usage
from kanban_cli.views import (
    listed,
    print_card,
    print_cards,
    print_in_flight,
    print_list_json,
    print_show_json,
)


class Call:
    """What a command gets: the board file, the board (board.py) and its active file's data, the
    words after the command, the flags list and add read (o), whether --json was given and the
    paths of note's --image flags."""

    def __init__(self, path, board, rest, o=None, as_json=False, images=()):
        self.path, self.board, self.data, self.rest = path, board, board.data, rest
        self.o, self.as_json, self.images = o or {}, as_json, images


def need(cmd, words, *names):
    """An exit with the command's usage when words is shorter than names, saying what is missing."""
    missing = names[len(words) :]
    if missing:
        sys.exit(f"kanban: {cmd} needs {' and '.join(missing)}; nothing was changed\n{usage(cmd)}")


def sizes(words):
    """kanban sizes [on|off]: whether sizes are on for every board of the store (off unless the
    store's settings say so)."""
    if len(words) > 1 or (words and words[0] not in ("on", "off")):
        sys.exit(usage("sizes"))
    if words:
        set_sizes(words[0] == "on")
    print(f"sizes: {'on' if sizes_on() else 'off'}")


def prime(words):
    """The guide (no word) or one of its parts (cards, phases), then where this folder stands. The
    cards part also gives the sizes when the store has them on."""
    if len(words) > 1 or (words and words[0] not in PRIME_PARTS):
        sys.exit(f"kanban: prime takes one of its parts, {' or '.join(PRIME_PARTS)}, or nothing")
    text = read_text(words[0] if words else "prime")
    if words == ["cards"] and sizes_on():
        text += "\n" + read_text("sizes")
    print(text.replace("{L}", agent_cli()))
    cwd = os.path.realpath(os.getcwd())
    root, name = registered_at(cwd, read_registry())
    print()
    print(
        f"Here ({shown(cwd)}): board {name}, registered at {shown(root)}."
        if root
        else f"Here ({shown(cwd)}): no board yet."
    )


def cmd_default(c):
    print_in_flight(c.board, sizes_on())


def cmd_list(c):
    # Done and archived cards sit in the archive, read only for -a or a -s that names them.
    status = c.o.get("s")
    if status is not None and status not in STATUSES:
        sys.exit(f"kanban: status is one of {', '.join(STATUSES)}")
    pool = [] if status in FINISHED else c.data["cards"]
    if status in FINISHED or ("-a" in c.rest and status is None):
        pool = pool + c.board.archive()
    cards = listed(pool, c.o, c.rest)
    if c.as_json:
        print_list_json(c.board, cards, sizes_on())
    else:
        print_cards(cards, sizes_on())


def cmd_show(c):
    need("show", c.rest, "a card id")
    if c.as_json:
        print_show_json(c.board, c.rest[0])
    else:
        print_card(c.data, c.path, c.board.card(c.rest[0]))


def next_number(board, project):
    """The number after the highest <project>-<n> id on the board, in either file or among the
    deleted cards' ids. Every card counts, whatever its project now is: a card moved to another
    project keeps its id, and an id is never given to a second card."""
    taken = re.compile(re.escape(project) + r"-(\d+)")
    ids = [str(x.get("id", "")) for x in board.data["cards"]] + sorted(board.archived_ids())
    ids += [x for x in board.data.get("deleted", []) if isinstance(x, str)]
    nums = [int(m.group(1)) for x in ids if (m := taken.fullmatch(x))]
    return 1 + max(nums, default=0)


def checked_size(value):
    """The size in upper case, or an exit when it is not one of SIZES (lower case is accepted)."""
    size = value.strip().upper()
    if size not in SIZES:
        sys.exit(f"kanban: size is one of {', '.join(SIZES)}")
    return size


def cmd_add(c):
    o, data = c.o, c.data
    if c.rest and not c.rest[0].strip():
        sys.exit("kanban: a card needs a project; nothing was added")
    need("add", c.rest, "a project", "a title")
    project = c.rest[0]
    title = checked_title(" ".join(c.rest[1:]), "add")
    model = checked_model(o["model"]) if o.get("model") else None
    size = checked_size(o["size"]) if o.get("size") else None
    # A new card of a project with phases lands in the current one unless --phase names another.
    phase = (
        phase_of(data, project, o["phase"])
        if o.get("phase")
        else phases_of(data, project)["current"]
    )
    ref = checked_ref(o["ref"], "add") if o.get("ref") else None
    deps = checked_deps(o["deps"], c.board, "add") if o.get("deps") else []
    parent = checked_parent(o["parent"], c.board, "add") if o.get("parent") else None
    n = next_number(c.board, project)
    new = {
        "id": f"{project}-{n}",
        "project": project,
        "title": title,
        "description": checked_description(o["description"]) if o.get("description") else None,
        "status": "pending",
        "model": model,
        "size": size,
        "ref": ref,
        "repo": o.get("repo"),
        "parent": parent,
        "deps": deps,
        "check": o.get("check"),
        "phase": phase,
        "notes": [],
    }
    data["cards"].append({k: v for k, v in new.items() if v not in (None, "")})
    save_board(c.board)
    print(new["id"])
    if not new["model"]:
        print(
            f"kanban: {new['id']} has no model; set one with {board_cli(c.path)} set {new['id']} "
            f"model <model> ({agent_cli()} prime cards says who each model is for)",
            file=sys.stderr,
        )
    if not new["size"] and sizes_on():
        print(
            f"kanban: {new['id']} has no size; set one with {board_cli(c.path)} set {new['id']} "
            f"size <size> ({agent_cli()} prime cards gives the sizes)",
            file=sys.stderr,
        )


def cmd_move(c):
    need("move", c.rest, "a card id", "a status")
    status, note = c.rest[1], " ".join(c.rest[2:])
    if status not in STATUSES:
        sys.exit(f"kanban: status is one of {', '.join(STATUSES)}")
    if c.rest[2:] and not note.strip():
        sys.exit("kanban: the note after the status is blank; give a text or leave it out")
    target = c.board.card(c.rest[0])
    if note:
        # Saved in the same write as the status, so a move never lands without its reason.
        add_dated(target, f"{status}: {note}")
    target["status"] = status
    save_board(c.board)
    print(f"{target['id']}: {status}")


def append_note(c, cmd, prefix):
    need(cmd, c.rest, "a card id", "a text")
    target = c.board.card(c.rest[0])
    text = " ".join(c.rest[1:])
    if not text.strip():
        sys.exit(f"kanban: {cmd} needs a text; nothing was changed\n{usage(cmd)}")
    add_dated(target, f"{prefix}{text}")
    return target


def add_dated(target, text):
    target.setdefault("notes", []).append(f"{datetime.now().strftime('%Y-%m-%d %H:%M')} {text}")


def cmd_note(c):
    target = append_note(c, "note", "")
    with added_images(c.path, target, c.images):
        save_board(c.board)
    print(f"{target['id']}: noted")


def cmd_close(c):
    need("close", c.rest, "a card id")
    verdict = " ".join(c.rest[1:])
    if verdict.strip():
        target = append_note(c, "close", "closed: ")
    else:
        target = c.board.card(c.rest[0])
        add_dated(target, "closed")
    target["status"] = "done"
    save_board(c.board)
    print(f"{target['id']}: done")


def note_caller(c, cmd):
    """Records the Orca session that runs a write (move, note, close, set) on the card it names: the
    card's entry for that session gets the keys it lacks, and a move to progress adds an entry when
    the card has none. Outside Orca, or for a card the command will refuse, it does nothing."""
    session = caller_session(os.environ)
    target = c.board.find(c.rest[0]) if c.rest else None
    if session and target is not None:
        picked = cmd == "move" and c.rest[1:2] == ["progress"]
        link_session(target, session, "picked-up", picked)


SESSION_FLAGS = {
    "--terminal": "terminal",
    "--chat": "chat",
    "--pane": "pane",
    "--workspace": "workspace",
    "--resume": "resume",
    "--agent": "agent",
}
SESSION_USAGE = (
    "usage: kanban session <id> (--terminal <handle> | --chat <id>) [--pane <key>] "
    "[--workspace <id>] [--resume <id>] [--agent <name>] [--progress <status>]"
)


def session_args(words):
    """(the session the flags name, the status --progress saw or None), or an exit with the usage.
    Each flag at most once, and exactly one of --terminal and --chat, which sets the kind;
    --progress takes a status; alone it names no session (None)."""
    found, seen, i = {}, None, 0
    while i < len(words):
        w = words[i]
        if w == "--progress" and seen is None and i + 1 < len(words) and words[i + 1] in STATUSES:
            seen, i = words[i + 1], i + 2
        elif w in SESSION_FLAGS and i + 1 < len(words) and SESSION_FLAGS[w] not in found:
            found[SESSION_FLAGS[w]], i = words[i + 1], i + 2
        elif i + 1 == len(words) and (w in SESSION_FLAGS or w == "--progress"):
            sys.exit(f"kanban: {w} needs a value; nothing was changed\n{SESSION_USAGE}")
        else:
            sys.exit(f"kanban: session cannot take {w} here\n{SESSION_USAGE}")
    if "terminal" in found and "chat" in found:
        sys.exit(f"kanban: session takes one of --terminal and --chat\n{SESSION_USAGE}")
    if "terminal" not in found and "chat" not in found:
        # --progress alone moves the card and records no session: Orca named none.
        if seen is not None and not found:
            return None, seen
        sys.exit(f"kanban: session takes one of --terminal and --chat\n{SESSION_USAGE}")
    for k, v in found.items():
        if not v or len(v) > SESSION_VALUE_MAX or not v.isprintable():
            sys.exit(
                f"kanban: a session's {k} is one line of 1 to {SESSION_VALUE_MAX} printable characters"
            )
    found["kind"] = "terminal" if "terminal" in found else "chat"
    return found, seen


def cmd_session(c):
    """Records an Orca session the panel sent the card to, in the same write as --progress <status>,
    which moves the card to progress only while it still has that status and the status is pending,
    blocked or review (any other card stays). --progress alone only moves the card."""
    if not c.rest:
        sys.exit(f"kanban: session needs a card id\n{SESSION_USAGE}")
    target = c.board.card(c.rest[0])
    session, seen = session_args(c.rest[1:])
    if session:
        link_session(target, session, "sent", True)
    if seen in ("pending", "blocked", "review") and target["status"] == seen:
        target["status"] = "progress"
    save_board(c.board)


def set_phase(data, target, value):
    if value.strip():
        target["phase"] = phase_of(data, target["project"], value)
    else:
        target.pop("phase", None)


def set_plain(target, cid, field_name, value):
    # Phase numbers belong to a project: a card that changes project leaves its phase behind.
    if (
        field_name == "project"
        and value != target["project"]
        and target.pop("phase", None) is not None
    ):
        print(
            f"kanban: cleared the phase of {cid}; tag it in {value} with kanban set {cid} phase <p>"
        )
    if field_name == "size" and not value:
        target.pop("size", None)
    else:
        target[field_name] = value


def cmd_delete(c):
    """Removes the card from whichever file holds it. A card that another card names in deps or
    parent, in either file, is refused; a card naming itself does not count. The id goes on the
    active file's "deleted" list, so no later card is given it. The project's phases stay. The
    images it names go last, but for those the board still names."""
    if len(c.rest) != 1:
        sys.exit(usage("delete"))
    target = c.board.card(c.rest[0])
    cid = target["id"]
    cards, archived = c.board.data["cards"], c.board.archive()
    named = []
    for other in cards + archived:
        if other["id"] == cid:
            continue
        ways = [
            w
            for w, hit in (
                ("deps", cid in (other.get("deps") or [])),
                ("parent", other.get("parent") == cid),
            )
            if hit
        ]
        if ways:
            named.append(f"{other['id']} (by {' and '.join(ways)})")
    if named:
        sys.exit(f"kanban: {cid} is named by {', '.join(named)}; clear it with kanban set first")
    for held in (cards, archived):
        held[:] = [x for x in held if x is not target]
    c.data.setdefault("deleted", []).append(cid)
    save_board(c.board)
    drop_unnamed(c.path, images_of(target))
    print(f"{cid}: deleted")


def missing_value(field_name):
    """The refusal of set with no value: a field is cleared only by an empty value that is given."""
    how = ""
    if field_name not in ("title", "project"):
        how = '. To clear a field, give an empty value: ""'
        if WINDOWS:
            how += " (Windows PowerShell 5.1 drops it, so write '\"\"' there)"
    return f"kanban: set needs a value for {field_name}; nothing was changed{how}\n{usage('set')}"


def cmd_set(c):
    need("set", c.rest[:2], "a card id", "a field")
    cid, field_name, value = c.rest[0], c.rest[1], " ".join(c.rest[2:])
    if field_name not in FIELDS:
        sys.exit(f"kanban: field is one of {', '.join(FIELDS)}")
    if not c.rest[2:]:
        sys.exit(missing_value(field_name))
    target = c.board.card(cid)
    if field_name == "title":
        value = checked_title(value, "set", cid)
    if field_name == "description":
        value = checked_description(value)
    if field_name == "model":
        value = checked_model(value)
    if field_name == "ref":
        value = checked_ref(value, "set", cid)
    if field_name == "size":
        value = checked_size(value) if value.strip() else ""
    if field_name == "deps":
        value = checked_deps(value, c.board, "set", cid)
    if field_name == "parent":
        value = checked_parent(value, c.board, "set", cid)
    if field_name == "project" and not value.strip():
        sys.exit("kanban: a card needs a project; nothing was changed")
    if field_name == "phase":
        set_phase(c.data, target, value)
    else:
        set_plain(target, cid, field_name, value)
    save_board(c.board)


PHASE_USAGE = "usage: kanban phase <project> [add <name> | rename <p> <name> | current <p>]"
# The words each phase subcommand takes.
PHASE_NEEDS = {"add": ("a name",), "rename": ("a phase", "a new name"), "current": ("a phase",)}


def phase_list(board, project):
    rows = phase_states(board.data, project, board.summary()["counts"])
    if not rows:
        print(f"kanban: project {project} has no phases (kanban phase {project} add <name>)")
    for p, state, done, total in rows:
        print(f"{p['n']}  {p['name']}  {PHASE_STATES[state]}  {done}/{total} done")


def phase_add(project, ph, names, rest):
    name = phase_name(" ".join(rest))
    if name.lower() in names:
        sys.exit(f"kanban: project {project} already has a phase {name}")
    n = 1 + max([p["n"] for p in ph["phases"]] or [0])
    ph["phases"].append({"n": n, "name": name})
    print(n)


def phase_rename(data, project, ph, rest):
    n = phase_of(data, project, rest[0])
    name = phase_name(" ".join(rest[1:]))
    if any(p["name"].lower() == name.lower() and p["n"] != n for p in ph["phases"]):
        sys.exit(f"kanban: project {project} already has a phase {name}")
    next(p for p in ph["phases"] if p["n"] == n)["name"] = name


def phase_cmd(board, args):
    """kanban phase <project> [add <name> | rename <p> <name> | current <p>]; True when it changed the board."""
    if not args:
        sys.exit(f"kanban: phase needs a project; nothing was changed\n{PHASE_USAGE}")
    if not valid_name(args[0]):
        sys.exit(PHASE_USAGE)
    project, sub, rest = args[0], (args[1] if len(args) > 1 else ""), args[2:]
    data = board.data
    if sub == "":
        phase_list(board, project)
        return False
    ph = data.setdefault("projects", {}).setdefault(project, {"phases": [], "current": None})
    ph.setdefault("phases", [])
    ph.setdefault("current", None)
    names = [p["name"].lower() for p in ph["phases"]]
    if sub == "add" and rest:
        phase_add(project, ph, names, rest)
    elif sub == "rename" and len(rest) > 1:
        phase_rename(data, project, ph, rest)
    elif sub == "current" and rest:
        ph["current"] = phase_of(data, project, " ".join(rest))
    elif sub in PHASE_NEEDS:
        missing = " and ".join(PHASE_NEEDS[sub][len(rest) :])
        sys.exit(f"kanban: phase {sub} needs {missing}; nothing was changed\n{PHASE_USAGE}")
    else:
        sys.exit(PHASE_USAGE)
    return True


def cmd_phase(c):
    if phase_cmd(c.board, c.rest):
        save_board(c.board)


# The editors edit tries when neither VISUAL nor EDITOR names one, on every system.
EDITORS = ("editor", "nano", "vi", "edit", "notepad")


def edit_command():
    """VISUAL, else EDITOR, as an argument list, so `code -w` runs `code` with `-w`; else the first of
    EDITORS on PATH. on_path finds a program given by its name alone."""
    for variable in ("VISUAL", "EDITOR"):
        words = split_command(variable)
        if not words:
            continue
        if not os.path.dirname(words[0]):
            found = on_path(words[0])
            if not found:
                sys.exit(
                    f"kanban: cannot run the editor: no {words[0]} on PATH ({variable} names it)"
                )
            words[0] = found
        return words
    for name in EDITORS:
        found = on_path(name)
        if found:
            return [found]
    sys.exit("kanban: found no editor on PATH; set EDITOR to the one to use")


def split_command(variable):
    """The words of the command an environment variable holds, none when it is unset or blank. On
    Windows a backslash is part of a path."""
    words = shlex.shlex(os.environ.get(variable) or "", posix=True, punctuation_chars=False)
    words.whitespace_split, words.commenters = True, ""
    if WINDOWS:
        words.escape = ""
    try:
        return list(words)
    except ValueError as e:
        sys.exit(f"kanban: {variable} cannot be read: {e}")


def wait_for_edit():
    """Windows only: an editor that hands the file to a window already open, as Notepad does with its
    tabs, returns before the edit is made."""
    if sys.stdin and sys.stdin.isatty():
        with contextlib.suppress(EOFError):
            input("kanban: press Enter once you have saved and closed the file ")


def edit_folder():
    """A new folder in the temporary folder for the copy that is edited."""
    if not WINDOWS:
        return tempfile.mkdtemp(prefix="kanban-edit-")
    # No mode: with mkdtemp's 0o700 Python gives the folder its own access list, which can shut out
    # an editor already open. Without one it takes the temporary folder's access.
    folder = os.path.join(tempfile.gettempdir(), f"kanban-edit-{secrets.token_hex(16)}")
    os.mkdir(folder)
    return folder


def cmd_edit(c):
    """Edits the whole board as one file, every card under "cards". On save each card goes to the
    file its status belongs in, and only if neither file changed while the editor was open, so a
    write made meanwhile is never overwritten."""
    editor = edit_command()
    folder = edit_folder()
    copy = os.path.join(folder, os.path.basename(c.path))
    whole = combined(c.board)
    write_json(copy, whole, ".edit.")
    original = os.path.join(folder, "original")
    shutil.copy2(copy, original)
    stamp = snapshot(c.path)
    # No lock while the editor is open: the snapshot tells whether a write came in meanwhile.
    release_board(c.path)
    try:
        status = subprocess.call([*editor, copy])
    except OSError as e:
        shutil.rmtree(folder)
        sys.exit(f"kanban: cannot run the editor: {e}")
    if status != 0:
        shutil.rmtree(folder)
        sys.exit(f"kanban: the editor exited with {status}; the board is unchanged")
    if WINDOWS and filecmp.cmp(copy, original, shallow=False):
        wait_for_edit()
    if filecmp.cmp(copy, original, shallow=False):
        shutil.rmtree(folder)
        return
    try:
        # Some Windows editors put a byte order mark first.
        with open(copy, encoding="utf-8-sig") as f:
            edited = json.load(f)
        if not isinstance(edited, dict) or not isinstance(edited.get("cards"), list):
            raise ValueError('no "cards" list')
        if not all(
            isinstance(x, dict)
            and all(isinstance(x.get(k), str) for k in ("id", "project", "status"))
            for x in edited["cards"]
        ):
            raise ValueError("a card without an id, project or status")
        dup = twice(edited["cards"])
        if dup:
            raise ValueError(f"the id {', '.join(dup)} is on more than one card")
    except ValueError as e:
        sys.exit(
            f"kanban: the edited board is not valid ({e}); the board is unchanged, your edit is {copy}"
        )
    lock_board(c.path, True)
    if snapshot(c.path) != stamp:
        sys.exit(
            f"kanban: the board changed while the editor was open; the board is unchanged, "
            f"your edit is {copy} (apply it again on the current board)"
        )
    try:
        save_combined(c.path, edited)
    except Refused as e:
        raise Refused(f"{e.code}; your edit is {copy}") from None
    shutil.rmtree(folder)


def snapshot(path):
    """Both files' bytes, to tell whether the board changed."""
    out = []
    for p in (path, archive_path(path)):
        with open(p, "rb") as f:
            out.append(f.read())
    return out


def cmd_unknown(c):
    sys.exit(read_text("help"))


COMMANDS = {
    "": cmd_default,
    "list": cmd_list,
    "show": cmd_show,
    "add": cmd_add,
    "move": cmd_move,
    "note": cmd_note,
    "close": cmd_close,
    "set": cmd_set,
    "delete": cmd_delete,
    "phase": cmd_phase,
    "session": cmd_session,
    "edit": cmd_edit,
}
