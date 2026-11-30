"""Sucht Überhänge: Flächen, die steiler als 45° nach unten zeigen und nicht auf dem Druckbett liegen.
Aufruf: python overhangs.py datei.stl [...]  (oder als Modul: report(shape))"""
import sys

import cadquery as cq

LIMIT = -0.75  # Normalen-Z unter -0.75 = flacher als ca. 41° zur Waagerechten -> Überhang


def report(shape, name="", min_area=0.05):
    found = []
    for f in shape.Faces():
        c = f.Center()
        if c.z < 0.05:
            continue  # liegt auf dem Druckbett
        n = f.normalAt(c)
        if n.z < LIMIT and f.Area() > min_area:
            found.append((round(f.Area(), 2), round(n.z, 2), [round(c.x, 1), round(c.y, 1), round(c.z, 1)]))
    found.sort(reverse=True)
    print(f"{name}: {len(found)} Überhang-Flächen" + (f", größte (Fläche mm², Normale z, Mitte x/y/z): {found[:6]}" if found else ""))
    return found


if __name__ == "__main__":
    for p in sys.argv[1:]:
        report(cq.importers.importStl(p) if hasattr(cq.importers, "importStl") else cq.Shape.importStl(p), p)
