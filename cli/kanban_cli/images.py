"""The images on card notes: each is a copy in the store, at files/<board>/<card-id>/<name>, and the
card's "images" list names it ({"note": <the note's place in "notes", from 0>, "path": <relative to
the store>}). Notes stay plain strings, so a CLI that does not know images reads the same board.

Every folder on the way is opened without following symlinks, and files are made and removed through
the open folder, so nothing outside files/ is ever written or deleted. Windows cannot work through an
open folder: there the folders are checked by path, with the limit checked_path states."""

import errno
import json
import os
import secrets
import stat
import sys
from contextlib import contextmanager

from kanban_cli.board import archive_path
from kanban_cli.storage import WINDOWS, create_file, is_link, load, store, valid_name

FILES = "files"
MAX_MB = 10
MAX_BYTES = MAX_MB * 1024 * 1024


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
        fd = os.open(path, os.O_RDONLY | (os.O_BINARY if WINDOWS else os.O_NONBLOCK))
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


def board_name(path):
    """The name of the board at path, or None for a board outside the store: it has no images. The
    folder is resolved as the system opens it, a symlink before the .. after it."""
    name = os.path.basename(path)[: -len(".json")] if path.endswith(".json") else ""
    in_store = os.path.realpath(os.path.dirname(path)) == os.path.realpath(store())
    return name if in_store and valid_name(name) else None


def plain_names(names):
    """Whether each of names stands for itself as a file name. Windows drops the dots a name ends
    with, so there such a name would reach another file."""
    return all(valid_name(n) and not (WINDOWS and n.endswith(".")) for n in names)


def checked_path(names):
    """Windows only: the path of the store's folder names[0]/names[1]/..., refused when any of them
    is a symlink or a junction. The path is checked, then used: a program that swaps a folder for a
    junction between the two is not caught, so every write and every delete checks again."""
    path = store()
    for name in names:
        path = os.path.join(path, name)
        if is_link(path):
            raise OSError(errno.ELOOP, "a symlink or a junction is in the way", path)
    return path


@contextmanager
def open_folder(names, create=False):
    """The store's folder names[0]/names[1]/..., never through a symlink, for new_file, delete_file
    and delete_folder: an open directory, or on Windows its names, which each of those checks."""
    if WINDOWS:
        for i in range(len(names) if create else 0):
            try:
                # No mode: with 0o700 Python gives the folder its own access list, which can shut
                # out the user's programs. Without one it takes the store folder's access.
                os.mkdir(os.path.join(checked_path(names[:i]), names[i]))
            except FileExistsError:
                pass
        checked_path(names)
        yield names
        return
    flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
    fd = os.open(store(), os.O_RDONLY | os.O_DIRECTORY)
    try:
        for name in names:
            if create:
                try:
                    os.mkdir(name, 0o700, dir_fd=fd)
                except FileExistsError:
                    pass
            below = os.open(name, flags, dir_fd=fd)
            os.close(fd)
            fd = below
        yield fd
    finally:
        os.close(fd)


def new_file(folder, name):
    """A descriptor for the new file name in the folder open_folder gave."""
    if WINDOWS:
        return create_file(os.path.join(checked_path(folder), name), 0o600)
    flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW
    return os.open(name, flags, 0o600, dir_fd=folder)


def delete_file(folder, name):
    if WINDOWS:
        os.unlink(os.path.join(checked_path(folder), name))
    else:
        os.unlink(name, dir_fd=folder)


def delete_folder(folder, name):
    """Removes the empty folder name; a link in its place stays."""
    if WINDOWS:
        os.rmdir(checked_path((*folder, name)))
    else:
        os.rmdir(name, dir_fd=folder)


@contextmanager
def added_images(path, target, sources):
    """Copies the images at sources into target's folder and records them on its newest note; the
    caller saves the board inside the block. A refused image stops before anything is written, and
    when the save fails, the copies the board files do not name are removed (one that failed after it
    wrote the archive has recorded them)."""
    if not sources:
        yield
        return
    names = (FILES, board_name(path), target["id"])
    if not plain_names(names):
        sys.exit(
            f"kanban: --image needs a board in the store and a plain card id, not {target['id']} "
            f"in {path}; nothing was changed"
        )
    images = [read_image(p) for p in sources]
    made = []  # the copies' paths, relative to the store
    try:
        with open_folder(names, create=True) as folder:
            for data, ext in images:
                name = f"{secrets.token_hex(8)}.{ext}"
                fd = new_file(folder, name)
                made.append("/".join((*names, name)))
                with os.fdopen(fd, "wb") as f:
                    f.write(data)
        note = len(target["notes"]) - 1
        target.setdefault("images", []).extend({"note": note, "path": image} for image in made)
        yield
    except BaseException as e:
        drop_unnamed(path, made)
        if isinstance(e, OSError):
            sys.exit(f"kanban: could not save the note with its image ({e})")
        raise


def drop_unnamed(path, images):
    """Deletes the files at images (paths relative to the store) that the board at path no longer
    names, then their folders once empty. The caller holds the board's lock. The paths may come from
    a hand-edited board, so only files/<this board>/<folder>/<name> is taken, and a name found
    anywhere in either board file, in any case, keeps its file. Nothing goes when a board file
    cannot be read."""
    board = board_name(path)
    if not images or board is None:
        return
    try:
        text = "".join(
            json.dumps(load(p), ensure_ascii=False) for p in (path, archive_path(path))
        ).lower()
    except (OSError, ValueError) as e:
        print(f"kanban: the images were left in {store()}/{FILES} ({e})", file=sys.stderr)
        return
    for image in dict.fromkeys(images):
        parts = image.split("/")
        if len(parts) != 4 or parts[:2] != [FILES, board] or not plain_names(parts[1:]):
            continue
        if parts[3].lower() in text:
            continue
        try:
            with open_folder(parts[:3]) as folder:
                delete_file(folder, parts[3])
            with open_folder(parts[:2]) as above:
                delete_folder(above, parts[2])
        except OSError as e:
            if e.errno not in (errno.ENOENT, errno.ENOTEMPTY, errno.EEXIST):
                print(f"kanban: could not remove {store()}/{image} ({e})", file=sys.stderr)


def images_of(card, note=None):
    """The paths, relative to the store, of the images on the card's note at that place, or of all
    the card's images."""
    held = card.get("images")
    return [
        x["path"]
        for x in (held if isinstance(held, list) else [])
        if isinstance(x, dict) and note in (None, x.get("note")) and isinstance(x.get("path"), str)
    ]
