"""The images on card notes: each is a copy in the store, at files/<board>/<card-id>/<name>, and the
card's "images" list names it ({"note": <the note's place in "notes", from 0>, "path": <relative to
the store>}). Notes stay plain strings, so a CLI that does not know images reads the same board.

Every folder on the way is opened without following symlinks, and files are made and removed through
the open folder, so nothing outside files/ is ever written or deleted."""

import os
import secrets
import stat
import sys
from contextlib import contextmanager

from kanban_cli.board import archive_path
from kanban_cli.storage import store, valid_name

FILES = "files"
MAX_MB = 10
MAX_BYTES = MAX_MB * 1024 * 1024
FOLDER_FLAGS = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW


def image_flags(words):
    """(the words without the --image flags, the paths they name). A word --image takes the word
    after it, --image=<path> holds its own."""
    rest, paths, i = [], [], 0
    while i < len(words):
        w = words[i]
        if w == "--image" or w.startswith("--image="):
            path = w[len("--image=") :] if w != "--image" else "".join(words[i + 1 : i + 2])
            if not path:
                sys.exit(
                    "kanban: --image needs the path of an image (a text that starts a word with it goes after --)"
                )
            paths.append(path)
            i += 1 if w != "--image" else 2
        else:
            rest.append(w)
            i += 1
    return rest, paths


def image_type(data):
    """The file extension for an image's first bytes, or None when they are no PNG, JPEG or WebP."""
    if data[:8] == b"\x89PNG\r\n\x1a\n" and data[12:16] == b"IHDR":
        return "png"
    if data[:3] == b"\xff\xd8\xff":
        return "jpg"
    if data[:4] == b"RIFF" and data[8:15] == b"WEBPVP8":
        return "webp"
    return None


def read_image(path):
    """(the bytes, the extension) of the image at path, or a refusal."""
    try:
        # Non-blocking, so a named pipe is refused below instead of waited on.
        fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK)
        if not stat.S_ISREG(os.fstat(fd).st_mode):
            sys.exit(f"kanban: --image {path} is not a file; nothing was changed")
        with os.fdopen(fd, "rb") as f:
            data = f.read(MAX_BYTES + 1)
    except (OSError, ValueError) as e:
        why = getattr(e, "strerror", None) or e
        sys.exit(
            f"kanban: cannot read --image {path} ({why}); nothing was changed (a text that "
            "mentions --image goes after --)"
        )
    ext = image_type(data)
    if ext is None:
        sys.exit(f"kanban: --image {path} is not a PNG, JPEG or WebP image; nothing was changed")
    if len(data) > MAX_BYTES:
        sys.exit(f"kanban: --image {path} is over {MAX_MB} MB; nothing was changed")
    return data, ext


def folder_names(path, cid):
    """The folder names from the store down to card cid's images on the board at path, or None for a
    board outside the store or an id that cannot name a folder: neither has images."""
    name = os.path.basename(path)[: -len(".json")] if path.endswith(".json") else ""
    in_store = os.path.realpath(os.path.dirname(os.path.abspath(path))) == os.path.realpath(store())
    return (FILES, name, cid) if in_store and valid_name(name) and valid_name(cid) else None


@contextmanager
def open_folder(names, create=False):
    """The store's folder names[0]/names[1]/... as an open directory, never through a symlink."""
    fd = os.open(store(), os.O_RDONLY | os.O_DIRECTORY)
    try:
        for name in names:
            if create:
                try:
                    os.mkdir(name, 0o700, dir_fd=fd)
                except FileExistsError:
                    pass
            below = os.open(name, FOLDER_FLAGS, dir_fd=fd)
            os.close(fd)
            fd = below
        yield fd
    finally:
        os.close(fd)


@contextmanager
def added_images(path, target, sources):
    """Copies the images at sources into target's folder and records them on its newest note; the
    caller saves the board inside the block. A refused image stops before anything is written, and
    when the save fails, the copies the board files do not name are removed."""
    if not sources:
        yield
        return
    names = folder_names(path, target["id"])
    if names is None:
        sys.exit(
            f"kanban: --image needs a board in the store and a plain card id, not {target['id']} "
            f"in {path}; nothing was changed"
        )
    images = [read_image(p) for p in sources]
    made = []
    try:
        with open_folder(names, create=True) as folder:
            for data, ext in images:
                name = f"{secrets.token_hex(8)}.{ext}"
                flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW
                fd = os.open(name, flags, 0o600, dir_fd=folder)
                made.append(name)
                with os.fdopen(fd, "wb") as f:
                    f.write(data)
        note = len(target["notes"]) - 1
        target.setdefault("images", []).extend(
            {"note": note, "path": "/".join((*names, name))} for name in made
        )
        yield
    except BaseException as e:
        drop_unnamed(path, names, made)
        if isinstance(e, OSError):
            sys.exit(f"kanban: could not save the note with its image ({e})")
        raise


def drop_unnamed(path, names, made):
    """Removes the files in made that neither board file names: a save that failed after it wrote
    the archive has already recorded them."""
    if not made:
        return
    try:
        text = ""
        for p in (path, archive_path(path)):
            with open(p, encoding="utf-8") as f:
                text += f.read()
        with open_folder(names) as folder:
            for name in made:
                if name not in text:
                    os.unlink(name, dir_fd=folder)
    except OSError as e:
        print(f"kanban: a copied image may be left in {store()}/{FILES} ({e})", file=sys.stderr)


def delete_images(path, cid):
    """Removes card cid's own images folder; the caller has saved the board without the card."""
    names = folder_names(path, cid)
    if names is None:
        return
    try:
        with open_folder(names[:-1]) as board:
            folder = os.open(cid, FOLDER_FLAGS, dir_fd=board)
            try:
                for name in os.listdir(folder):
                    os.unlink(name, dir_fd=folder)
            finally:
                os.close(folder)
            os.rmdir(cid, dir_fd=board)
    except FileNotFoundError:
        pass
    except OSError as e:
        where = os.path.join(store(), *names)
        print(f"kanban: the images in {where} were not all removed ({e})", file=sys.stderr)


def images_of(card, note):
    """The paths, relative to the store, of the images on the card's note at that place."""
    held = card.get("images")
    return [
        x["path"]
        for x in (held if isinstance(held, list) else [])
        if isinstance(x, dict) and x.get("note") == note and isinstance(x.get("path"), str)
    ]
