---
name: sheet-to-musicxml
description: Convert a piano sheet-music PDF or image (scan, phone photo, exported score) into a MusicXML file that Pianora's score import accepts. Use when the user gives a sheet PDF/PNG/JPG and asks to turn it into MusicXML/.mxl/.mid, or to "import this sheet into the app".
---

# Sheet PDF/image → MusicXML for Pianora

No OMR tool (Audiveris, oemer, MuseScore) is installed and there is no PIL/ImageMagick. The route that works:
render the pages → read the notes yourself from zoomed crops → write them in a small text format →
`scripts/txt2musicxml.py` makes the MusicXML → `scripts/verify.sh` parses it with the app's own importer.

Work in the scratchpad. Save the final `.musicxml` next to the source file (same base name) unless the user says otherwise.
Do not put copyrighted transcriptions in the repo.

## 1. Render and look

```bash
pdfinfo "$PDF" | grep -E "Pages|Producer"          # 'Quartz PDFContext' from iOS = photo/scan, no vector notes
pdftoppm -r 110 -png "$PDF" $SP/pdf/p              # overview: read the whole page first
pdftoppm -r 220 -png "$PDF" $SP/pdf/hi             # source for zoomed crops
sips -g pixelWidth -g pixelHeight $SP/pdf/hi-1.png
```

From the overview, note the title, key (count sharps/flats → `fifths`), time signature, tempo, pickup bar, and the
y-range of each system. Then crop one system at a time from the 220-dpi page (sips: `-c HEIGHT WIDTH --cropOffset Y X`,
in hi-res pixels = overview pixels × hiWidth/overviewWidth):

```bash
sips -s format png -c 760 4100 --cropOffset 820 170 $SP/pdf/hi-1.png --out $SP/pdf/s1.png
```

A full-width system crop is readable; split it in halves only if notes are dense. Always crop the bars where the octave
is unclear (ledger lines), and where a pattern changes (a repeated LH figure that alters one note, a rest, block chords).

## 2. Read the notes carefully

- Treble lines E4 G4 B4 D5 F5; bass lines G2 B2 D3 F3 A3. Middle C (C4) = one ledger line between the staves.
  A notehead *above* a short ledger line over the bass staff is D4; one *on* it is C4.
- Apply the key signature yourself: write the sounding pitch (`F#4` in G major, `Bb3` in F major), plus any
  accidentals in the bar (they last until the bar line).
- Count each bar: every hand must fill the bar exactly (the script checks this and names the failing bar).
- Chord symbols above the staff help you confirm left-hand pitches (a G bar is usually G-B-D).
- Lyrics are ignored by the importer, so leave them out.
- Ask the user only if a passage is truly unreadable; otherwise make your best reading and list doubtful bars in the reply.

## 3. Write the transcription (`$SP/song.txt`)

```text
# Ode to Joy (public domain)
title: Ode to Joy
composer: Beethoven
arranger:           # optional
fifths: 0           # key signature: +sharps / -flats
time: 4/4
unit: 8             # lengths are counted in eighths (16 = sixteenths, 4 = quarters)
tempo: 100          # QUARTER notes per minute (dotted-quarter 70 in 6/8 → 105)
pickup: 3           # optional: length of the first bar in units (anacrusis)

# bar | right hand | left hand | chord symbols (optional)
1 | E4:2 E4:2 F4:2 G4:2 | C3+E3+G3:8 | C
2 | G4:2 F4:2 E4:2 D4:2~ | G2+B2+D3:8 | G7
3 | D4:2 C4:2 C4:2 D4:2 | C3:4 r:4 | C/E Bb@4
4 | E4:3 D4:1 D4:4 | G2:8 | G
```

- Token = `PITCH:LENGTH` in units. `r:3` rest, `C3+E3+G3:8` chord, `D4:2~` tie into the next same pitch (can cross bars).
- A length must be one note value, dotted or double-dotted. Write anything else (for example 5 eighths) as two tied notes: `G4:4~ G4:1`.
- Chord symbols: `G`, `Em`, `D7`, `Cmaj7`, `Am7`, `Bdim`, `Dsus4`, `D/F#`; add `@N` to start N units into the bar.
- Comments: a line starting with `#`, or ` # ` with spaces around it (so `F#4` is safe).
- Two voices on one staff: merge them as chords where the rhythms match. Otherwise keep the melody and note what you simplified.
- Repeats/D.C. are not in this format. Write the bars out in playing order.

## 4. Generate and verify

```bash
python3 -I .claude/skills/sheet-to-musicxml/scripts/txt2musicxml.py $SP/song.txt "$OUT.musicxml"
xmllint --noout --nonet "$OUT.musicxml"
bash .claude/skills/sheet-to-musicxml/scripts/verify.sh "$OUT.musicxml"   # run from the repo root
```

`verify.sh` prints the title, bpm, time and key, the note counts per hand, the total length in quarters, and the
first and last notes. Check that the total length = pickup + (bars − 1) × bar length, that the bpm is right, and that
the first and last notes match the page.

## Reply to the user

Include the output path; what the importer parsed (notes, hands, tempo, key); which bars you were unsure of; and that it
was read by eye, not machine OMR, so they should report any wrong note by bar number. You can also offer a `.mid`: the
app imports MIDI too, but MusicXML keeps the hands and the note spelling.
