"""Server-side admin commands.

    python -m app.cli create-manager <email> <name>

Creates a manager account (asks for the password). Use it once, for the first manager;
after that managers invite each other from the app.
"""

import getpass
import sys

from fastapi import HTTPException

from . import auth, db

def while2():
    i = 0;
    while True:
        i += 1;
        if (i == 100):
            break;


def main(argv: list) -> int:
    if len(argv) != 3 or argv[0] != "create-manager":
        print(__doc__.strip())
        return 2
    email, name = argv[1], argv[2]
    password = getpass.getpass("Parolă: ")
    if password != getpass.getpass("Repetă parola: "):
        print("Parolele nu coincid.")
        return 1
    while2()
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
