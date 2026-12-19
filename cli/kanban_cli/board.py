"""A board's two files. The active file (<name>.json) holds the pending, progress, review and
blocked cards, the projects' phases and a summary of the archive; the archive beside it
(<name>.json.archive) holds the done and archived cards. Both carry a format number. A board in
the one-file format moves to two files on its first use, its old file kept as <name>.json.migrated.

In memory the active file's cards sit under "cards"; on disk they sit under "active", so a CLI that
knows only the one-file format fails on the file instead of reading part of the board."""

import os
import sys
from collections import Counter
from datetime import datetime

from kanban_cli.storage import load, lock_file, write_json

FORMAT = 2
FINISHED = ("done", "archived")
EMPTY_SUMMARY = {"ids": {"done": [], "archived": []}, "counts": [], "repos": {}}


def archive_path(path):
    return path + ".archive"


def backup_path(path):
    return path + ".migrated"


# The board lock this process holds, by board file: (the open lock file, exclusive). It is held
# until the process exits.
HELD = {}


def lock_board(path, exclusive):
    """Takes the board's lock: exclusive for a write, shared for a read of both files. A shared lock
    that has to become exclusive is let go first, so two readers never wait on each other."""
    held = HELD.get(path)
    if held and (held[1] or not exclusive):
        return
    if held:
        held[0].close()
    HELD[path] = (lock_file(path, shared=not exclusive), exclusive)


def release_board(path):
    """Lets go of the board lock this process holds, if any."""
    held = HELD.pop(path, None)
    if held:
        held[0].close()


def now():
    return datetime.now().strftime("%Y-%m-%d %H:%M")


def format_of(path, data):
    """The file's format: 1 for a one-file board, else its "format" number. Refuses a file that is
    no board and a format newer than this CLI knows."""
    if not isinstance(data, dict):
        sys.exit(f"kanban: {path} is not a board file")
    if "format" not in data:
        if not isinstance(data.get("cards"), list):
            sys.exit(f'kanban: {path} is not a board file (no "cards" list)')
        return 1
    f = data["format"]
    if not isinstance(f, int) or isinstance(f, bool) or f < FORMAT:
        sys.exit(f"kanban: {path} has an unknown format {f!r}")
    if f > FORMAT:
        sys.exit(
            f"kanban: {path} is in format {f}, newer than this kanban reads ({FORMAT}); update Agent Kanban"
        )
    return f


def repos_of(c):
    """The repos a card names, compared without case (ui/model.ts reposOf)."""
    return sorted({r.strip().lower() for r in (c.get("repo") or "").split(",") if r.strip()})


def summary(cards):
    """What the active file keeps about the archive, recomputed from it on every write of it: the
    ids by status (no id is given twice; a dependency is met once its card is done), and per
    project the cards by phase (null for none) as [project, phase, done, archived] and the repos
    they name."""
    ids = {"done": [], "archived": []}
    counts, repos = {}, {}
    for c in cards:
        done = c.get("status") == "done"
        ids["done" if done else "archived"].append(c["id"])
        phase = c["phase"] if isinstance(c.get("phase"), int) else None
        row = counts.setdefault((c["project"], phase), [0, 0])
        row[0 if done else 1] += 1
        for r in repos_of(c):
            mine = repos.setdefault(c["project"], {})
            mine[r] = mine.get(r, 0) + 1
    order = sorted(counts, key=lambda k: (k[0], k[1] is not None, k[1] or 0))
    return {
        "ids": ids,
        "counts": [[p, ph, *counts[(p, ph)]] for p, ph in order],
        "repos": {p: dict(sorted(r.items())) for p, r in sorted(repos.items())},
    }


def read_archive(path, shadow=()):
    """The archive's cards. A card whose id the active file also holds is left out: the active file
    decides where a card is."""
    arch = archive_path(path)
    try:
        data = load(arch)
    except FileNotFoundError:
        sys.exit(
            f"kanban: the archive of {path} is missing ({arch}); nothing was changed. Put it back, "
            f"or, if the board moved to two files here, start again from {backup_path(path)}"
        )
    if format_of(arch, data) != FORMAT or not isinstance(data.get("cards"), list):
        sys.exit(f"kanban: {arch} is not an archive file")
    return [c for c in data["cards"] if c.get("id") not in shadow]


class Board:
    """A board in memory: the active file's data (its cards under "cards") and the archive's cards,
    read on first use."""

    def __init__(self, path, data):
        self.path, self.data = path, data
        self._archive = None

    def summary(self):
        return self.data.get("archive") or EMPTY_SUMMARY

    def archive(self):
        if self._archive is None:
            self._archive = read_archive(self.path, {c["id"] for c in self.data["cards"]})
        return self._archive

    def archived_ids(self):
        ids = self.summary()["ids"]
        return set(ids["done"]) | set(ids["archived"])

    def done_ids(self):
        """The ids of done cards: a dependency on one is met."""
        active = {c["id"] for c in self.data["cards"]}
        done = {c["id"] for c in self.data["cards"] if c["status"] == "done"}
        return done | (set(self.summary()["ids"]["done"]) - active)

    def find(self, cid):
        """The card with id cid in either file, or None. The archive is read only for an id it holds."""
        for c in self.data["cards"]:
            if c["id"] == cid:
                return c
        if cid not in self.archived_ids():
            return None
        return next((c for c in self.archive() if c["id"] == cid), None)

    def card(self, cid):
        found = self.find(cid)
        if found is None:
            sys.exit(f"kanban: no card {cid}")
        return found


def active_out(data, cards, kept):
    """The active file as written: format first, the board's own keys, its cards and kept, the
    summary of the archive."""
    out = {"format": FORMAT}
    out.update({k: v for k, v in data.items() if k not in ("format", "cards", "active", "archive")})
    out["active"] = cards
    out["archive"] = kept
    return out


def save_board(b):
    """Writes the board. A card goes to the file its status belongs in. A write that changes or reads
    the archive writes both files, the one a card moves into first, so a write cut short leaves a
    card in both files (the active file decides) and never in neither."""
    b.data["updated"] = now()
    cards = b.data["cards"]
    if b._archive is None and not any(c["status"] in FINISHED for c in cards):
        write_json(b.path, active_out(b.data, cards, b.summary()), ".kanban.")
        return
    archive = b.archive()
    back = [c for c in archive if c["status"] not in FINISHED]
    kept = [c for c in archive if c["status"] in FINISHED]
    kept += [c for c in cards if c["status"] in FINISHED]
    b.data["cards"] = [c for c in cards if c["status"] not in FINISHED] + back
    b._archive = kept
    arch = {"format": FORMAT, "updated": b.data["updated"], "cards": kept}
    active = active_out(b.data, b.data["cards"], summary(kept))
    b.data["archive"] = active["archive"]
    for path, data in [(b.path, active), (archive_path(b.path), arch)][:: 1 if back else -1]:
        write_json(path, data, ".kanban.")


def create_board(path):
    """Writes a new, empty board at path. An archive already beside it (its active file was lost)
    stays, and the summary counts its cards, so none of their ids is given again. Answers how many
    cards that archive holds, or None when there was none."""
    arch = archive_path(path)
    kept = read_archive(path) if os.path.exists(arch) else None
    if kept is None:
        write_json(arch, {"format": FORMAT, "updated": now(), "cards": []}, ".kanban.")
    write_json(path, active_out({"updated": now()}, [], summary(kept or [])), ".kanban.")
    return None if kept is None else len(kept)


def ids_of(cards):
    return Counter(str(c.get("id")) for c in cards)


def migrate(path, old):
    """Moves a one-file board to two files, holding the board's write lock. The old file is kept as
    <name>.json.migrated (a hard link, so it is the old file itself). An archive already beside it
    is refused unless the backup is this very file: a move of it that was cut short, done again."""
    arch, backup = archive_path(path), backup_path(path)
    resumed = os.path.exists(backup) and os.path.samefile(backup, path)
    if os.path.exists(arch) and not resumed:
        sys.exit(
            f"kanban: {path} is a one-file board, but the archive {arch} beside it was not made "
            f"from it; nothing was changed. The board as it was before is {backup}: move the cards "
            f"to keep from {path} into it, move {arch} away, and put it back as {path}"
        )
    if os.path.exists(backup) and not resumed:
        sys.exit(
            f"kanban: {path} is a one-file board, but {backup} already exists; nothing was "
            f"changed. Move {backup} away and run the command again"
        )
    if not resumed:
        os.link(path, backup)
    cards = old["cards"]
    active = [c for c in cards if c.get("status") not in FINISHED]
    finished = [c for c in cards if c.get("status") in FINISHED]
    write_json(
        arch, {"format": FORMAT, "updated": old.get("updated"), "cards": finished}, ".kanban."
    )
    data = active_out(old, active, summary(finished))
    written = read_archive(path)
    if ids_of(written) + ids_of(data["active"]) != ids_of(cards) or len(written) != len(finished):
        os.unlink(arch)
        sys.exit(f"kanban: moving {path} to two files lost cards; nothing was changed")
    write_json(path, data, ".kanban.")
    print(
        f"kanban: moved the board {path} to two files: {len(active)} cards stay, {len(finished)} "
        f"done or archived went to {arch}; the old file is kept as {backup}",
        file=sys.stderr,
    )
    return data


def open_board(path):
    """The board at path. A one-file board moves to two files first, under the write lock."""
    data = load(path)
    if format_of(path, data) == 1:
        lock_board(path, True)
        data = load(path)
        if format_of(path, data) == 1:
            data = migrate(path, data)
    if not isinstance(data.get("active"), list):
        sys.exit(f'kanban: {path} is not a board file (no "active" list)')
    if not os.path.exists(archive_path(path)):
        read_archive(path)
    data["cards"] = data.pop("active")
    return Board(path, data)


def combined(b):
    """The whole board as one file, every card under "cards": what kanban edit opens."""
    out = {k: v for k, v in b.data.items() if k not in ("format", "cards", "archive")}
    out["cards"] = b.data["cards"] + b.archive()
    return out


def save_combined(path, edited):
    """Writes an edited whole board (see combined) back as two files, each card where its status
    belongs; the caller holds the write lock."""
    b = Board(path, {k: v for k, v in edited.items() if k not in ("format", "archive")})
    b._archive = []
    save_board(b)
