"""Runs the real CLI in subprocesses with piped output, on Windows as on Linux:
python -I cli/tests/test_kanban.py. Every test has its own home, store and folders, all temporary."""

import contextlib
import json
import os
import shutil
import stat
import subprocess
import sys
import tempfile
import time
import unittest

CLI = os.path.join(os.path.dirname(os.path.dirname(os.path.realpath(__file__))), "kanban")
WINDOWS = os.name == "nt"
TITLE = "café 日本語 ✓"
PNG = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR" + bytes(range(256)) + b"\r\n\n\r\x1a"
# Opens a file as any program would and keeps it open until its stdin closes.
HOLDER = "import sys; f = open(sys.argv[1], 'rb'); print('open', flush=True); sys.stdin.read()"
# Runs the CLI's entry point with a command that prints, then does what argv[2] says.
ENTRY = """
import os, runpy, sys
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(sys.argv[1]))
import kanban_cli.cli
def main(argv):
    print("printed")
    exec(sys.argv[2])
kanban_cli.cli.main = main
runpy.run_path(sys.argv[1], run_name="__main__")
"""


def link_folder(link, target):
    """A junction on Windows, which needs no privilege; a symlink elsewhere."""
    if WINDOWS:
        subprocess.run(
            ["cmd", "/c", "mklink", "/J", link, target], check=True, stdout=subprocess.DEVNULL
        )
    else:
        os.symlink(target, link)
    if not os.path.isdir(link):
        raise AssertionError(f"no link was made at {link}")


def files_under(folder):
    """Every file and folder below folder, with the files' bytes."""
    found = {}
    for at, folders, files in os.walk(folder):
        found.update({os.path.relpath(os.path.join(at, d), folder): None for d in folders})
        for name in files:
            path = os.path.join(at, name)
            found[os.path.relpath(path, folder)] = read(path)
    return found


def read(path):
    with open(path, "rb") as f:
        return f.read()


def icacls(*args):
    subprocess.run(["icacls", *args], check=True, stdout=subprocess.DEVNULL)


def grant_guests(folder):
    """An inheritable entry for Guests, named by SID: only a folder that inherits has it."""
    icacls(folder, "/grant", "*S-1-5-32-546:(OI)(CI)(RX)")


class CliTest(unittest.TestCase):
    def setUp(self):
        self.tmp = os.path.realpath(tempfile.mkdtemp(prefix="kanban-test-"))
        self.addCleanup(shutil.rmtree, self.tmp)
        self.store = os.path.join(self.tmp, "store")
        self.work = self.folder("work")
        self.env = {k: v for k, v in os.environ.items() if not k.startswith(("ORCA_", "KANBAN_"))}
        self.env.update(HOME=self.tmp, USERPROFILE=self.tmp, KANBAN_HOME=self.store)
        for name in ("VISUAL", "EDITOR"):
            self.env.pop(name, None)
        self.board = os.path.join(self.store, "demo.json")
        self.ok("init", "demo")

    def folder(self, name):
        path = os.path.join(self.tmp, name)
        os.mkdir(path)
        return path

    def start(self, *args, cwd=None):
        return subprocess.Popen(
            [sys.executable, "-I", CLI, *args],
            cwd=cwd or self.work,
            env=self.env,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )

    def end(self, process):
        """(exit status, stdout, stderr), both streams read as UTF-8 and never a traceback."""
        out, err = (x.decode("utf-8") for x in process.communicate(timeout=60))
        self.assertNotIn("Traceback", err)
        return process.returncode, out, err

    def ok(self, *args, cwd=None):
        code, out, err = self.end(self.start(*args, cwd=cwd))
        self.assertEqual(code, 0, err)
        return out

    def refused(self, *args, cwd=None):
        code, _, err = self.end(self.start(*args, cwd=cwd))
        self.assertEqual(code, 1, err)
        self.assertTrue(err.startswith("kanban: "), err)
        return err

    def hold(self, path):
        """Another process with path open, and the function that makes it let go."""
        process = subprocess.Popen(
            [sys.executable, "-I", "-c", HOLDER, path],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
        )
        self.assertEqual(process.stdout.readline().strip(), b"open")

        def let_go():
            if process.returncode is None:
                process.communicate(timeout=60)

        self.addCleanup(let_go)
        return let_go

    def image(self):
        path = os.path.join(self.tmp, "shot.png")
        with open(path, "wb") as f:
            f.write(PNG)
        return path

    def assert_guests_entry(self, folder, saved):
        """folder's access list, written to the file saved, has the entry of grant_guests."""
        icacls(folder, "/save", saved)
        # UTF-16 LE, with or without a BOM. BG is Guests in the list's SDDL.
        self.assertIn(";;;BG)", read(saved).decode("utf-16-le"))

    @contextlib.contextmanager
    def editing(self, temp):
        """`kanban edit` with temp as the temporary folder, held while its editor is open: the folder
        that holds the copy. The editor changes nothing."""
        script = os.path.join(self.tmp, "holder.py")
        with open(script, "w", encoding="utf-8") as f:
            f.write(
                "import os, sys\n"
                "sys.stdout.reconfigure(encoding='utf-8')\n"
                "print(os.path.dirname(sys.argv[-1]), flush=True)\n"
                "sys.stdin.readline()\n"
            )
        self.env.update(TEMP=temp, TMP=temp, TMPDIR=temp)
        self.env["EDITOR"] = f'"{sys.executable}" -I "{script}"'
        process = subprocess.Popen(
            [sys.executable, "-I", CLI, "edit"],
            cwd=self.work,
            env=self.env,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
        try:
            folder = process.stdout.readline().decode("utf-8").rstrip("\r\n")
            self.assertEqual(os.path.dirname(folder), temp)
            self.assertTrue(os.path.basename(folder).startswith("kanban-edit-"), folder)
            yield folder
        finally:
            code, _, err = self.end(process)
        self.assertEqual(code, 0, err)

    def card(self, cid):
        return json.loads(self.ok("show", cid, "--json"))

    def test_set_without_a_value_says_how_to_clear_it_on_this_system(self):
        self.ok("add", "demo", "A card", "--check", "it holds")
        before = files_under(self.store)
        err = self.refused("set", "demo-1", "check")
        self.assertIn('give an empty value: ""', err)
        self.assertEqual("""write '""' there""" in err, WINDOWS, err)
        self.assertEqual(files_under(self.store), before)
        self.ok("set", "demo-1", "check", "")

    def test_a_title_outside_ascii_reads_back_unchanged(self):
        self.assertEqual(self.ok("add", "web", TITLE), "web-1\n")
        self.assertIn(TITLE, self.ok("list"))
        self.assertIn(TITLE, self.ok("show", "web-1"))
        self.assertIn(TITLE, json.dumps(self.card("web-1"), ensure_ascii=False))
        self.assertEqual(json.loads(read(self.board))["active"][0]["title"], TITLE)
        self.assertIn(TITLE.encode(), read(self.board))
        self.assertEqual(self.ok("close", "web-1", TITLE), "web-1: done\n")
        done = json.loads(read(self.board + ".archive"))["cards"][0]
        self.assertEqual((done["title"], done["status"]), (TITLE, "done"))
        self.assertTrue(done["notes"][-1].endswith(f"closed: {TITLE}"))
        self.assertIn(TITLE, self.ok("list", "-a"))
        # An error goes through stderr, which end() reads as UTF-8 too.
        self.assertIn(TITLE, self.refused("show", TITLE))

    def unread(self, *args):
        """(exit status, stderr) of Python run on args, its stdout a pipe whose reader has closed."""
        reader, writer = os.pipe()
        os.close(reader)
        try:
            done = subprocess.run(
                [sys.executable, "-I", *args],
                cwd=self.work,
                env=self.env,
                stdin=subprocess.DEVNULL,
                stdout=writer,
                stderr=subprocess.PIPE,
                timeout=60,
            )
        finally:
            os.close(writer)
        return done.returncode, done.stderr.decode("utf-8")

    def test_a_reader_that_closed_the_pipe_causes_no_error_text(self):
        self.assertEqual(self.unread(CLI, "-h"), (1, ""))
        # More than the output buffer holds, so the write fails inside the command.
        self.ok("add", "web", "Long", "--description", "x" * 4000)
        for _ in range(3):
            self.ok("note", "web-1", "y" * 4000)
        self.assertEqual(self.unread(CLI, "show", "web-1"), (1, ""))

    def test_a_commands_own_error_shows_when_the_reader_closed_the_pipe(self):
        self.assertEqual(
            self.unread("-c", ENTRY, CLI, "sys.exit('kanban: refused')"), (1, "kanban: refused\n")
        )
        # EINVAL is also what Windows gives for the closed pipe.
        code, err = self.unread("-c", ENTRY, CLI, "raise OSError(22, 'from the command')")
        self.assertEqual(code, 1)
        self.assertTrue(err.endswith("OSError: [Errno 22] from the command\n"), err)
        self.assertNotIn("BrokenPipeError", err)

    def test_a_write_waits_for_a_reader_that_lets_go(self):
        self.ok("add", "web", "first")
        let_go = self.hold(self.board)
        write = self.start("add", "web", "second")
        time.sleep(0.7)
        if WINDOWS:
            self.assertIsNone(write.poll())
        let_go()
        self.assertEqual(self.end(write)[:2], (0, "web-2\n"))
        self.assertEqual(self.card("web-2")["title"], "second")

    @unittest.skipUnless(WINDOWS, "only Windows refuses to replace an open file")
    def test_a_write_fails_plainly_when_the_reader_never_lets_go(self):
        self.ok("add", "web", "first")
        self.ok("add", "web", "finished")
        self.ok("close", "web-2")
        before = files_under(self.store)
        # Each is a write of the active file alone, of both files, and one that empties the archive.
        writes = (("add", "web", "second"), ("close", "web-1"), ("delete", "web-2"))
        for held in (self.board, self.board + ".archive"):
            let_go = self.hold(held)
            for args in writes[held != self.board :]:
                with self.subTest(held=os.path.basename(held), command=args[0]):
                    self.assertIn(held, self.refused(*args))
                    self.assertEqual(files_under(self.store), before)
            let_go()
        self.assertEqual(self.ok("close", "web-1"), "web-1: done\n")

    def test_writers_at_once_lose_no_change(self):
        for turn in range(3):
            writers = [self.start("add", "web", f"card {turn}.{n}") for n in range(8)]
            readers = [self.start("list") for _ in range(3)]
            for process in writers + readers:
                code, _, err = self.end(process)
                self.assertEqual(code, 0, err)
        cards = json.loads(read(self.board))["active"]
        self.assertEqual({c["id"] for c in cards}, {f"web-{n}" for n in range(1, 25)})
        self.assertEqual(
            {c["title"] for c in cards}, {f"card {t}.{n}" for t in range(3) for n in range(8)}
        )

    def test_unlink_leaves_no_placeholder_folder_and_no_file_holds_a_cr(self):
        other = self.folder("other")
        self.ok("link", "demo", cwd=other)
        self.ok("add", "web", "first")
        self.ok("add", "web", "second")
        self.ok("close", "web-1")
        self.ok("sizes", "on")
        written = {**files_under(self.store), **files_under(other)}
        names = {os.path.basename(p) for p in written}
        self.assertLessEqual(
            {"demo.json", "demo.json.archive", "registry.json", ".settings.json"}, names
        )
        self.assertLessEqual({".gitignore", "Agent Kanban"}, names)
        for path, data in written.items():
            self.assertNotIn(b"\r", data or b"", path)
        self.assertIn("removed", self.ok("unlink", cwd=other))
        self.assertEqual(os.listdir(other), [])

    def editor(self, write="f.write(text)"):
        """The words of an editor that changes "first" to "edited"."""
        script = os.path.join(self.tmp, "editor.py")
        with open(script, "w", encoding="utf-8") as f:
            f.write(
                "import sys\n"
                "with open(sys.argv[-1], 'rb') as f: text = f.read()\n"
                "text = text.replace(b'first', b'edited')\n"
                f"with open(sys.argv[-1], 'wb') as f: {write}\n"
            )
        self.env.update(TEMP=self.tmp, TMP=self.tmp, TMPDIR=self.tmp)
        return [sys.executable, "-I", script]

    def test_edit_takes_an_editor_with_its_path_quoted(self):
        self.ok("add", "web", "first")
        # Some editors start the file with a byte order mark.
        words = self.editor(r"f.write(b'\xef\xbb\xbf' + text)")
        self.env["EDITOR"] = " ".join(f'"{w}"' for w in words) + " --wait"
        self.ok("edit")
        self.assertEqual(self.card("web-1")["title"], "edited")

    @unittest.skipUnless(WINDOWS, "only Windows runs a .cmd by its bare name")
    def test_edit_finds_an_editor_that_is_a_cmd_file(self):
        self.ok("add", "web", "first")
        words = " ".join(f'"{w}"' for w in self.editor())
        tools = self.folder("tools")
        with open(os.path.join(tools, "myedit.cmd"), "w", encoding="utf-8") as f:
            f.write(f"@{words} %*\n")
        # As VS Code has it: a shell script of the same name beside the .cmd.
        with open(os.path.join(tools, "myedit"), "w", encoding="utf-8") as f:
            f.write("#!/bin/sh\n")
        self.env.update(EDITOR="myedit -w", PATH=tools + os.pathsep + self.env["PATH"])
        self.ok("edit")
        self.assertEqual(self.card("web-1")["title"], "edited")

    def program(self, folder, name, words):
        """A program that runs words and then its own arguments, found by its bare name on PATH."""
        path = os.path.join(folder, name + ".cmd" if WINDOWS else name)
        line = " ".join(f'"{w}"' for w in words)
        with open(path, "w", encoding="utf-8") as f:
            f.write(f"@{line} %*\n" if WINDOWS else f'#!/bin/sh\nexec {line} "$@"\n')
        os.chmod(path, 0o755)

    def test_edit_never_runs_a_program_from_the_current_folder(self):
        self.ok("add", "web", "first")
        for name in ("notepad", "nano", "myedit"):
            self.program(self.work, name, self.editor())
        # A PATH with no editor on it, so a planted program is the only one there is.
        self.env["PATH"] = os.pathsep.join([self.folder("tools"), ".", ""])
        self.assertIn("set EDITOR", self.refused("edit"))
        for variable in ("EDITOR", "VISUAL"):
            with self.subTest(variable=variable):
                self.env[variable] = "myedit -w"
                err = self.refused("edit")
                self.assertIn(f"no myedit on PATH ({variable} names it)", err)
        self.assertEqual(self.card("web-1")["title"], "first")

    def test_edit_takes_visual_then_editor_then_the_first_editor_on_path(self):
        tools = self.folder("tools")
        self.env["PATH"] = tools
        self.ok("add", "web", "title")

        def adds(letter):
            script = os.path.join(self.tmp, f"{letter}.py")
            with open(script, "w", encoding="utf-8") as f:
                f.write(
                    "import sys\n"
                    "with open(sys.argv[-1], 'rb') as f: text = f.read()\n"
                    f"text = text.replace(b'title\": \"', b'title\": \"{letter}')\n"
                    "with open(sys.argv[-1], 'wb') as f: f.write(text)\n"
                )
            return [sys.executable, "-I", script]

        def edited():
            self.ok("edit")
            return self.card("web-1")["title"][0]

        # Each one put on PATH comes before those already there.
        for letter, name in zip("abcde", ("notepad", "edit", "vi", "nano", "editor")):
            self.program(tools, name, adds(letter))
            self.assertEqual(edited(), letter)
        self.program(tools, "mine", adds("f"))
        self.env["EDITOR"] = "mine -w"
        self.assertEqual(edited(), "f")
        self.env["VISUAL"] = " ".join(f'"{w}"' for w in adds("g"))
        self.assertEqual(edited(), "g")
        self.env["VISUAL"] = " "
        self.assertEqual(edited(), "f")

    @unittest.skipUnless(WINDOWS, "only Windows has inherited access lists, read with icacls")
    def test_the_edit_folder_inherits_its_access(self):
        temp = self.folder("temp")
        grant_guests(temp)
        with self.editing(temp) as folder:
            self.assert_guests_entry(folder, os.path.join(self.tmp, "access"))

    @unittest.skipIf(WINDOWS, "Windows has access lists in place of modes")
    def test_the_edit_folder_is_its_owners_alone(self):
        self.addCleanup(os.umask, os.umask(0))
        with self.editing(self.folder("temp")) as folder:
            self.assertEqual(stat.S_IMODE(os.stat(folder).st_mode), 0o700)

    @unittest.skipUnless(WINDOWS, "only on Windows does edit wait for Enter")
    def test_edit_waits_for_an_editor_that_returns_early(self):
        self.ok("add", "web", "first")
        self.env.update(TEMP=self.tmp, TMP=self.tmp, EDITOR=f'"{sys.executable}" -I -c pass')
        # A terminal's stdin whose Enter comes after the file is saved.
        code = (
            "import glob, os, sys\n"
            "sys.dont_write_bytecode = True\n"
            "sys.path.insert(0, sys.argv[1])\n"
            "from kanban_cli.cli import main\n"
            "class Terminal:\n"
            "    def isatty(self): return True\n"
            "    def readline(self):\n"
            "        (copy,) = glob.glob(os.path.join(sys.argv[2], 'kanban-edit-*', 'demo.json'))\n"
            "        with open(copy, 'rb') as f: text = f.read()\n"
            "        with open(copy, 'wb') as f: f.write(text.replace(b'first', b'edited'))\n"
            "        return '\\n'\n"
            "sys.stdin = Terminal()\n"
            "main(['edit'])\n"
        )
        run = subprocess.run(
            [sys.executable, "-I", "-c", code, os.path.dirname(CLI), self.tmp],
            cwd=self.work,
            env=self.env,
            capture_output=True,
            timeout=60,
        )
        self.assertEqual(run.returncode, 0, run.stderr)
        self.assertIn(b"press Enter", run.stdout)
        self.assertEqual(self.card("web-1")["title"], "edited")

    @unittest.skipUnless(WINDOWS, "only Windows refuses to replace an open file")
    def test_an_edit_that_cannot_be_saved_is_kept(self):
        self.ok("add", "web", "first")
        self.env["EDITOR"] = " ".join(f'"{w}"' for w in self.editor())
        before = files_under(self.store)
        let_go = self.hold(self.board)
        err = self.refused("edit")
        let_go()
        self.assertIn("could not write", err)
        self.assertEqual(files_under(self.store), before)
        copy = err.strip().split("your edit is ")[1]
        self.assertEqual(json.loads(read(copy))["cards"][0]["title"], "edited")

    @unittest.skipUnless(WINDOWS, "only Windows refuses to remove an open file")
    def test_a_placeholder_held_open_stays_with_its_gitignore(self):
        other = self.folder("other")
        self.ok("link", "demo", cwd=other)
        before = files_under(other)
        let_go = self.hold(os.path.join(other, ".agent-kanban", "Agent Kanban"))
        out = self.ok("unlink", cwd=other)
        let_go()
        self.assertIn("left the placeholder folder in place", out)
        self.assertIn(f"then delete {os.path.join(other, '.agent-kanban')}", out)
        self.assertEqual(files_under(other), before)

    @unittest.skipUnless(WINDOWS, "only Windows runs the CLI through a Python launcher")
    def test_the_commands_it_prints_name_the_python_launcher(self):
        launcher = os.path.join(self.store, "bin", "kanban.py")
        os.mkdir(os.path.dirname(launcher))
        for python in ("py", "python"):
            with open(launcher, "w", encoding="utf-8") as f:
                f.write(f'PYTHON = "{python}"\n')
            path = launcher.replace("\\", "/")
            self.assertIn(f"only through {python} -I {path}, never", self.ok("prime"))
        for name in ("a b", "O'Neil", "(Work)", "a,b", "Mary O'Neil (a, b)"):
            self.env["KANBAN_HOME"] = quoted = self.folder(name)
            os.mkdir(os.path.join(quoted, "bin"))
            shutil.copy(launcher, os.path.join(quoted, "bin"))
            path = quoted.replace("\\", "/") + "/bin/kanban.py"
            self.assertIn(f'only through python -I "{path}", never', self.ok("prime"))
        self.env["KANBAN_HOME"] = refused = self.folder("$(id) & %OS%")
        os.mkdir(os.path.join(refused, "bin"))
        shutil.copy(launcher, os.path.join(refused, "bin"))
        out = self.ok("prime")
        self.assertIn("only through kanban, never", out)
        self.assertNotIn("$(id)", out)

    def test_the_placeholder_never_goes_through_a_link(self):
        other, outside = self.folder("other"), self.folder("outside")
        self.ok("link", "demo", cwd=other)
        shutil.move(os.path.join(other, ".agent-kanban"), outside)
        link = os.path.join(other, ".agent-kanban")
        link_folder(link, os.path.join(outside, ".agent-kanban"))
        before = files_under(outside)
        self.assertIn("left the placeholder folder in place", self.ok("unlink", cwd=other))
        self.assertIn("is a symlink", self.refused("link", "demo", cwd=other))
        self.assertEqual(files_under(outside), before)
        self.assertTrue(os.path.lexists(link))

    def test_an_image_is_copied_byte_for_byte_and_goes_with_its_card(self):
        self.ok("add", "web", "first")
        self.ok("note", "web-1", "look", "--image", self.image())
        (held,) = json.loads(read(self.board))["active"][0]["images"]
        self.assertRegex(held["path"], r"^files/demo/web-1/[0-9a-f]{16}\.png$")
        self.assertEqual(read(os.path.join(self.store, *held["path"].split("/"))), PNG)
        self.ok("delete", "web-1")
        self.assertEqual(files_under(os.path.join(self.store, "files")), {"demo": None})

    @unittest.skipUnless(WINDOWS, "only Windows has inherited access lists, read with icacls")
    def test_the_image_folders_inherit_their_access(self):
        grant_guests(self.store)
        self.ok("add", "web", "first")
        self.ok("note", "web-1", "look", "--image", self.image())
        for n, names in enumerate((("files",), ("files", "demo"), ("files", "demo", "web-1"))):
            with self.subTest(folder="/".join(names)):
                saved = os.path.join(self.tmp, f"access-{n}")
                self.assert_guests_entry(os.path.join(self.store, *names), saved)

    def test_an_image_folder_that_is_a_link_is_refused(self):
        image = self.image()
        for n, names in enumerate((("files",), ("files", "demo"), ("files", "demo", "{id}")), 1):
            with self.subTest(link="/".join(names)):
                cid = self.ok("add", "web", "first").strip()
                self.ok("note", cid, "look", "--image", image)
                place = os.path.join(self.store, *names).replace("{id}", cid)
                outside = os.path.join(self.tmp, f"outside-{n}")
                shutil.move(place, outside)
                link_folder(place, outside)
                there, board = files_under(outside), read(self.board)

                self.refused("note", cid, "again", "--image", image)
                self.assertEqual(files_under(outside), there)
                self.assertEqual(read(self.board), board)

                code, out, err = self.end(self.start("delete", cid))
                self.assertEqual((code, out), (0, f"{cid}: deleted\n"))
                self.assertIn("could not remove", err)
                self.assertEqual(files_under(outside), there)
                self.assertTrue(os.path.lexists(place))

                # rmdir takes a junction away and leaves its target; a symlink needs unlink.
                (os.rmdir if WINDOWS else os.unlink)(place)
                shutil.move(outside, place)


if __name__ == "__main__":
    unittest.main()
