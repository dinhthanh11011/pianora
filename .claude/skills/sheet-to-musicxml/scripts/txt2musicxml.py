#!/usr/bin/env python3
"""Convert a hand transcription (simple text format, see ../SKILL.md) into a 2-staff piano MusicXML file.

Usage: python3 -I txt2musicxml.py input.txt output.musicxml
Exits non-zero with the bar number when a bar's length does not match the time signature.
"""
import re
import sys
from xml.sax.saxutils import escape

TYPES = [("whole", 4), ("half", 2), ("quarter", 1), ("eighth", 0.5), ("16th", 0.25), ("32nd", 0.125)]
ALTER = {"#": 1, "b": -1, "##": 2, "bb": -2, "n": 0, "": 0}
KINDS = {"": "major", "m": "minor", "7": "dominant", "maj7": "major-seventh", "m7": "minor-seventh",
         "dim": "diminished", "dim7": "diminished-seventh", "aug": "augmented", "sus4": "suspended-fourth",
         "sus2": "suspended-second", "6": "major-sixth", "m6": "minor-sixth", "m7b5": "half-diminished", "add9": "major"}


class Bad(Exception):
    pass


def note_type(quarters):
    """Quarter-note length → (type, dots). Raises if it needs a tie instead."""
    for name, q in TYPES:
        for dots, mult in ((0, 1), (1, 1.5), (2, 1.75)):
            if abs(q * mult - quarters) < 1e-9:
                return name, dots
    raise Bad(f"duration of {quarters} quarters is not a single (dotted) note — split it with a tie '~'")


def pitch_xml(p):
    m = re.fullmatch(r"([A-G])(##|bb|#|b|n)?(-?\d)", p)
    if not m:
        raise Bad(f"bad pitch '{p}' (use e.g. C4, F#3, Bb5)")
    step, acc, octave = m.group(1), m.group(2) or "", m.group(3)
    alter = f"<alter>{ALTER[acc]}</alter>" if ALTER[acc] else ""
    return f"<pitch><step>{step}</step>{alter}<octave>{octave}</octave></pitch>"


def harmony_xml(sym, offset_divs):
    m = re.fullmatch(r"([A-G])([#b]?)([^/]*)(?:/([A-G])([#b]?))?", sym)
    if not m or m.group(3) not in KINDS:
        raise Bad(f"bad chord symbol '{sym}'")
    root, racc, kind, bstep, bacc = m.groups()
    x = f"<harmony><root><root-step>{root}</root-step>"
    x += f"<root-alter>{ALTER[racc]}</root-alter>" if racc else ""
    x += f"</root><kind text=\"{escape(kind)}\">{KINDS[kind]}</kind>"
    if bstep:
        x += f"<bass><bass-step>{bstep}</bass-step>" + (f"<bass-alter>{ALTER[bacc]}</bass-alter>" if bacc else "") + "</bass>"
    if offset_divs:
        x += f"<offset>{offset_divs}</offset>"
    return x + "</harmony>"


def voice_xml(tokens, staff, voice, unit, divs_per_unit):
    out, total = [], 0
    for tok in tokens.split():
        m = re.fullmatch(r"([^:]+):(\d+(?:\.\d+)?)(~?)", tok)
        if not m:
            raise Bad(f"bad token '{tok}' (use PITCH:LEN, r:LEN, A3+C4:LEN, add ~ to tie)")
        what, length, tie = m.group(1), float(m.group(2)), bool(m.group(3))
        total += length
        dur = round(length * divs_per_unit)
        typ, dots = note_type(length * 4 / unit)
        tail = f"<voice>{voice}</voice><type>{typ}</type>" + "<dot/>" * dots + f"<staff>{staff}</staff>"
        if what == "r":
            out.append(f"<note><rest/><duration>{dur}</duration>{tail}</note>")
            continue
        for i, p in enumerate(what.split("+")):
            # Tie stop is written by the following note's start; the importer only needs matching start/stop.
            tie_el = '<tie type="start"/>' if tie else ""
            notations = '<notations><tied type="start"/></notations>' if tie else ""
            out.append(f"<note>{'<chord/>' if i else ''}{pitch_xml(p)}<duration>{dur}</duration>{tie_el}{tail}{notations}</note>")
    return out, total


def add_tie_stops(notes_xml):
    """Mark the next same-pitch note after a tie start as its tie stop (per staff stream)."""
    pending = set()
    result = []
    for n in notes_xml:
        m = re.search(r"<pitch>.*?</pitch>", n)
        key = m.group(0) if m else None
        if key and key in pending:
            n = re.sub(r"(</duration>)", r'\1<tie type="stop"/>', n, count=1)
            if "<notations>" in n:
                n = n.replace("<notations>", '<notations><tied type="stop"/>', 1)
            else:
                n = n.replace("</note>", '<notations><tied type="stop"/></notations></note>')
            pending.discard(key)
        if key and '<tie type="start"/>' in n:
            pending.add(key)
        result.append(n)
    return result


def convert(text):
    meta, bars = {}, []
    for ln, raw in enumerate(text.splitlines(), 1):
        # Comments: a line starting with '#', or ' # ' with spaces (so F#4 and D/F# stay intact).
        line = "" if raw.lstrip().startswith("#") else re.sub(r"\s#\s.*$", "", raw).strip()
        if not line:
            continue
        if re.match(r"^\d+\s*\|", line):
            parts = [p.strip() for p in line.split("|")]
            if len(parts) < 3:
                raise Bad(f"line {ln}: bar needs 'N | RH | LH [| chords]'")
            bars.append((int(parts[0]), parts[1], parts[2], parts[3] if len(parts) > 3 else "", ln))
        elif ":" in line:
            k, v = line.split(":", 1)
            meta[k.strip().lower()] = v.strip()
        else:
            raise Bad(f"line {ln}: cannot parse '{raw}'")
    if not bars:
        raise Bad("no bars found")
    beats, beat_type = (int(x) for x in meta.get("time", "4/4").split("/"))
    unit = int(meta.get("unit", "8"))  # 8 = lengths counted in eighths, 16 = sixteenths, 4 = quarters
    bar_units = beats * unit / beat_type
    pickup = float(meta["pickup"]) if meta.get("pickup") else None
    divs_per_unit = 4 if unit <= 8 else 2  # keep durations integral (allows 32nds when unit=8)
    divisions = int(divs_per_unit * unit / 4)
    tempo = meta.get("tempo")  # quarter notes per minute

    measures = []
    for idx, (num, rh, lh, chords, ln) in enumerate(bars):
        want = pickup if (idx == 0 and pickup) else bar_units
        try:
            rh_x, rh_len = voice_xml(rh, 1, 1, unit, divs_per_unit)
            lh_x, lh_len = voice_xml(lh, 2, 5, unit, divs_per_unit)
        except Bad as e:
            raise Bad(f"bar {num} (line {ln}): {e}")
        for hand, got in (("RH", rh_len), ("LH", lh_len)):
            if abs(got - want) > 1e-9:
                raise Bad(f"bar {num} (line {ln}): {hand} lasts {got:g} units, expected {want:g}")
        harm = ""
        for c in chords.split():
            sym, _, off = c.partition("@")
            harm += harmony_xml(sym, round(float(off or 0) * divs_per_unit))
        measures.append([num, idx == 0 and bool(pickup), harm, rh_x, lh_x, round(want * divs_per_unit)])

    # Tie stops (ties may cross bar lines): process each staff as one stream.
    for s in (3, 4):
        flat = [n for m in measures for n in m[s]]
        fixed = iter(add_tie_stops(flat))
        for m in measures:
            m[s] = [next(fixed) for _ in m[s]]

    body = []
    for i, (num, implicit, harm, rh_x, lh_x, length) in enumerate(measures):
        attrs = ""
        if i == 0:
            attrs = (f"<attributes><divisions>{divisions}</divisions><key><fifths>{int(meta.get('fifths', 0))}</fifths></key>"
                     f"<time><beats>{beats}</beats><beat-type>{beat_type}</beat-type></time><staves>2</staves>"
                     '<clef number="1"><sign>G</sign><line>2</line></clef><clef number="2"><sign>F</sign><line>4</line></clef></attributes>')
            if tempo:
                attrs += (f'<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit>'
                          f"<per-minute>{tempo}</per-minute></metronome></direction-type><staff>1</staff>"
                          f'<sound tempo="{tempo}"/></direction>')
        last = i == len(measures) - 1
        bar = '<barline location="right"><bar-style>light-heavy</bar-style></barline>' if last else ""
        imp = ' implicit="yes"' if implicit else ""
        body.append(f'<measure number="{num}"{imp}>{attrs}{harm}{"".join(rh_x)}'
                    f'<backup><duration>{length}</duration></backup>{"".join(lh_x)}{bar}</measure>')

    ident = ""
    for role in ("composer", "arranger", "lyricist"):
        if meta.get(role):
            ident += f'<creator type="{role}">{escape(meta[role])}</creator>'
    return ('<?xml version="1.0" encoding="UTF-8"?>\n'
            '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">\n'
            f'<score-partwise version="4.0"><work><work-title>{escape(meta.get("title", "Untitled"))}</work-title></work>'
            f"<identification>{ident}</identification>"
            '<part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>'
            f'<part id="P1">{"".join(body)}</part></score-partwise>\n')


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    try:
        xml = convert(open(sys.argv[1], encoding="utf-8").read())
    except Bad as e:
        sys.exit(f"error: {e}")
    with open(sys.argv[2], "w", encoding="utf-8") as f:
        f.write(xml)
    print(f"wrote {sys.argv[2]} ({xml.count('<measure ')} bars)")
