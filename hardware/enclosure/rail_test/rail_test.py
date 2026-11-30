"""Testprobe Platinenführung (offenes Gestell): Ausschnitt aus dem Kopf (Wand, Innenmaß und Platinenlage wie callgreen_case.py),
nur mit der Führung. Die Platine wird von unten eingeschoben bis zum Anschlag oben.

Nuten auf beiden Längskanten, oben und unten je eine Leiste. Wie tief eine Leiste über die Platine greift,
wird aus dem KiCad-STEP berechnet: An einer Stelle der Nut gleiten beim Einschieben alle Bauteile vorbei, die in
Endlage weiter oben (Richtung Antenne) sitzen. Die Leiste darf dort nur bis knapp vor das nächste solche Bauteil
reichen. Ergebnis: unten flach (mit Einführtrichter), nach oben tiefer, Stufen mit 45°.

Aufruf: python rail_test.py pfad/zur/platine.step
-> rail_test_c020.stl, _c030.stl, _c040.stl (Spiel 0,2/0,3/0,4 mm; 1/2/3 Kerben am oberen Rand)
"""
import math
import sys
from pathlib import Path

import cadquery as cq

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import callgreen_case as C  # noqa: E402

OUT = Path(__file__).parent
CLEARANCES = (0.2, 0.3, 0.4)  # Spiel je Seite in Dickenrichtung und zur Nutgrund-Kante
EXTENSION = 10.0  # Führung reicht so weit unter die Endlage der Platine
FUNNEL = 3.0  # Einführtrichter unten
RAIL_T = 1.5  # Dicke einer Leiste
MARGIN = 0.15  # Abstand der Leiste zum nächsten Bauteil (quer)
Z_MARGIN = 0.5  # Stufe beginnt so weit über dem letzten vorbeigleitenden Bauteil
E_MIN, E_MAX = 0.3, 1.5  # Leiste weglassen, wenn weniger Eingriff möglich ist; mehr als E_MAX bringt nichts
TOP = 2.0  # Anschlag über dem Antennenende
# Schnappzunge (gegen Herausrutschen nach unten)
SNAP_TONGUE = True
TONGUE_X0, TONGUE_X1 = 7.35, 11.0  # neben C17 (Unterseite) bis kurz vor die Wand
TONGUE_X1_NOSE = 8.25  # Nase nur unter der Platine, Abstand zum Nutgrund
TONGUE_T = 1.0  # Dicke (federt in -Y)
TONGUE_GAP = 0.35  # Abstand Zunge <-> Nut
TONGUE_FLEX = 1.6  # Freiraum zum Ausweichen
NOSE_REACH = 1.2  # Nase reicht bis 1,2 mm über die Platinenunterseite (Platine ist 1,51 dick)
SNAP_GAP = 0.6  # Luft über der Zunge (3 Schichten)
OPEN_FRAME = True  # nur Ringe + Stege statt geschlossener Wand
WALL_T = 0.8  # Wand der Probe: 2 Bahnen mit 0,4-mm-Düse (Minimum); innen alles wie im Kopf
R_OUT_T = C.R_IN + WALL_T
RING_H = 3.0  # Höhe der Ringe unten und oben
SPINE_X = 10.0  # Stege: Wand bleibt bei |X| >= 10 mm (die Führungen hängen dort an der Wand)


def pcb_solids(step):
    pcb = cq.importers.importStep(step).val()
    sol = sorted(pcb.Solids(), key=lambda s: -s.Volume())
    return sol[0], sol[1:]


def clearance_profile(parts, edge_y, face):
    """Für eine Längskante (y=10 oder y=30) und Seite ('top'/'bottom'): Liste (p_max, Abstand) aller Bauteile.
    p = Lage entlang der Platine ab Steckerende (0..40), Abstand = Abstand zur Kante."""
    out = []
    for s in parts:
        b = s.BoundingBox()
        if face == "top" and b.zmax <= C.PCB_T + 0.05:
            continue
        if face == "bottom" and b.zmin >= -0.05:
            continue
        dist = (b.ymin - 10.0) if edge_y == 10 else (30.0 - b.ymax)
        if dist < E_MAX + MARGIN + 1:
            out.append((b.xmax + 40.0, dist))
    return out


def engagement(profile, z):
    """Erlaubter Eingriff an Höhe z (relativ zur Unterkante der Platine in Endlage)."""
    passing = [d for p, d in profile if p + Z_MARGIN > z]
    e = min([E_MAX] + [d - MARGIN for d in passing])
    return e if e >= E_MIN else 0.0


def steps(profile):
    """Abschnitte [z0, z1, e] von der Führungsunterkante bis zum Antennenende."""
    cuts = sorted({-EXTENSION, C.PCB_LEN} | {min(max(p + Z_MARGIN, -EXTENSION), C.PCB_LEN) for p, _ in profile})
    segs = []
    for z0, z1 in zip(cuts, cuts[1:]):
        if z1 - z0 < 1e-6:
            continue
        e = engagement(profile, (z0 + z1) / 2)
        if segs and abs(segs[-1][2] - e) < 1e-6:
            segs[-1][1] = z1
        else:
            segs.append([z0, z1, e])
    return segs


def rail(edge_x, inward, segs, y0, y1, z_off):
    """Leiste an einer Kante: Profil in X (Eingriff) über Z, Stufen und Einstieg mit 45°, in Y von y0 bis y1."""
    wall = C.R_OUT
    pts = []
    first = True
    for z0, z1, e in segs:
        x = edge_x + inward * e
        if e == 0:
            x = edge_x - inward * 0.5  # keine Leiste: nur Wandanschluss
        if first:
            pts.append((edge_x - inward * 0.5, z0 + z_off))  # Einstieg: Trichter ab Kante
            pts.append((x, z0 + z_off + abs(x - (edge_x - inward * 0.5))))
            first = False
        else:
            px = pts[-1][0]
            if inward * (x - px) > 0:  # tiefer werdend: 45°-Schräge nach oben
                pts.append((px, z0 + z_off))
                pts.append((x, z0 + z_off + abs(x - px)))
            else:
                pts.append((px, z0 + z_off))
                pts.append((x, z0 + z_off))
        pts.append((x, z1 + z_off))
    pts.append((pts[-1][0], C.PCB_LEN + TOP + z_off))
    x_w = inward * -wall * 1.2
    pts.append((x_w, C.PCB_LEN + TOP + z_off))
    x_start = edge_x - inward * 0.5
    pts.append((x_w, -EXTENSION + z_off - abs(x_w - x_start)))  # Unterseite 45° bis zur Wand
    clean = [pts[0]]
    for q in pts[1:]:
        if abs(q[0] - clean[-1][0]) > 1e-6 or abs(q[1] - clean[-1][1]) > 1e-6:
            clean.append(q)
    prof = cq.Workplane("XZ").polyline(clean).close()
    return prof.extrude(-(y1 - y0)).translate((0, y0, 0))


def snap_nose(c, z_off, y_bot):
    """Nase der Schnappzunge (für Prüfungen separat abrufbar)."""
    y_t1 = y_bot - TONGUE_GAP
    zt = z_off - 0.1
    y_n = C.PCB_Y + NOSE_REACH
    prof = [(y_t1 - 0.01, zt - 1.0 - (y_n - y_t1)), (y_n, zt - 1.0), (y_n, zt), (y_t1 - 0.01, zt)]
    return cq.Workplane("YZ").polyline(prof).close().extrude(TONGUE_X1_NOSE - TONGUE_X0).translate((TONGUE_X0, 0, 0))


def add_snap_tongue(body, cavity, c, z_off, y_bot):
    """Federnde Zunge: steht auf dem unteren Ring, oben eine Nase, die unter die Platinen-Unterkante schnappt.
    Darüber beginnt die untere Leiste mit 45°-Anlauf (Luft SNAP_GAP), damit die Zunge frei federt."""
    x_far = C.PCB_EDGE_X + C.PCB_W
    wall = C.R_IN + 0.6
    y_t1 = y_bot - TONGUE_GAP
    y_t0 = y_t1 - TONGUE_T
    zt = z_off - 0.1
    # Freiraum: untere Leiste und Wandanschluss in diesem Bereich entfernen, Oberkante 45° (Leiste setzt schräg ein)
    cutter = cq.Workplane("XZ").polyline([(TONGUE_X0 - 0.5, RING_H), (wall + 1, RING_H), (wall + 1, zt + SNAP_GAP), (TONGUE_X0 - 0.5, zt + SNAP_GAP + (wall + 1 - TONGUE_X0 + 0.5))]).close()
    cutter = cutter.extrude(-(y_bot - (y_t0 - TONGUE_FLEX))).translate((0, y_t0 - TONGUE_FLEX, 0))
    body = body.cut(cutter.intersect(cavity))
    # Zunge + Fuß (Fuß verbindet mit Ring und Wand)
    tongue = C.box(TONGUE_X0, TONGUE_X1, y_t0, y_t1, 0, zt)
    foot = C.box(TONGUE_X0, wall + 1, y_t0, y_t1, 0, RING_H).intersect(C.cylinder(C.R_IN + 0.5, RING_H, 0))
    return body.union(tongue.intersect(C.cylinder(C.R_IN, zt + 1, 0))).union(foot).union(snap_nose(c, z_off, y_bot))


def coupon(parts, c):
    z_off = EXTENSION + FUNNEL  # Probe beginnt bei z = 0
    height = z_off + C.PCB_LEN + TOP
    cavity = C.cylinder(C.R_IN, height, 0)
    ring = C.cylinder(R_OUT_T, height, 0).cut(cavity)
    x_usb = C.PCB_EDGE_X
    x_far = C.PCB_EDGE_X + C.PCB_W
    y_bot, y_top = C.PCB_Y - c, C.PCB_Y + C.PCB_T + c
    body = ring
    for edge_y, edge_x, inward in ((10, x_usb, +1), (30, x_far, -1)):
        for face, y0, y1 in (("top", y_top, y_top + RAIL_T), ("bottom", y_bot - RAIL_T, y_bot)):
            segs = steps(clearance_profile(parts, edge_y, face))
            body = body.union(rail(edge_x, inward, segs, y0, y1, z_off).intersect(cavity))
        # Nutgrund (Anschlag in Kantenrichtung) mit Spiel c, ab Einstieg mit 45° Trichter
        g = edge_x - inward * c
        x_w = -inward * C.R_OUT * 1.2
        zb = z_off - EXTENSION
        base = cq.Workplane("XZ").polyline([(g - inward * 1.0, zb), (g, zb + 1.0), (g, height), (x_w, height), (x_w, zb - abs(x_w - (g - inward * 1.0)))]).close()
        base = base.extrude(-(y_top - y_bot)).translate((0, y_bot, 0))
        base = base.intersect(cavity)
        if base.solids().vals():  # bei viel Spiel liegt der Nutgrund hinter der Wand: dann ist die Wand der Anschlag
            body = body.union(base)
        # Anschlag oben (Antennenende)
        # Anschlag oben: Keil mit 45°-Unterseite (die Platinenecke läuft gegen die Schräge)
        z_s = z_off + C.PCB_LEN + c
        x_in = edge_x + inward * 1.0
        stop = cq.Workplane("XZ").polyline([(g, z_s), (x_in, z_s + abs(x_in - g)), (x_in, height), (-inward * C.R_OUT * 1.2, height), (-inward * C.R_OUT * 1.2, z_s - abs(C.R_OUT * 1.2 + inward * g))]).close()
        stop = stop.extrude(-(y_top + RAIL_T - (y_bot - RAIL_T))).translate((0, y_bot - RAIL_T, 0))
        body = body.union(stop.intersect(cavity))
    # Schnappzunge gegen Herausrutschen (Gegenkante, unter der Platine im Einstiegsbereich)
    if SNAP_TONGUE:
        body = add_snap_tongue(body, cavity, c, z_off, y_bot)
    # USB-Laufbahn wie im Kopf (Buchse auf der Unterseite an der USB-Kante)
    front = C.PCB_EDGE_X - 0.07
    usb_hi = C.pcb_to_case(-18.53, 10)[2] - C.Z_PCB0
    z_t = z_off + usb_hi + 0.5
    x0, x1 = front - C.USB_TRACK_CLEAR - 1.0, front + 8.5
    x_in = -(C.R_IN - 1.0)  # ab hier (Innenseite der Wand) steigt die Decke mit 45° nach außen
    y0, y1 = C.PCB_Y - 3.335 - C.USB_TRACK_CLEAR, C.PCB_Y + 0.87
    track = cq.Workplane("XZ").polyline([(x0, 0), (x1, 0), (x1, z_t), (x_in, z_t), (x0, z_t + (x_in - x0))]).close()
    body = body.cut(track.extrude(-(y1 - y0)).translate((0, y0, 0)))
    # Wo die Laufbahn durch die dünne Wand bricht: Schlitz oben spitz (entlang der Wand > 45°), nur in der Wand
    yc, hw = (y0 + y1) / 2, (y1 - y0) / 2
    peak = cq.Workplane("YZ").polyline([(y0, 0), (y1, 0), (y1, z_t), (yc, z_t + 1.3 * hw), (y0, z_t)]).close().extrude(x1 - x0 + 2).translate((x0 - 1, 0, 0))
    body = body.cut(peak.intersect(C.cylinder(R_OUT_T + 1, height, 0).cut(C.cylinder(C.R_IN - 0.01, height, 0))))
    # Offenes Gestell: Fenster vorne und hinten (zwischen den Stegen bei |X| >= SPINE_X), unten und oben ein Ring.
    # Fenster oben spitz mit 45° (kein frei gedruckter Bogen)
    if OPEN_FRAME:
        top = height - RING_H
        # Dachlinie entlang der gekrümmten Wand gemessen 45° (Bogenlänge innen, dort ist die Wand am stärksten gekrümmt; außen steiler)
        roof = [(x, top - C.R_IN * math.asin(abs(x) / C.R_IN)) for x in [SPINE_X * i / 12 for i in range(12, -13, -1)]]
        window = cq.Workplane("XZ").polyline([(-SPINE_X, RING_H), (SPINE_X, RING_H)] + roof).close()
        window = window.extrude(C.R_OUT + 2, both=True)
        body = body.cut(window.cut(C.cylinder(C.R_IN - 0.01, height, 0)))
    # Kennzeichnung: 1/2/3 Kerben außen am oberen Rand
    n = CLEARANCES.index(c) + 1
    for i in range(n):
        notch = C.box(-1.0 + (i - (n - 1) / 2) * 3.0 - 0.5, -1.0 + (i - (n - 1) / 2) * 3.0 + 0.5, R_OUT_T - 0.4, R_OUT_T + 1, height - 3, height + 1)
        body = body.cut(notch)
    return body, z_off


if __name__ == "__main__":
    board, parts = pcb_solids(sys.argv[1])
    for edge_y in (10, 30):
        for face in ("top", "bottom"):
            print(f"Kante y={edge_y} {face}:", [(round(z0, 1), round(z1, 1), round(e, 2)) for z0, z1, e in steps(clearance_profile(parts, edge_y, face))])
    for c in CLEARANCES:
        body, z_off = coupon(parts, c)
        name = f"rail_test_c{int(round(c * 100)):03d}"
        cq.exporters.export(body, str(OUT / f"{name}.stl"), tolerance=0.01, angularTolerance=0.1)
        print(name, "solids", len(body.val().Solids()), "valid", body.val().isValid())
