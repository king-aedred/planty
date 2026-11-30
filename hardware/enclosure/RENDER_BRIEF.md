# Render-Briefing: Callgreen Produktvideo

Briefing für eine Claude-Sitzung mit Blender-Zugriff (MCP for Blender). Ziel: ein ca. 20 s langes Produktvideo
im Stil eines Premium-Werbespots: dunkle Bühne, Kantenlicht, langsame Kamerafahrten, Makro-Details.
**Nur Produkt**, keine Pflanze, kein Handy. Gerendert wird lokal (RTX 3060 Ti).

## Produkt
Callgreen ist ein Bodensensor für Zimmerpflanzen: runde Kapsel Ø 28 mm × 191 mm, unten ragt eine schwarze
Sensorplatte (23 mm breit) 63 mm heraus. Oben eine flache Kuppel. Zweiteilig (Rohr unten, Kopf oben),
verbunden per Bajonett (Achteldrehung). Am Kopf: USB-C-Buchse, kleines Lichtfenster, Lüftungsschlitze.
Details zur Konstruktion: `README.md` in diesem Ordner.

## Dateien (Ordner `hardware/enclosure/`)
| Datei | Inhalt |
|---|---|
| `callgreen.glb` | Zusammengebaut, Teile einzeln benannt (Rohr, Kopf, Fenster, Platine, Zelle_18650, Sonde, Stecker). Maßstab Meter, Z oben. Nicht im Git, liegt auf dem Server bzw. per `export_glb.py` erzeugbar |
| `callgreen_exploded.glb` | Explosionsansicht |
| `callgreen_assembly.glb` | Zusammenbau-Animation (Keyframes) |
| `case.step` | CAD-Daten (Rohr, Kopf, Fenster) |

Hinweis: Die GLBs sind aus CAD tesselliert, Außenkanten noch scharf. Eine Render-Fassung mit gerundeten Kanten und
eingeprägtem Schriftzug „Callgreen“ (Futura Condensed Medium) folgt. Bis dahin: in Blender „Shade Auto Smooth“
und ggf. Bevel-Modifier (0,3–0,5 mm, 3 Segmente) auf Rohr und Kopf.

## Look
- Schwarzer Hintergrund, Welt fast dunkel. Licht über große, schmale Area-Lights als **Kantenlicht** von hinten/seitlich.
- Farbe: kühles Weiß mit **grün-türkisem** Akzent (Marke Callgreen). Kein Blau wie bei Oral-B.
- Material Gehäuse: mattes Soft-Touch-Kunststoff (Roughness ca. 0,45, leicht Clearcoat), Farbe dunkles Anthrazit
  oder Weiß (beide Varianten testen). Sensorplatte: schwarz glänzend (Lötstopplack). Fenster: milchig, optional
  leichtes grünes Leuchten (Emission) als Akzent.
- Boden fürs Finale: schwarz, spiegelnd mit Rauheit (Reflexion verschwimmt nach unten).
- Leichter Nebel/Volumen nur, wenn er den Lichtkegel schöner macht. Schärfentiefe bei Makros.
- Farbmanagement AgX, Kontrast hoch. 1920×1080, 24 fps.
- Keine fremden Marken, Logos oder Schriftzüge (der Spot von Oral-B ist nur Stilreferenz).

## Shotliste (ca. 20 s)
| Zeit | Einstellung |
|---|---|
| 0–3 s | Schwarz. Kantenlicht wandert langsam über die Kuppel, Kapsel taucht als Silhouette auf |
| 3–6 s | Makro, langsame Fahrt am Kopf entlang (später über den Schriftzug) |
| 6–9 s | Niedrige Kamera, halbe Umrundung des Kopfs; Lichtfenster fängt Licht, USB-C und Lüftung als Details |
| 9–12 s | Bajonett-Nahaufnahme: Kopf dreht sich 45° ein und setzt auf |
| 12–15 s | Explosionsansicht: Teile gleiten langsam auseinander und drehen leicht (Platine, Zelle, Sonde sichtbar) |
| 15–18 s | Dynamische Schrägansicht: Kapsel 30° gekippt, Kamera gleitet an ihr entlang |
| 18–21 s | Hero-Shot: Kapsel steht auf spiegelndem Boden, langsame Umrundung, Lichtstreifen fährt über die Kuppel. Platz für Endtitel |

Kamerafahrten langsam und weich (Bezier, Ease in/out). Schnitte zwischen den Einstellungen, keine Überblendungen.

## Arbeitsweise mit Blender
- Erst Szene aufbauen (Import, Materialien, Licht), dann je Einstellung eine eigene Kamera mit Markern in der Timeline.
- Nach jedem größeren Schritt Viewport-Screenshot prüfen und Datei speichern.
- Vorschau mit Eevee; Endrender mit Cycles (OptiX, Denoise) oder Eevee, je nach Ergebnis.
