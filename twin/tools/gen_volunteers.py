"""Deterministic generator for data/people/volunteers.yaml: the volunteers the WhatsApp bot dispatches to, with
what each can do (seed 2027). Run from repo root: python twin/tools/gen_volunteers.py

Output is YAML-compatible JSON, one volunteer per line, loaded into the tickets app with
`python -m app.cli import-volunteers data/people/volunteers.yaml [phones-file]`. No phone numbers here: the
phones file (outside git) maps `staff:<id>: <number>`. The first six are contrasting test profiles, the ones
given the team's real numbers for testing.
"""

import json
import random
import unicodedata
from pathlib import Path

OUT = Path(__file__).resolve().parents[2] / "data" / "people" / "volunteers.yaml"

# Skills the triage can ask for (seiibot/src/ai.ts SKILLS): keep the two lists the same.
SKILLS = ["first-aid", "electrical", "sound", "driving", "forklift", "crowd-control", "kids", "sign-language",
          "translation", "social-media", "cash", "cleaning", "carpentry"]  # fmt: skip
ZONES = ["zone:main-stage", "zone:arena", "zone:essence-stage", "zone:hype-stage", "zone:beach-stage",
         "zone:food-court-1", "zone:food-court-2", "zone:food-court-3", "zone:bar-main", "zone:fun-park",
         "zone:plaza-central", "zone:gate-north", "zone:gate-beach", "zone:gate-camping", "zone:camping",
         "zone:parking", "zone:beach", "zone:backstage-main", "zone:medical-1", "zone:path-central"]  # fmt: skip

# The six test profiles: one strong logistics hand, one light polyglot, a first-aider, a technician, a crowd
# marshal, a kids/accessibility volunteer, in six different places.
TEST = [
    ("Bogdan Stoica", 40, ["driving", "forklift", "carpentry"], ["ro", "en"], [], "zone:backstage-main",
     "Logistică: cară baxuri, mută garduri, are permis B și de stivuitor."),
    ("Ioana Rusu", 8, ["translation", "social-media"], ["ro", "en", "fr", "de"], ["no-heavy"], "zone:gate-north",
     "Info și traduceri; ~50 kg, nu ridică greutăți."),
    ("Radu Enache", 25, ["first-aid", "crowd-control"], ["ro", "en"], [], "zone:main-stage",
     "Curs de prim ajutor (Crucea Roșie), poate interveni până vin medicii."),
    ("Elena Matei", 15, ["electrical", "sound"], ["ro", "en"], ["no-heights"], "zone:arena",
     "Electrician autorizat ANRE gr. II, ajută și la sunet; nu urcă pe schele."),
    ("Mihai Dobre", 35, ["crowd-control", "cleaning"], ["ro", "en", "hu"], ["no-night"], "zone:food-court-1",
     "Steward la porți și food court, doar ture de zi."),
    ("Ana-Maria Lazăr", 10, ["kids", "sign-language", "first-aid"], ["ro", "en", "es"], [], "zone:beach",
     "Copii pierduți și accesibilitate (limbaj mimico-gestual)."),
]
FIRST = ["Andrei", "Maria", "Cristian", "Elena", "Vlad", "Ioana", "Alexandru", "Diana", "Ștefan", "Raluca", "Tudor",
         "Bianca", "Matei", "Larisa", "Paul", "Irina", "Sorin", "Oana", "Cosmin", "Teodora", "Darius", "Alina"]  # fmt: skip
LAST = ["Popa", "Ionescu", "Stan", "Dumitru", "Gheorghe", "Florea", "Toma", "Neagu", "Barbu", "Moldovan", "Ilie",
        "Cozma", "Sava", "Vasile", "Munteanu", "Nistor", "Pavel", "Costache"]  # fmt: skip
EXTRA_LANG = ["en", "en", "en", "fr", "de", "it", "es", "hu"]


def slug(name: str) -> str:
    # as app.octa.slug / app.db.unique_staff_id, so `staff:<id>` matches the tickets app
    ascii_ = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode()
    return "-".join(ascii_.lower().replace("-", " ").split())


def volunteer(name, carry, skills, langs, limits, zone, note):
    return {"id": f"staff:{slug(name)}", "name": name, "profile": {"max_carry_kg": carry, "skills": skills,
            "languages": langs, "limits": limits, "home_zone": zone, "note": note}}  # fmt: skip


def main(n: int = 30) -> None:
    rng = random.Random(2027)
    people = [volunteer(*t) for t in TEST]
    names = {p["name"] for p in people}
    while len(people) < n:
        name = f"{rng.choice(FIRST)} {rng.choice(LAST)}"
        if name in names:
            continue
        names.add(name)
        carry = rng.choice([5, 8, 10, 12, 15, 20, 25, 30, 35, 40])
        skills = sorted(rng.sample(SKILLS, rng.choice([0, 1, 1, 2, 2, 3])))
        langs = ["ro", *sorted(set(rng.sample(EXTRA_LANG, rng.choice([0, 1, 1, 2]))))]
        limits = [x for x, p in (("no-heavy", carry <= 10), ("no-night", rng.random() < 0.15),
                                 ("no-heights", rng.random() < 0.2)) if p]  # fmt: skip
        people.append(volunteer(name, carry, skills, langs, limits, ZONES[len(people) % len(ZONES)], ""))
    assert len({p["id"] for p in people}) == n and all(set(p["profile"]["skills"]) <= set(SKILLS) for p in people)
    lines = ",\n".join(json.dumps(p, ensure_ascii=False) for p in people)
    OUT.write_text('{"volunteers": [\n' + lines + "\n]}\n", encoding="utf-8")
    print(f"{OUT}: {n} volunteers in {len({p['profile']['home_zone'] for p in people})} zones")


if __name__ == "__main__":
    main()
