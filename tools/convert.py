"""Перетворює CSV-експорт аркуша «Wörter» на data/words.json.

Використання:
    python tools/convert.py words.csv data/words.json

CSV можна отримати так (таблиця має бути доступна за посиланням):
    https://docs.google.com/spreadsheets/d/<ID>/gviz/tq?tqx=out:csv&sheet=Wörter
"""
import csv
import json
import sys

# Колонка таблиці -> коротке поле в JSON
COLUMNS = [
    ("Nr.", "n"), ("Wort", "w"), ("Artikel", "a"), ("Plural", "p"),
    ("Wortart", "t"), ("Niveau", "l"), ("Häufigkeit (1–5)", "h"),
    ("Übersetzung (UK)", "uk"), ("Übersetzung (EN)", "en"), ("Aussprache", "ipa"),
    ("Präteritum", "prt"), ("Perfekt", "prf"), ("Steigerung", "stg"),
    ("Rektion", "rek"), ("Beispiel (DE)", "bde"), ("Beispiel (UK)", "buk"),
    ("Thema", "th"), ("Notiz", "no"),
]


def main(src, dst):
    with open(src, encoding="utf-8") as f:
        rows = list(csv.reader(f))
    head = rows[0]
    idx = [head.index(col) for col, _ in COLUMNS]
    out = []
    for r in rows[1:]:
        if not r or not r[0].strip():
            continue
        vals = [r[i].strip() if i < len(r) else "" for i in idx]
        vals[0] = int(vals[0])
        vals[6] = int(vals[6]) if vals[6].isdigit() else 0
        out.append(vals)
    data = {"fields": [k for _, k in COLUMNS], "rows": out}
    with open(dst, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    print(f"{len(out)} слів -> {dst}")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
