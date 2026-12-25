"""Where boards live: the central store, the registry of folders, the board files, the write lock
and the tab placeholder each registered folder holds."""

import contextlib
import errno
import json
import os
import re
import stat
import sys
import tempfile
import time

WINDOWS = os.name == "nt"
if WINDOWS:
    import msvcrt
else:
    import fcntl

LOCK_WAIT = 30
# How long, in seconds, a write on Windows waits for other programs to close the file it replaces.
REPLACE_WAIT = 2
NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]*")
# registry.json sits beside the boards, so no board takes its name.
RESERVED = {"registry"}
# The tab placeholder the Orca plugin opens (its custom editor matches the file name), in a folder
# that keeps itself out of git. It holds the folder's path, which binds the tab to this board.
PLACEHOLDER_DIR = ".agent-kanban"
PLACEHOLDER = "Agent Kanban"


def is_link(path):
    """Whether path is a symlink or, on Windows, a junction, which os.path.islink does not see. Other
    reparse points, such as the ones OneDrive puts on its folders, are no links."""
    if not WINDOWS:
        return os.path.islink(path)
    try:
        tag = os.lstat(path).st_reparse_tag
    except FileNotFoundError:
        return False
    return tag in (stat.IO_REPARSE_TAG_SYMLINK, stat.IO_REPARSE_TAG_MOUNT_POINT)


def store():
    home = os.environ.get("KANBAN_HOME")
    if not home:
        return os.path.join(os.path.expanduser("~"), ".local", "share", "agent-kanban")
    if not os.path.isabs(home):
        sys.exit(f"kanban: KANBAN_HOME must be an absolute path, not {home}")
    return home


def registry_path():
    return os.path.join(store(), "registry.json")


def read_registry():
    try:
        with open(registry_path(), encoding="utf-8") as f:
            data = json.load(f)
    except FileNotFoundError:
        return {}
    return {k: v for k, v in data.items() if isinstance(k, str) and valid_name(v)}


def settings_path():
    return os.path.join(store(), ".settings.json")


def read_settings():
    """The store's settings, shared by every board: {} when there is no file or it cannot be read."""
    try:
        with open(settings_path(), encoding="utf-8") as f:
            data = json.load(f)
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def sizes_on():
    """Whether sizes are on for every board of the store: only an explicit true counts."""
    return read_settings().get("sizes") is True


def set_sizes(on):
    """Turns the store's sizes on or off, written like the registry: under its lock, atomically."""
    os.makedirs(store(), exist_ok=True)
    lock = lock_file(settings_path())
    try:
        settings = read_settings()
        if on:
            settings["sizes"] = True
        else:
            settings.pop("sizes", None)
        write_json(settings_path(), settings, ".settings.")
    finally:
        lock.close()


def valid_name(name):
    return isinstance(name, str) and NAME.fullmatch(name) is not None and name not in RESERVED


def board_path(name):
    return os.path.join(store(), name + ".json")


def registered_at(d, registry):
    """The registered folder at or above d and its board name, or (None, None)."""
    while True:
        if d in registry:
            return d, registry[d]
        if os.path.dirname(d) == d:
            return None, None
        d = os.path.dirname(d)


# The board --board names: (registered folder, board file), set by main before any command runs.
BOARD = None


def roots_of(name, registry):
    """Every registered folder of the board called name, in order."""
    return sorted(root for root, n in registry.items() if n == name)


def named_board(name):
    """The registered folders and board file of the board called name, or a plain refusal."""
    if not valid_name(name):
        sys.exit(
            f'kanban: "{name}" cannot name a board (letters, digits, dot, dash, underscore; not "registry")'
        )
    roots = roots_of(name, read_registry())
    if not roots:
        sys.exit(f"kanban: no board named {name} is registered (kanban where names the board here)")
    path = board_path(name)
    if not os.path.exists(path):
        sys.exit(f"kanban: board {name} for {roots[0]} is missing; run kanban init there")
    return roots, path


def find_file():
    if BOARD:
        return BOARD[1]
    if os.environ.get("KANBAN_FILE"):
        return os.environ["KANBAN_FILE"]
    root, name = registered_at(os.path.realpath(os.getcwd()), read_registry())
    if not root:
        sys.exit(
            "kanban: no board is registered for this directory or its parents (kanban init registers a folder; KANBAN_FILE names a board file)"
        )
    path = board_path(name)
    if not os.path.exists(path):
        sys.exit(f"kanban: board {name} for {root} is missing; run kanban init there")
    return path


def load(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def write_json(path, data, prefix):
    text = json.dumps(data, indent=2, ensure_ascii=False) + "\n"
    write_bytes(path, text.encode(), prefix)


def write_bytes(path, data, prefix):
    """Replaces the file at path with one holding data, in one step."""
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(path), prefix=prefix)
    with os.fdopen(fd, "wb") as f:
        f.write(data)
    replace_file(tmp, path)


class Refused(SystemExit):
    """The exit of a write that Windows refused because the file stayed open elsewhere."""


def replace_file(tmp, path):
    """Renames tmp to path. Windows refuses that while another program has path open, so there it
    tries for REPLACE_WAIT seconds, then removes tmp and exits, with path as it was."""
    if not WINDOWS:
        os.replace(tmp, path)
        return
    deadline = time.monotonic() + REPLACE_WAIT
    while True:
        try:
            os.replace(tmp, path)
            return
        except PermissionError as e:
            if time.monotonic() >= deadline:
                with contextlib.suppress(OSError):
                    os.unlink(tmp)
                raise Refused(
                    f"kanban: could not write {path} ({e.strerror}); another program may have it "
                    "open. Close it and try again"
                ) from None
            time.sleep(0.05)


class WindowsLock:
    """An open lock file whose first byte is locked. Windows has no shared mode here, so readers
    take turns too. close unlocks before it closes: Windows frees the lock of a file that is only
    closed at a time of its own choosing."""

    def __init__(self, file):
        self.file, self.held = file, False

    def locking(self, mode):
        # msvcrt locks from the file's position on.
        os.lseek(self.file.fileno(), 0, os.SEEK_SET)
        msvcrt.locking(self.file.fileno(), mode, 1)

    def take(self):
        self.locking(msvcrt.LK_NBLCK)
        self.held = True

    def close(self):
        try:
            if self.held:
                self.held = False
                self.locking(msvcrt.LK_UNLCK)
        finally:
            self.file.close()


# What a lock another process holds raises: EACCES from msvcrt, EWOULDBLOCK from flock.
HELD_ELSEWHERE = PermissionError if WINDOWS else BlockingIOError


def try_lock(lock, shared):
    if WINDOWS:
        lock.take()
    else:
        fcntl.flock(lock, (fcntl.LOCK_SH if shared else fcntl.LOCK_EX) | fcntl.LOCK_NB)


def lock_file(path, shared=False):
    # Held until the process exits (or the returned file is closed), so load through save is one
    # critical section. A shared lock lets other readers in and keeps writers out. Waits up to
    # LOCK_WAIT seconds for another writer, then gives up instead of hanging.
    lock = open(path + ".lock", "a")
    if WINDOWS:
        lock = WindowsLock(lock)
    deadline = time.monotonic() + LOCK_WAIT
    while True:
        try:
            try_lock(lock, shared)
            return lock
        except HELD_ELSEWHERE:
            if time.monotonic() >= deadline:
                sys.exit(
                    f"kanban: another write held the board for {LOCK_WAIT}s; nothing was changed, try again"
                )
            time.sleep(0.05)


def create_file(path, mode):
    """A descriptor for a new file at path; FileExistsError when anything has its name, a symlink
    included."""
    if WINDOWS:
        # Creating through a dangling symlink makes its target, and there is no O_NOFOLLOW.
        if os.path.lexists(path):
            raise FileExistsError(errno.EEXIST, os.strerror(errno.EEXIST), path)
        return os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_BINARY, mode)
    return os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, mode)


def write_placeholder(root):
    """<root>/.agent-kanban/Agent Kanban, holding the root, and a .gitignore that keeps the folder out of
    git. No write follows a symlink: the folder must be a real one, the .gitignore is created only
    when nothing has its name, and the placeholder replaces whatever has its name by a rename."""
    folder = os.path.join(root, PLACEHOLDER_DIR)
    if is_link(folder):
        sys.exit(f"kanban: {folder} is a symlink; remove it and run kanban init again")
    os.makedirs(folder, exist_ok=True)
    try:
        fd = create_file(os.path.join(folder, ".gitignore"), 0o644)
    except FileExistsError:
        pass
    else:
        with os.fdopen(fd, "wb") as f:
            f.write(b"*\n")
    path = os.path.join(folder, PLACEHOLDER)
    fd, tmp = tempfile.mkstemp(dir=folder, prefix=".placeholder.")
    with os.fdopen(fd, "wb") as f:
        f.write(placeholder_text(root).encode())
    os.chmod(tmp, 0o644)
    replace_file(tmp, path)
    return path


def placeholder_ok(root):
    path = os.path.join(root, PLACEHOLDER_DIR, PLACEHOLDER)
    if os.path.islink(path) or not os.path.isfile(path):
        return False
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f).get("root") == root
    except (OSError, ValueError, AttributeError):
        return False


def placeholder_text(root):
    return (
        json.dumps(
            {"root": root, "about": "Opens the Agent Kanban tab on this folder's board."}, indent=2
        )
        + "\n"
    )


def remove_placeholder(root):
    """Removes <root>/.agent-kanban: the placeholder, any leftover temp file and its .gitignore, then
    the folder. Anything else in it, or a symlink in its place, stays; answers why, or None. The
    .gitignore goes last, so a file of ours that cannot be removed stays out of git."""
    folder = os.path.join(root, PLACEHOLDER_DIR)
    if is_link(folder):
        return f"{folder} is a symlink, not the placeholder folder"
    if not os.path.isdir(folder):
        return None
    # Only what this tool wrote goes: a regular file whose text is exactly the tool's.
    ours = {PLACEHOLDER: placeholder_text(root), ".gitignore": "*\n"}
    for entry in sorted(os.listdir(folder), key=lambda e: e == ".gitignore"):
        want = ours.get(
            entry, placeholder_text(root) if entry.startswith(".placeholder.") else None
        )
        path = os.path.join(folder, entry)
        if want is not None and exact_file(path, want):
            try:
                os.unlink(path)
            except PermissionError as e:
                return (
                    f"{path} could not be removed ({e.strerror}); close any program that has it "
                    f"open, then delete {folder}"
                )
    try:
        os.rmdir(folder)
    except OSError:
        return f"{folder} holds other files"
    print(f"kanban: removed {folder}")
    return None


def exact_file(path, text):
    """Whether path is a regular file (not a symlink) holding exactly text."""
    if WINDOWS and is_link(path):
        return False
    flags = os.O_BINARY if WINDOWS else os.O_NOFOLLOW | os.O_NONBLOCK
    try:
        fd = os.open(path, os.O_RDONLY | flags)
    except OSError:
        return False
    with os.fdopen(fd, "rb") as f:
        if not stat.S_ISREG(os.fstat(fd).st_mode):
            return False
        want = text.encode()
        return f.read(len(want) + 1) == want


def select_board(name):
    """Makes the board called name the one find_file answers with."""
    global BOARD
    BOARD = named_board(name)
