# Testprobe Platinenführung

Offenes Gestell aus dem Kopf (Innenmaß und Platinenlage wie im Gehäuse, Wand 0,8 mm = 2 Bahnen, außen Ø 25,6), 53 mm hoch, nur mit der Führung:
unten und oben ein 3-mm-Ring, dazwischen zwei Stege hinter den Führungen; vorne und hinten offene Fenster
(20 mm breit, oben spitz mit 45°, damit nichts frei überbrückt werden muss).
Drei Varianten mit unterschiedlichem Spiel, erkennbar an den Kerben am oberen Rand:

| Datei | Spiel je Seite | Kerben |
|---|---|---|
| `rail_test_c020.stl` | 0,2 mm | 1 |
| `rail_test_c030.stl` | 0,3 mm | 2 |
| `rail_test_c040.stl` | 0,4 mm | 3 |

**Mechanik:** Nuten an beiden Längskanten (je eine Leiste ober- und unterhalb der Platine). Wie tief eine Leiste greift,
rechnet `rail_test.py` aus dem KiCad-STEP: An jeder Stelle der Nut gleiten beim Einschieben alle Bauteile vorbei,
die in Endlage weiter oben sitzen. Daher unten flach (0,4–0,5 mm, mit 45°-Einführtrichter), oben tiefer (bis 1,5 mm),
Stufen unter 45°. Die Führung beginnt 10 mm unter der Endlage der Platine. Oben ein Anschlag, USB-Laufbahn wie im Kopf.

**Sicherung nach unten:** Schnappzunge an der Gegenkante zur USB-Seite, unter der Platine im Einstiegsbereich. Sie steht auf dem
unteren Ring, oben eine Nase mit 45°-Schräge, die 0,9 × 1,2 mm unter die Platinen-Unterkante greift. Beim Einschieben
drückt die Platine sie zur Seite (ca. 1,3 mm), oben schnappt sie zurück. Darüber 0,6 mm Luft, die Leiste setzt mit 45° ein.
Lösen: Zunge von unten mit Fingernagel oder kleinem Schraubendreher zur Seite drücken (weg von der Platine).

## Drucken
Stehend, Seite mit Trichter (ohne Kerben) aufs Bett, Brim 5 mm, kein Stützmaterial. Alle drei auf eine Platte.

## Testen
Platine von unten (Trichterseite) einschieben, Antenne voran, USB-Buchse zur Seite mit der Laufbahn (Aussparung innen).
Notieren je Variante: geht sie leicht rein, wackelt sie in Endlage, wo hakt es?

## Dateien
- `rail_test.py <platine.step>`: erzeugt die drei STLs, zeigt die berechneten Stufen
- `check_rail.py <platine.step>`: prüft Endlage und Einschiebeweg (0 Kontakt; nur die Leiterplatte streift die Nase, gewollt)
- `check_snap.py <platine.step>`: Federweg und Luft um die Schnappzunge
- `overhangs.py`: findet Flächen, die steiler als 45° nach unten zeigen (läuft in `check_rail.py` mit; Ziel: 0)
- `export_rail_glb.py <platine.step>` + `node animate_rail.mjs`: `rail_test.glb` (statisch) und `rail_test_anim.glb`
  (Einschieben, 9 s; in Blender Endframe 216 bei 24 fps). GLBs sind nicht im Git.
