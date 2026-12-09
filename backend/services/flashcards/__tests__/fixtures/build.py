#!/usr/bin/env python3
"""Builds the `.apkg` fixtures the import's tests read.

Not run by the test suite and not part of any gate: the packages it writes are
committed beside it, because a test that builds its own fixture from the code
under test proves only that the code agrees with itself. This script exists so
the provenance of those bytes is readable and reproducible.

Each package is a zip holding a SQLite collection written by the real SQLite
engine (`sqlite3` from Python's standard library), the `media` map, and the
media files. The collection's schema and the note types in `col.models` are
Anki's own, so the reader is exercised against the format rather than against
this repository's idea of it.

The one thing Python's standard library cannot write is a zstd frame, so the
compressed member is produced by Node's `zlib.zstdCompressSync` (Node 22.15+).

    python3 backend/services/flashcards/__tests__/fixtures/build.py
"""

import json
import os
import sqlite3
import subprocess
import tempfile
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))

BASIC = 1000000000001
CLOZE = 1000000000002
THREE_FIELDS = 1000000000003
UNKNOWN = 1999999999999

MODELS = {
    str(BASIC): {
        "id": BASIC,
        "name": "Basic",
        "type": 0,
        "flds": [{"name": "Front", "ord": 0}, {"name": "Back", "ord": 1}],
    },
    str(CLOZE): {
        "id": CLOZE,
        "name": "Cloze",
        "type": 1,
        "flds": [{"name": "Text", "ord": 0}, {"name": "Extra", "ord": 1}],
    },
    str(THREE_FIELDS): {
        "id": THREE_FIELDS,
        "name": "Three fields",
        "type": 0,
        "flds": [
            {"name": "A", "ord": 0},
            {"name": "B", "ord": 1},
            {"name": "C", "ord": 2},
        ],
    },
}

# The tables an Anki collection of this schema carries. `cards`, `revlog` and
# `graves` are written but never read: the reader has to find its two tables
# among them, and their indexes, without tripping over either.
SCHEMA = [
    """create table col (
      id integer primary key,
      crt integer not null,
      mod integer not null,
      scm integer not null,
      ver integer not null,
      dty integer not null,
      usn integer not null,
      ls integer not null,
      conf text not null,
      models text not null,
      decks text not null,
      dconf text not null,
      tags text not null)""",
    """create table notes (
      id integer primary key,
      guid text not null,
      mid integer not null,
      mod integer not null,
      usn integer not null,
      tags text not null,
      flds text not null,
      sfld integer not null,
      csum integer not null,
      flags integer not null,
      data text not null)""",
    """create table cards (
      id integer primary key,
      nid integer not null,
      did integer not null,
      ord integer not null,
      mod integer not null,
      usn integer not null,
      type integer not null,
      queue integer not null,
      due integer not null,
      ivl integer not null,
      factor integer not null,
      reps integer not null,
      lapses integer not null,
      left integer not null,
      odue integer not null,
      odid integer not null,
      flags integer not null,
      data text not null)""",
    """create table revlog (
      id integer primary key,
      cid integer not null,
      usn integer not null,
      ease integer not null,
      ivl integer not null,
      lastIvl integer not null,
      factor integer not null,
      time integer not null,
      type integer not null)""",
    "create table graves (usn integer not null, oid integer not null, type integer not null)",
    "create index ix_notes_usn on notes (usn)",
    "create index ix_cards_usn on cards (usn)",
    "create index ix_revlog_usn on revlog (usn)",
    "create index ix_cards_nid on cards (nid)",
    "create index ix_cards_sched on cards (did, queue, due)",
    "create index ix_revlog_cid on revlog (cid)",
]


def collection(note_types, notes):
    """A SQLite collection file, in a temporary path."""
    handle, path = tempfile.mkstemp(suffix=".anki2")
    os.close(handle)

    db = sqlite3.connect(path)
    for statement in SCHEMA:
        db.execute(statement)
    db.execute(
        "insert into col values (1, 1600000000, 1600000000, 1600000000, 11, 0, 0, 0, '{}', ?, '{}', '{}', '{}')",
        (json.dumps(note_types),),
    )
    db.executemany(
        "insert into notes values (?, ?, ?, 1600000000, 0, '', ?, 0, 0, 0, '')",
        [(note_id, f"guid{note_id}", mid, flds) for note_id, mid, flds in notes],
    )
    db.commit()
    db.close()
    return path


def read(path):
    with open(path, "rb") as handle:
        return handle.read()


def zstd(payload):
    """A zstd frame, from the one runtime this machine has that writes one."""
    script = (
        "const fs=require('node:fs'),z=require('node:zlib'),p=process.argv[1];"
        "fs.writeFileSync(p,z.zstdCompressSync(fs.readFileSync(p)))"
    )
    handle, path = tempfile.mkstemp(suffix=".zst")
    os.close(handle)
    with open(path, "wb") as out:
        out.write(payload)
    subprocess.run(["node", "-e", script, path], check=True)
    frame = read(path)
    os.unlink(path)
    return frame


def write(name, members):
    path = os.path.join(HERE, name)
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as archive:
        for member, payload in members.items():
            archive.writestr(member, payload)
    print(f"{name}: {os.path.getsize(path)} bytes")


def basic():
    notes = [
        (1, BASIC, "What is the capital of Syria?\u001fDamascus"),
        (2, BASIC, "First line<br>Second line\u001fThe answer\u001fignored"),
        # Four media references: two sounds and two images.
        (
            3,
            BASIC,
            "[sound:hello.mp3]Look at <img src=\"map.png\"> this\u001f"
            "An image and a sound<img src=\"second.png\">[sound:bye.mp3]",
        ),
        (4, THREE_FIELDS, "One\u001fTwo\u001fThree"),
        (5, UNKNOWN, "No note type\u001fNothing"),
        (6, BASIC, "\u001fOnly a back"),
        # Long enough to spill into overflow pages.
        (7, BASIC, ("طويل " * 2500).strip() + "\u001f" + ("الجواب " * 1200).strip()),
    ]
    path = collection(MODELS, notes)
    write("basic.apkg", {"collection.anki2": read(path), "media": "{}"})
    os.unlink(path)


def cloze():
    notes = [
        (11, CLOZE, "The {{c1::Nile}} is the longest river.\u001fA short note"),
        (
            12,
            CLOZE,
            "{{c1::Damascus}} is in {{c2::Syria}}, and {{c1::Aleppo}} is too.\u001f",
        ),
        (13, CLOZE, "No marker here at all.\u001fNothing to review"),
    ]
    path = collection(MODELS, notes)
    write(
        "cloze.apkg",
        {"collection.anki21": zstd(read(path)), "media": "{}"},
    )
    os.unlink(path)


def media():
    notes = [
        (21, BASIC, "[sound:first.mp3]Listen\u001fThe sound"),
        (22, BASIC, '<img src="picture.jpg">Describe it\u001fThe picture'),
    ]
    path = collection(MODELS, notes)
    write(
        "media.apkg",
        {
            "collection.anki2": read(path),
            "media": json.dumps({"0": "first.mp3", "1": "picture.jpg"}),
            "0": b"not really a sound",
            "1": b"not really a picture",
        },
    )
    os.unlink(path)


def thousand():
    """The acceptance deck: one thousand cards, and one that overflows a page."""
    notes = [
        (1000 + index, BASIC, f"Sentence {index + 1}\u001fAnswer {index + 1}")
        for index in range(999)
    ]
    notes.append((2000, BASIC, ("طويل جدا " * 900).strip() + "\u001fAnswer"))
    path = collection(MODELS, notes)
    write("thousand.apkg", {"collection.anki2": read(path), "media": "{}"})
    os.unlink(path)


if __name__ == "__main__":
    basic()
    cloze()
    media()
    thousand()
