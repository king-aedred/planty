"""Zusatzprüfung Schnappzunge: Federweg frei, Luft nach oben, Nase greift unter die Platine."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import rail_test as R  # noqa: E402
C = R.C

_, parts = R.pcb_solids(sys.argv[1])
z_off = R.EXTENSION + R.FUNNEL
for c in R.CLEARANCES:
    body = R.coupon(parts, c)[0].val()
    y_bot = C.PCB_Y - c
    y_t1 = y_bot - R.TONGUE_GAP
    y_t0 = y_t1 - R.TONGUE_T
    zt = z_off - 0.1
    flex = C.box(R.TONGUE_X0, R.TONGUE_X1, y_t0 - 1.4, y_t0 - 0.01, R.RING_H + 1, zt).val()  # Ausweichweg 1,4 mm
    above = C.box(R.TONGUE_X0, R.TONGUE_X1, y_t0, y_t1, zt + 0.01, zt + R.SNAP_GAP - 0.01).val().fuse(
        C.box(R.TONGUE_X0, R.TONGUE_X1_NOSE, y_t1, C.PCB_Y + R.NOSE_REACH, zt + 0.01, zt + R.SNAP_GAP - 0.01).val())
    nose_under_board = R.TONGUE_X1_NOSE > R.TONGUE_X0 and C.PCB_Y + R.NOSE_REACH > C.PCB_Y and R.TONGUE_X0 < C.PCB_EDGE_X + C.PCB_W
    print(f"Spiel {c}: Federweg frei {flex.intersect(body).Volume():.3f} | Luft über Zunge {above.intersect(body).Volume():.3f} | "
          f"Nase unter Platine: {'ja' if nose_under_board else 'nein'} (Überdeckung {R.TONGUE_X1_NOSE - R.TONGUE_X0:.2f} × {R.NOSE_REACH:.2f} mm)")
