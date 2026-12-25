"""The texts the CLI prints and the command line agents are told to run. Each text is a file beside
this one, read when a command needs it: help.txt (the usage of every command), prime.txt (the guide
for agents) and one file per part of the guide (cards.txt, phases.txt) and sizes.txt, the guide's
text on sizes, added to the cards part on a board whose sizes are on."""

import os
import re
import shlex
import sys

from kanban_cli.programs import python_name
from kanban_cli.storage import WINDOWS, read_registry, roots_of, store, valid_name

HERE = os.path.dirname(os.path.realpath(__file__))
# The cli folder's own `kanban`, the command to name while the store has no launcher.
ENTRY = os.path.join(os.path.dirname(os.path.dirname(HERE)), "kanban")
# The parts of the guide an agent loads when it needs them (prime <part>), and every text's name.
PRIME_PARTS = ("cards", "phases")
TEXTS = ("help", "prime", *PRIME_PARTS, "sizes")


def read_text(name):
    """The text <name>.txt holds, without its last newline; an exit naming the file when it cannot
    be read. name is one of TEXTS."""
    if name not in TEXTS:
        raise ValueError(f"no text named {name!r}")
    path = os.path.join(HERE, f"{name}.txt")
    try:
        with open(path, encoding="utf-8") as f:
            text = f.read()
    except OSError as e:
        sys.exit(f"kanban: cannot read {path} ({e.strerror}); reinstall the plugin")
    return text[:-1] if text.endswith("\n") else text


def usage(cmd):
    """The help's lines for one command (with their continuation lines), or all of it."""
    doc = read_text("help")
    lines, out, keep = doc.splitlines(), [], False
    for ln in lines:
        if ln.startswith("  kanban "):
            keep = ln.split()[1:2] == [cmd]
        elif not ln.startswith("    "):
            keep = False
        if keep:
            out.append(ln)
    return "\n".join(out) if out else doc


def shown(path):
    """A path with the home folder as ~, as an agent types it."""
    home = os.path.expanduser("~").rstrip("/")
    return "~" + path[len(home) :] if home and path.startswith(home + "/") else path


def shell_word(path):
    """shown(path) as one shell word: quoted when it needs it, the leading ~/ left for the shell."""
    text = shown(path)
    return "~/" + shlex.quote(text[2:]) if text.startswith("~/") else shlex.quote(text)


def windows_command(python, path):
    """The command that runs path under python as PowerShell, CMD and Git Bash all read it: forward
    slashes, and double quotes when it has a space, an apostrophe, a parenthesis or a comma. A path
    with anything else but letters, digits and ._/+@:- could be split or run by one of them, or by a
    batch file that reads it again without its quotes, so then it is the CLI's plain name, as in the
    help. (windowsCommand in src/send.ts has the same rule.)"""
    path = path.replace("\\", "/")
    quoted = " '(),"
    plain = all(c.isalpha() or c.isdecimal() or c in "._/+@:-" + quoted for c in path)
    if not plain or not re.match("[A-Za-z]:/|//", path):
        return "kanban"
    return f'{python} -I "{path}"' if any(c in quoted for c in path) else f"{python} -I {path}"


def windows_cli():
    """agent_cli() on Windows. The launcher holds the store it was written for; without one,
    KANBAN_HOME is already set in the shell that runs this."""
    launcher = os.path.join(store(), "bin", "kanban.py")
    return windows_command(python_name(launcher), launcher if os.path.isfile(launcher) else ENTRY)


def agent_cli():
    """The command agents run: the launcher Agent Kanban writes in the store (<store>/bin/kanban,
    on Windows kanban.py), which follows the plugin wherever it is loaded from; the cli folder's own
    kanban while there is none."""
    if WINDOWS:
        return windows_cli()
    launcher = os.path.join(store(), "bin", "kanban")
    if os.path.isfile(launcher):
        return shell_word(launcher)
    home = os.environ.get("KANBAN_HOME")
    return (f"KANBAN_HOME={shlex.quote(home)} " if home else "") + shell_word(ENTRY)


def board_cli(path):
    """The command agents run for the board in path: agent_cli() with --board <name> when path is a
    named board in the store with a registered folder, so the command works from any folder."""
    cli = agent_cli()
    name = os.path.basename(path)[: -len(".json")] if path.endswith(".json") else ""
    if (
        valid_name(name)
        and os.path.dirname(os.path.abspath(path)) == os.path.abspath(store())
        and roots_of(name, read_registry())
    ):
        return f"{cli} --board {name}"
    return cli
