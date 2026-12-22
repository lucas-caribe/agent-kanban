"""The command line: splits the arguments, picks the board and runs the command."""

import io
import sys

from kanban_cli.board import lock_board, open_board, release_board
from kanban_cli.commands import COMMANDS, Call, cmd_unknown, note_caller, prime, sizes
from kanban_cli.folders import init, link, unlink, where
from kanban_cli.images import image_flags
from kanban_cli.storage import find_file, select_board
from kanban_cli.texts import usage

WRITES = ("add", "move", "note", "close", "set", "delete", "phase", "session")
# The writes to one card that record the Orca session running them (note_caller).
CARD_WRITES = ("move", "note", "close", "set")
# Commands that register the current folder: no board exists yet for them to name.
FOLDER_COMMANDS = {"init": init, "link": link, "unlink": unlink}


def opts(args):
    out, rest, i = {}, [], 0
    while i < len(args):
        a = args[i]
        if a.startswith("--") and i + 1 < len(args):
            out[a[2:]] = args[i + 1]
            i += 2
        elif a in ("-p", "-s"):
            if i + 1 >= len(args):
                sys.exit(f"kanban: {a} needs a value")
            out[a[1:]] = args[i + 1]
            i += 2
        else:
            rest.append(a)
            i += 1
    return out, rest


def split_at_dashes(argv):
    """(the words before the first --, the words after it): the latter are taken as they are, with
    no help and no flags."""
    if "--" not in argv:
        return argv, []
    return argv[: argv.index("--")], argv[argv.index("--") + 1 :]


def take_board(head):
    """(the board named by --board <name> or --board=<name> before the command word, the rest)."""
    if head[:1] == ["--board"]:
        return (head[1] if len(head) > 1 else None), head[2:]
    if head[:1] and head[0].startswith("--board="):
        return head[0][len("--board=") :], head[1:]
    return None, head


def refuse_board_flag(argv, head, board):
    """--board needs a name, and goes before the command: after it, it is refused, never taken as
    text or as another board."""
    if (board is None and argv[:1] and argv[0].startswith("--board")) or board == "":
        sys.exit(f"kanban: --board needs a name\n{usage('--board')}")
    if any(a.startswith("--board") for a in head):
        sys.exit(
            f"kanban: --board goes before the command (words that start with it go after --)\n{usage('--board')}"
        )


def board_call(path, cmd, args, tail):
    board = open_board(path)
    as_json = cmd in ("list", "show") and "--json" in args
    if as_json:
        args = [a for a in args if a != "--json"]
    # Only list and add read flags, and note its --image; every other command takes its words as they
    # are, so a note or verdict may start with a dash or be exactly --json, -a, -p or -s.
    o, rest = opts(args) if cmd in ("list", "add") else ({}, args)
    rest, images = image_flags(rest) if cmd == "note" else (rest, [])
    return Call(path, board, rest + tail, o, as_json, images)


def main(argv):
    head, tail = split_at_dashes(argv)
    board, head = take_board(head)
    if head[:1] == ["help"] or "-h" in head or "--help" in head:
        cmd = head[1] if head[:1] == ["help"] and len(head) > 1 else head[0] if head else ""
        print(usage(cmd))
        return
    refuse_board_flag(argv, head, board)
    # init makes the board find_file looks for, so it runs before it.
    if head[:1] and head[0] in FOLDER_COMMANDS:
        if board is not None:
            sys.exit(f"kanban: {head[0]} registers the current folder; it takes no --board")
        return FOLDER_COMMANDS[head[0]](head[1:], tail)
    if head[:1] == ["prime"]:
        return prime(head[1:] + tail)
    if head[:1] == ["sizes"]:
        if board is not None:
            sys.exit("kanban: sizes takes no --board; the setting is for every board")
        return sizes(head[1:] + tail)
    if board is not None:
        select_board(board)
    if head[:1] == ["where"]:
        return where()
    path = find_file()
    cmd, args = (head[0], head[1:]) if head else ("", [])
    # A write holds the board's lock until the process exits. A read shares it, so it never sees a
    # card halfway between the two files, and lets go before printing: a reader of its output that
    # stalls never holds up a write. edit handles its own lock.
    lock_board(path, cmd in WRITES)
    if cmd in WRITES or cmd == "edit":
        call = board_call(path, cmd, args, tail)
        if cmd in CARD_WRITES:
            note_caller(call, cmd)
        return COMMANDS[cmd](call)
    out, sys.stdout = sys.stdout, io.StringIO()
    try:
        COMMANDS.get(cmd, cmd_unknown)(board_call(path, cmd, args, tail))
    finally:
        printed, sys.stdout = sys.stdout.getvalue(), out
        release_board(path)
        out.write(printed)
