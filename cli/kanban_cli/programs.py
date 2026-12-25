"""Programs found on PATH: the editor `kanban edit` runs, and the Python agents run the CLI under on
Windows."""

import os
import re

from kanban_cli.storage import WINDOWS

# The names the plugin's worker tries on Windows, in its order (PYTHONS in src/python.ts).
PYTHONS = ("python", "py", "python3")


def on_path(program):
    """The file a program's name stands for, or None. Only the absolute folders on PATH count, never
    the current folder, where a repository could have put a program of its own. On Windows a name
    stands for the file with one of PATHEXT's endings: `code` there is code.cmd."""
    ends = [""]
    if WINDOWS:
        known = [
            e.lower() for e in os.environ.get("PATHEXT", ".COM;.EXE;.BAT;.CMD").split(";") if e
        ]
        # A file with no extension, such as the shell script beside code.cmd, is no program here.
        if os.path.splitext(program)[1].lower() not in known:
            ends = known
    for folder in filter(os.path.isabs, os.get_exec_path()):
        for end in ends:
            path = os.path.join(folder, program + end)
            if os.path.isfile(path) and os.access(path, os.X_OK):
                return path
    return None


def python_name(launcher):
    """Windows only: the name agents run Python under. The launcher the plugin wrote says which one
    its worker found; without one, the first on PATH that is not an empty file, as the Microsoft
    Store's stubs are."""
    try:
        with open(launcher, encoding="utf-8") as f:
            named = re.search(r'^PYTHON = "(\w+)"$', f.read(), re.MULTILINE)
    except (OSError, ValueError):
        named = None
    if named and named[1] in PYTHONS:
        return named[1]
    for name in PYTHONS:
        path = on_path(name)
        if path and os.path.getsize(path):
            return name
    return PYTHONS[0]
