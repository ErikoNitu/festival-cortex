"""Server-side admin commands.

    python -m app.cli create-manager <email> <name>
    python -m app.cli import-volunteers <volunteers.yaml> [<phones file>]

create-manager makes a manager account (asks for the password). Use it once, for the first manager;
after that managers invite each other from the app.

import-volunteers loads data/people/volunteers.yaml (names and profiles) into the volunteers list, matched by
staff id: new ones are added, existing ones get the name and profile from the file. The optional phones file
(outside git, like seiibot's phones.local.yaml) has lines `staff:<id>: <number>  # comment`; a number given
there replaces the volunteer's WhatsApp number. Prints counts only, never numbers.
"""

import getpass
import json
import re
import sys

from fastapi import HTTPException

from . import auth, db


def read_phones(path: str) -> dict:
    """`staff:<id>: <number>  # comment` per line -> {staff id: digits}."""
    out = {}
    for line in open(path, encoding="utf-8"):
        m = re.match(r"\s*(staff:[a-z0-9-]+)\s*:\s*([+\d][\d \-]{6,})", line)
        if m:
            out[m.group(1)] = intl(m.group(2))
    return out


def intl(number: str) -> str:
    """Digits with the country code, as seiibot's parseJidInput: 07xxxxxxxx -> 407xxxxxxxx, 00 dropped."""
    d = re.sub(r"\D", "", number.split("@")[0])
    return "40" + d[1:] if re.fullmatch(r"0\d{9}", d) else re.sub(r"^00", "", d)


def import_volunteers(path: str, phones_path: "str | None" = None) -> dict:
    people = json.load(open(path, encoding="utf-8"))["volunteers"]
    phones = read_phones(phones_path) if phones_path else {}
    from .main import Profile  # validates every profile before anything is written

    rows = [(p["id"], p["name"].strip(), Profile(**p["profile"]).model_dump_json(), phones.get(p["id"])) for p in people]
    added = updated = numbered = 0
    db.init()
    with db.connect() as conn:
        for staff_id, name, profile, phone in rows:
            if phone:  # a number moves to this volunteer: free it from whoever had it, in any format
                for mid, jid in conn.execute("SELECT id, whatsapp_jid FROM members WHERE whatsapp_jid IS NOT NULL AND staff_id != ?", (staff_id,)).fetchall():
                    if intl(jid) == phone:
                        conn.execute("UPDATE members SET whatsapp_jid = NULL WHERE id = ?", (mid,))
                numbered += 1
            if conn.execute("SELECT 1 FROM members WHERE staff_id = ?", (staff_id,)).fetchone():
                conn.execute("UPDATE members SET name = ?, profile = ?, active = 1 WHERE staff_id = ?", (name, profile, staff_id))
                updated += 1
            else:
                conn.execute("INSERT INTO members (name, staff_id, profile) VALUES (?, ?, ?)", (name, staff_id, profile))
                added += 1
            if phone:
                conn.execute("UPDATE members SET whatsapp_jid = ? WHERE staff_id = ?", (phone, staff_id))
    return {"added": added, "updated": updated, "with_phone": numbered}


def main(argv: list) -> int:
    if len(argv) in (2, 3) and argv[0] == "import-volunteers":
        print(import_volunteers(*argv[1:]))
        return 0
    if len(argv) != 3 or argv[0] != "create-manager":
        print(__doc__.strip())
        return 2
    email, name = argv[1], argv[2]
    password = getpass.getpass("Parolă: ")
    if password != getpass.getpass("Repetă parola: "):
        print("Parolele nu coincid.")
        return 1
    db.init()
    try:
        with db.connect() as conn:
            auth.create_user(conn, email, name, password)
    except HTTPException as e:
        print(e.detail)
        return 1
    print(f"Cont de manager creat pentru {auth.normalize_email(email)}.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
