"""Prüft die Testproben: Platine in Endlage und auf dem ganzen Einschiebeweg von unten (sollte überall 0 sein).
Aufruf: python check_rail.py pfad/zur/platine.step"""
import sys
from pathlib import Path

import cadquery as cq
from OCP.BRepBuilderAPI import BRepBuilderAPI_Transform
from OCP.gp import gp_Trsf

sys.path.insert(0, str(Path(__file__).resolve().parent))
import rail_test as R  # noqa: E402
C = R.C

board, parts = R.pcb_solids(sys.argv[1])
z_off = R.EXTENSION + R.FUNNEL
t = gp_Trsf()
t.SetValues(0, 1, 0, C.PCB_EDGE_X - 10.0, 0, 0, 1, C.PCB_Y, 1, 0, 0, z_off + 40.0)
place = lambda s: cq.Shape.cast(BRepBuilderAPI_Transform(s.wrapped, t, True).Shape())
solids = [place(s) for s in [board] + parts]
travel = z_off + 45
for c in R.CLEARANCES:
    body = R.coupon(parts, c)[0].val()
    final = sum(s.intersect(body).Volume() for s in solids)
    hits = []
    for s in solids:
        bb = s.BoundingBox()
        if C.box(bb.xmin, bb.xmax, bb.ymin, bb.ymax, bb.zmin - travel, bb.zmin).val().intersect(body).Volume() < 1e-3:
            continue
        worst = max(s.translate(cq.Vector(0, 0, -dz)).intersect(body).Volume() for dz in range(0, int(travel) + 1))
        if worst > 1e-3:
            hits.append((round(worst, 3), [round(v, 1) for v in (bb.xmin, bb.xmax, bb.ymin, bb.ymax, bb.zmin, bb.zmax)]))
    # Platine (Leiterplatte, erstes Solid) muss die Nase beim Einschieben berühren (gewollt), Bauteile nicht
    board_hit = [h for h in hits if h[1][0] <= C.PCB_EDGE_X + 0.01 and h[1][1] >= C.PCB_EDGE_X + C.PCB_W - 0.01]
    part_hits = [h for h in hits if h not in board_hit]
    print(f"Spiel {c}: Endlage {final:.3f} mm³ | Leiterplatte streift Nase: {'ja (gewollt)' if board_hit else 'NEIN'} | Bauteile auf dem Einschiebeweg: {len(part_hits)}", part_hits[:5])

# Überhänge (Flächen steiler als 45° nach unten, nicht auf dem Druckbett)
import overhangs  # noqa: E402
for c in R.CLEARANCES:
    overhangs.report(R.coupon(parts, c)[0].val(), f"Überhänge Spiel {c}")
