"""Deterministic generator for data/people/staff.yaml (~4,500 people, seed 2027).

Run from repo root: python twin/tools/gen_staff.py
Zone ids are the fixed v2 ids from docs/twin-venue-spec.md. Key people (hand-written table) come first.
"""

import json
import random
import unicodedata
from datetime import datetime, timedelta
from pathlib import Path

OUT = Path(__file__).resolve().parents[2] / "data" / "people" / "staff.yaml"
DAYS = ["2027-07-07", "2027-07-08", "2027-07-09", "2027-07-10", "2027-07-11"]
BLOCKS = {"early": (9, 9), "day": (11, 9), "eve": (13, 9), "late": (17, 8.5), "night": (20, 9)}
ALL = ["medical", "security", "crowd", "fire", "technical", "lost-person", "info", "other"]
AUTH = {
    "coordonator": ALL,
    "medic": ["medical"],
    "paramedic": ["medical"],
    "asistent-medical": ["medical"],
    "paza": ["security", "crowd", "fire", "lost-person"],
    "logistica": ["technical", "fire", "other"],
    "tehnic": ["technical", "fire"],
    "productie": ["technical", "other"],
    "curatenie": ["other"],
    "vanzari": [],
    "voluntar-info": ["info", "lost-person", "crowd"],
    "artist-relations": ["other"],
    "parcare": ["crowd", "info", "other"],
    "transport": ["crowd", "other"],
}
SKILLS = {
    "medic": ["first-aid", "acls"],
    "paramedic": ["first-aid", "trauma"],
    "asistent-medical": ["first-aid"],
    "paza": ["crowd-control", "first-aid-basic"],
    "tehnic": ["electrical", "sound"],
    "logistica": ["forklift", "radio"],
    "coordonator": ["radio", "incident-command"],
}
DEPT = {
    "coordonator": "d-ops", "logistica": "d-ops", "parcare": "d-ops", "transport": "d-ops",
    "medic": "d-med", "paramedic": "d-med", "asistent-medical": "d-med",
    "paza": "d-sec", "tehnic": "d-tech", "productie": "d-prod", "vanzari": "d-fnb",
    "curatenie": "d-fac", "voluntar-info": "d-vol", "artist-relations": "d-art",
}  # fmt: skip
CHANNEL = {"d-ops": "ch-ops", "d-med": "ch-med", "d-sec": "ch-sec", "d-tech": "ch-tech", "d-prod": "ch-prod",
           "d-fnb": "ch-fnb", "d-fac": "ch-fac", "d-vol": "ch-vol", "d-art": "ch-art"}  # fmt: skip

# role -> (count total incl. key people, {zone: weight}, {block: weight}, p(day worked))
STAGES = {"zone:main-stage": 12, "zone:golden-circle": 6, "zone:arena": 6, "zone:essence-stage": 4,
          "zone:hype-stage": 4, "zone:beach-stage": 4}  # fmt: skip
PATHS = {"zone:path-west": 3, "zone:path-central": 3, "zone:path-beach": 3}
SEC = {**STAGES, **PATHS, "zone:gate-north": 14, "zone:gate-beach": 8, "zone:gate-camping": 6, "zone:camping": 8,
       "zone:parking": 3, "zone:bar-main": 3, "zone:food-court-1": 2, "zone:food-court-2": 2,
       "zone:backstage-main": 3, "zone:backstage-south": 2, "zone:fun-park": 2, "zone:beach": 3,
       "zone:plaza-central": 2, "zone:vip-main": 2}  # fmt: skip
SEC_B = {"early": 1, "day": 3, "eve": 4, "late": 4, "night": 3}
MED = {"zone:medical-1": 25, "zone:medical-2": 15, "zone:main-stage": 15, "zone:golden-circle": 12,
       "zone:arena": 6, "zone:essence-stage": 4, "zone:hype-stage": 4, "zone:beach-stage": 4,
       "zone:camping": 5, "zone:beach": 4, "zone:gate-north": 3, "zone:gate-beach": 2}  # fmt: skip
MED_B = {"day": 3, "eve": 5, "late": 3, "night": 2}
FNB = {"zone:food-court-1": 35, "zone:food-court-2": 20, "zone:food-court-3": 12, "zone:bar-main": 12,
       "zone:arena": 4, "zone:beach-stage": 4, "zone:hype-stage": 4, "zone:essence-stage": 3,
       "zone:fun-park": 3, "zone:beach": 3, "zone:camping": 3, "zone:vip-main": 2}  # fmt: skip
VOL = {"zone:gate-north": 14, "zone:gate-beach": 10, "zone:gate-camping": 8, "zone:camping": 14,
       "zone:plaza-central": 6, "zone:fun-park": 5, "zone:parking": 4, "zone:bus-terminal": 4,
       "zone:medical-1": 2, **{z: 3 for z in [*STAGES, *PATHS, "zone:food-court-1", "zone:food-court-2"]}}  # fmt: skip
EVERY = {z: 1 for z in [*SEC, "zone:food-court-3", "zone:bus-terminal", "zone:sports-court"]}
STG = {z: 3 for z in [*STAGES, "zone:backstage-main", "zone:backstage-south"]}
SPEC = {  # role: (count, zones, blocks, p_day)
    "medic": (50, MED, MED_B, 0.85), "paramedic": (40, MED, MED_B, 0.85), "asistent-medical": (60, MED, MED_B, 0.85),
    "paza": (800, SEC, SEC_B, 0.85), "vanzari": (1600, FNB, {"early": 1, "day": 3, "eve": 5, "late": 3, "night": 1}, 0.8),
    "curatenie": (150, EVERY, {"early": 2, "day": 3, "eve": 3, "late": 3, "night": 4}, 0.85),
    "voluntar-info": (1500, VOL, {"early": 2, "day": 4, "eve": 4, "late": 3, "night": 1}, 0.75),
    "coordonator": (16, SEC, {"day": 1, "eve": 1, "late": 1}, 0.9),
    "logistica": (120, EVERY, {"early": 2, "day": 3, "eve": 3, "late": 3, "night": 1}, 0.85),
    "tehnic": (80, STG, {"early": 3, "day": 3, "eve": 3, "late": 3, "night": 1}, 0.85),
    "productie": (70, STG, {"early": 3, "day": 3, "eve": 3, "late": 3, "night": 1}, 0.85),
    "artist-relations": (25, {"zone:backstage-main": 3, "zone:backstage-south": 2, "zone:vip-main": 1},
                         {"day": 1, "eve": 2, "late": 2}, 0.9),
    "parcare": (30, {"zone:parking": 7, "zone:bus-terminal": 3}, {"early": 1, "day": 2, "eve": 2, "late": 2, "night": 2}, 0.85),
    "transport": (15, {"zone:bus-terminal": 6, "zone:parking": 2, "zone:gate-north": 1}, {"day": 2, "eve": 2, "late": 2}, 0.85),
}  # fmt: skip

# Key people (v1 ids kept; zones re-homed onto v2). (id, name, role, zone, block)
K = [
    ("selly", "Selly Marinescu", "coordonator", "main-stage", "day"),
    ("catalin-ardeleanu", "Cătălin Ardeleanu", "coordonator", "path-central", "eve"),
    ("ruxandra-vlad", "Ruxandra Vlad", "coordonator", "backstage-main", "late"),
    ("horia-pascu", "Horia Pascu", "coordonator", "gate-north", "day"),
    ("ana-pop", "Ana Pop", "medic", "medical-1", "eve"),
    ("andrei-preda", "Andrei Preda", "medic", "medical-1", "eve"),
    ("maria-diaconu", "Maria Diaconu", "medic", "medical-1", "eve"),
    ("ioana-ciobanu", "Ioana Ciobanu", "medic", "main-stage", "eve"),
    ("mihai-paun", "Mihai Păun", "medic", "medical-2", "late"),
    ("elena-stan", "Elena Stan", "medic", "medical-2", "day"),
    ("vlad-gheorghe", "Vlad Gheorghe", "medic", "camping", "eve"),
    ("cristina-voicu", "Cristina Voicu", "medic", "gate-north", "late"),
    ("radu-matei", "Radu Matei", "medic", "food-court-1", "day"),
    ("daria-moldovan", "Daria Moldovan", "medic", "golden-circle", "eve"),
    ("stefan-albu", "Stefan Albu", "paza", "main-stage", "late"),
    ("alina-stan", "Alina Stan", "paza", "main-stage", "day"),
    ("bogdan-anghel", "Bogdan Anghel", "paza", "gate-north", "eve"),
    ("teodora-dobre", "Teodora Dobre", "paza", "gate-north", "late"),
    ("razvan-dumitru", "Razvan Dumitru", "paza", "gate-camping", "day"),
    ("stefania-radu", "Ștefania Radu", "paza", "gate-beach", "eve"),
    ("claudiu-nistor", "Claudiu Nistor", "paza", "camping", "late"),
    ("oana-zamfir", "Oana Zamfir", "paza", "camping", "day"),
    ("dragos-gheorghe", "Dragoș Gheorghe", "paza", "essence-stage", "eve"),
    ("larisa-tudor", "Larisa Tudor", "paza", "hype-stage", "late"),
    ("sorin-radu", "Sorin Radu", "paza", "path-central", "day"),
    ("georgiana-coman", "Georgiana Coman", "paza", "path-beach", "eve"),
    ("lucian-nistor", "Lucian Nistor", "paza", "bar-main", "late"),
    ("adela-stan", "Adela Stan", "paza", "food-court-1", "day"),
    ("marius-iancu", "Marius Iancu", "logistica", "backstage-main", "eve"),
    ("bianca-constantin", "Bianca Constantin", "logistica", "main-stage", "late"),
    ("paul-barbu", "Paul Barbu", "logistica", "food-court-1", "day"),
    ("raluca-tanase", "Raluca Tănase", "logistica", "food-court-2", "eve"),
    ("cosmin-tanase", "Cosmin Tănase", "logistica", "essence-stage", "late"),
    ("denisa-albu", "Denisa Albu", "logistica", "camping", "day"),
    ("tudor-stan", "Tudor Stan", "logistica", "path-central", "eve"),
    ("irina-iancu", "Irina Iancu", "logistica", "gate-camping", "late"),
    ("nicu-albu", "Nicu Albu", "logistica", "bar-main", "day"),
    ("sinziana-ciobanu", "Sînziana Ciobanu", "artist-relations", "backstage-main", "eve"),
    ("alex-stan", "Alex Stan", "artist-relations", "backstage-main", "late"),
    ("carmen-barbu", "Carmen Barbu", "artist-relations", "essence-stage", "day"),
    ("ovidiu-dumitru", "Ovidiu Dumitru", "artist-relations", "hype-stage", "eve"),
    ("diana-coman", "Diana Coman", "voluntar-info", "gate-north", "late"),
    ("sebastian-marin", "Sebastian Marin", "voluntar-info", "gate-camping", "day"),
    ("monica-cristea", "Monica Cristea", "voluntar-info", "gate-beach", "eve"),
    ("costin-zamfir", "Costin Zamfir", "voluntar-info", "camping", "late"),
    ("vasile-diaconu", "Vasile Diaconu", "voluntar-info", "food-court-1", "day"),
    ("roxana-voicu", "Roxana Voicu", "voluntar-info", "food-court-2", "eve"),
    ("gabriel-constantin", "Gabriel Constantin", "voluntar-info", "path-central", "late"),
    ("anca-iancu", "Anca Iancu", "voluntar-info", "path-beach", "day"),
    ("emil-lungu", "Emil Lungu", "voluntar-info", "medical-1", "eve"),
]  # fmt: skip

FIRST = """Andrei Ioan Mihai Alexandru Ștefan Vlad Radu Bogdan Cristian Marius Florin Adrian Gabriel Daniel Paul
Răzvan Sorin Tudor Cosmin Dragoș Lucian Ionuț Claudiu Sebastian Octavian Vasile Emil Teodor Matei Darius Rareș
Maria Elena Ioana Ana Andreea Cristina Alina Diana Ștefania Raluca Bianca Daria Larisa Teodora Monica Roxana
Oana Georgiana Adela Irina Denisa Carmen Alexandra Mădălina Simona Laura Gabriela Nicoleta Carina Paula
Anca Sînziana Ruxandra Iulia Miruna Antonia Patricia Camelia Flavia Lavinia Dumitru Nicolae Costin Horia""".split()
LAST = """Popescu Ionescu Popa Radu Dumitru Stan Gheorghe Constantin Marin Tudor Dobre Barbu Nistor Florea Mocanu
Diaconu Cristea Stoica Ciobanu Iancu Preda Munteanu Moldovan Lungu Matei Albu Zamfir Voicu Coman Păun Tănase
Ardeleanu Vlad Pascu Anghel Dragomir Ene Serban Rusu Oprea Neagu Toma Bălan Pavel Ilie Lazăr Avram Manole
Sandu Ungureanu Roman Filip Enache Costache Dinu Nedelcu Mareș Vasilescu Georgescu Stănescu Niculescu""".split()
LANG = [(["ro"], 6), (["ro", "en"], 6), (["ro", "en", "de"], 1), (["ro", "fr"], 1), (["ro", "hu"], 1)]


def slug(s: str) -> str:
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode().lower()
    return s.replace(" ", "-")


def shifts(rng, blocks, p_day, force_days=()):
    b = rng.choices(list(blocks), list(blocks.values()))[0]
    h, ln = BLOCKS[b]
    days = [d for d in DAYS if rng.random() < (p_day * (0.6 if d == DAYS[0] else 1))]
    days = sorted({*days, *force_days})
    while len(days) < 3:
        days = sorted({*days, rng.choice(DAYS[1:])})
    out = []
    for d in days:
        s = datetime.fromisoformat(d) + timedelta(hours=h)
        out.append(
            {
                "start": s.strftime("%Y-%m-%dT%H:%M:%SZ"),
                "end": (s + timedelta(hours=ln)).strftime("%Y-%m-%dT%H:%M:%SZ"),
            }
        )
    return out


def person(pid, name, role, zone, sh, rng):
    d = DEPT[role]
    return {
        "id": pid, "name": name, "role": role, "department": d,
        "team": f"{d[2:]}-{zone.split(':')[1]}", "authority": AUTH[role], "skills": SKILLS.get(role, []),
        "languages": rng.choices([l for l, _ in LANG], [w for _, w in LANG])[0],
        "shift": sh, "home_zone": zone, "radio_channel": CHANNEL[d],
        "whatsapp": role != "vanzari" or rng.random() < 0.3,
    }  # fmt: skip


def emit(p) -> str:
    j = json.dumps
    return "\n".join([
        f"  - id: {p['id']}", f"    name: {j(p['name'], ensure_ascii=False)}", f"    role: {p['role']}",
        f"    department: {p['department']}", f"    team: {p['team']}", f"    authority: {j(p['authority'])}",
        f"    skills: {j(p['skills'])}", f"    languages: {j(p['languages'])}", f"    home_zone: {p['home_zone']}",
        f"    radio_channel: {p['radio_channel']}", f"    contact: {{whatsapp: {j(p['whatsapp'])}}}",
        f"    shift: [{', '.join(f'{{start: {j(s['start'])}, end: {j(s['end'])}}}' for s in p['shift'])}]",
    ])  # fmt: skip


def main():
    rng = random.Random(2027)
    people, used = [], {f"staff:{k[0]}" for k in K}
    for i, (slg, name, role, z, b) in enumerate(K):
        p = person(f"staff:{slg}", name, role, f"zone:{z}", shifts(rng, {b: 1}, 1.0, DAYS[1:]), rng)
        people.append(p)
    have = {r: sum(k[2] == r for k in K) for r in SPEC}
    demo = ["zone:main-stage", "zone:golden-circle", "zone:medical-1"]
    n_demo = 0
    for role, (n, zones, blocks, pd) in SPEC.items():
        for _ in range(n - have[role]):
            while True:
                name = f"{rng.choice(FIRST)} {rng.choice(LAST)}"
                base = f"staff:{slug(name)}"
                pid, k = base, 1
                while pid in used:
                    k += 1
                    pid = f"{base}-{k}"
                break
            used.add(pid)
            if role == "medic" and n_demo < 14:  # guarantee demo medics on Saturday evening
                z, sh = demo[n_demo % 3], shifts(rng, {"eve": 1}, 0.8, ["2027-07-10"])
                n_demo += 1
            else:
                z = rng.choices(list(zones), list(zones.values()))[0]
                sh = shifts(rng, blocks, pd)
            people.append(person(pid, name, role, z, sh, rng))
    head = "# Angajați și voluntari Beach, Please! 2027 (UTC; România = UTC+3). Generat de twin/tools/gen_staff.py, nu edita de mână.\n# Primii ~50 sunt echipa-cheie (v1, re-ancorați pe zonele v2).\nstaff:\n"
    OUT.write_text(head + "\n".join(emit(p) for p in people) + "\n")
    print(len(people), "people ->", OUT)


if __name__ == "__main__":
    main()
