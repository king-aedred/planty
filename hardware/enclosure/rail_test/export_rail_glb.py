"""Testprobe (Spiel 0,3) mit Platine als GLB für Blender, Platine in Endlage. Animation: animate_rail.mjs.
Aufruf: python export_rail_glb.py pfad/zur/platine.step"""
import json
import struct
import sys
from pathlib import Path

import cadquery as cq
from OCP.BRepBuilderAPI import BRepBuilderAPI_Transform
from OCP.gp import gp_Trsf

sys.path.insert(0, str(Path(__file__).resolve().parent))
import rail_test as R  # noqa: E402
C = R.C
OUT = Path(__file__).parent

board, parts = R.pcb_solids(sys.argv[1])
z_off = R.EXTENSION + R.FUNNEL
t = gp_Trsf()
t.SetValues(0, 1, 0, C.PCB_EDGE_X - 10.0, 0, 0, 1, C.PCB_Y, 1, 0, 0, z_off + 40.0)
pcb = cq.Shape.cast(BRepBuilderAPI_Transform(cq.importers.importStep(sys.argv[1]).val().wrapped, t, True).Shape())

asm = (
    cq.Assembly(name="rail_test")
    .add(R.coupon(parts, 0.3)[0], name="Testprobe", color=cq.Color(0.93, 0.93, 0.90))
    .add(cq.Workplane().add(pcb), name="Platine", color=cq.Color(0.10, 0.35, 0.18))
)
path = OUT / "rail_test.glb"
asm.save(str(path), tolerance=0.02, angularTolerance=0.1)
# glTF rechnet in Metern: Wurzel auf 0,001 skalieren; Einschiebeweg für die Animation mitgeben
data = path.read_bytes()
n = struct.unpack("<I", data[12:16])[0]
gltf = json.loads(data[20 : 20 + n])
for root in gltf["scenes"][0]["nodes"]:
    gltf["nodes"][root]["scale"] = [0.001] * 3
    gltf["nodes"][root]["extras"] = {"travel": z_off + C.PCB_LEN + 5}
chunk = json.dumps(gltf, separators=(",", ":")).encode()
chunk += b" " * (-len(chunk) % 4)
body = struct.pack("<I", len(chunk)) + b"JSON" + chunk + data[20 + n :]
path.write_bytes(data[:8] + struct.pack("<I", 12 + len(body)) + body)
print("geschrieben:", path)
