"""Überhang-Check wie ein Slicer: STL in Schichten schneiden und prüfen, ob jede Schicht auf der darunter steht.

Regel: Ein Punkt einer Schicht darf höchstens LAYER * tan(45°) über die Schicht darunter hinausragen (45°-Regel).
Was weiter hinausragt, hängt in der Luft. Das erfasst auch gekrümmte dünne Wände, bei denen ein Flächenwinkel-Check
an der Flächenmitte nichts merkt.

Gefundene Stellen werden über Schichten zu Stellen zusammengefasst:
  ÜBERHANG  frei hängend (nur an einer Seite gestützt)
  BRÜCKE    an zwei oder mehr Seiten gestützt (z. B. Schlitzoberkante, flache Decke); mit Spannweite

Aufruf: python layer_overhang.py teil.stl [weitere.stl] [--layer 0.2] [--angle 45] [--png bild.png] [--flip]
Druckrichtung = +Z der STL, Druckbett = tiefster Punkt.
"""
import argparse
import math
from pathlib import Path

import numpy as np
import trimesh
from shapely.geometry import MultiPolygon, Polygon
from shapely.ops import unary_union

MIN_W = 0.2  # schmalere Streifen ignorieren (unter einer halben Linienbreite, druckt der Slicer ohnehin nicht einzeln)
MIN_AREA = 0.03


def layer_polys(mesh: trimesh.Trimesh, heights: np.ndarray, z0: float):
    secs = mesh.section_multiplane(plane_origin=[0, 0, z0], plane_normal=[0, 0, 1], heights=heights - z0)
    out = []
    for s in secs:
        if s is None:
            out.append(Polygon())
            continue
        polys = [p for p in s.polygons_full if p.is_valid and p.area > 1e-4]
        out.append(unary_union(polys) if polys else Polygon())
    return out


def depth_of(region) -> float:
    """Wie weit die Stelle maximal frei hinausragt (halbe größte Einschreibbreite bei Brücken = halbe Spannweite)."""
    d = 0.0
    while d < 20 and not region.buffer(-(d + 0.05)).is_empty:
        d += 0.05
    return d


def check(path: Path, layer: float, angle: float, flip: bool):
    mesh = trimesh.load_mesh(path)
    if flip:
        mesh.apply_transform(trimesh.transformations.rotation_matrix(math.pi, [1, 0, 0]))
    zmin, zmax = mesh.bounds[0][2], mesh.bounds[1][2]
    heights = np.arange(zmin + layer / 2, zmax, layer)
    polys = layer_polys(mesh, heights, 0.0)
    allow = layer * math.tan(math.radians(angle)) + 0.01
    hits = []
    for i in range(1, len(polys)):
        cur, prev = polys[i], polys[i - 1]
        if cur.is_empty:
            continue
        support = prev.buffer(allow, join_style=2)
        free = cur.difference(support).buffer(-MIN_W / 2, join_style=2).buffer(MIN_W / 2, join_style=2)
        if free.is_empty:
            continue
        geoms = free.geoms if isinstance(free, MultiPolygon) else [free]
        for g in geoms:
            if g.area < MIN_AREA:
                continue
            touch = g.boundary.intersection(support.buffer(0.02))
            n_touch = len(touch.geoms) if hasattr(touch, "geoms") else (0 if touch.is_empty else 1)
            ring = touch.length / max(g.boundary.length, 1e-6) > 0.6  # rundum gestützt (z. B. flache Decke)
            hits.append({"z": heights[i], "geom": g, "area": g.area, "depth": depth_of(g), "bridge": n_touch >= 2 or ring})
    # über Schichten zu Stellen zusammenfassen
    feats = []
    for h in hits:
        c = h["geom"].centroid
        for f in feats:
            if abs(f["z1"] - h["z"]) <= 3 * layer + 1e-6 and f["geom"].buffer(1.0).intersects(h["geom"]):
                f["z1"] = h["z"]
                f["geom"] = f["geom"].union(h["geom"])
                f["area"] += h["area"]
                f["depth"] = max(f["depth"], h["depth"])
                f["bridge"] = f["bridge"] or h["bridge"]
                f["pts"].append((c.x, c.y, h["z"]))
                break
        else:
            feats.append({"z0": h["z"], "z1": h["z"], "geom": h["geom"], "area": h["area"], "depth": h["depth"], "bridge": h["bridge"], "pts": [(c.x, c.y, h["z"])]})
    return mesh, feats


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("stl", nargs="+")
    ap.add_argument("--layer", type=float, default=0.2)
    ap.add_argument("--angle", type=float, default=45.0)
    ap.add_argument("--png")
    ap.add_argument("--flip", action="store_true")
    a = ap.parse_args()
    results = []
    for p in a.stl:
        mesh, feats = check(Path(p), a.layer, a.angle, a.flip)
        results.append((Path(p).name, mesh, feats))
        hang = [f for f in feats if not f["bridge"]]
        bridges = [f for f in feats if f["bridge"]]
        print(f"\n{Path(p).name}: {len(hang)} Überhänge, {len(bridges)} Brücken (Schicht {a.layer} mm, Grenze {a.angle:.0f}°)")
        for f in sorted(feats, key=lambda f: -f["area"]):
            c = f["geom"].centroid
            kind = f"BRÜCKE  Spannweite ~{2 * f['depth']:.1f} mm" if f["bridge"] else f"ÜBERHANG Breite ~{2 * f['depth']:.1f} mm"
            print(f"  {kind:32s} z {f['z0']:.1f}-{f['z1']:.1f}  x {c.x:.1f} y {c.y:.1f}  Fläche {f['area']:.2f} mm²")
    if a.png:
        plot(results, a.png)


def plot(results, png):
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    fig, axes = plt.subplots(1, 2 * len(results), figsize=(4.2 * len(results), 7.5), squeeze=False)
    for k, (name, mesh, feats) in enumerate(results):
        v = mesh.vertices
        for j, (ia, lab) in enumerate(((0, "X"), (1, "Y"))):
            ax = axes[0][2 * k + j]
            ax.scatter(v[:, ia], v[:, 2], s=0.2, c="#bbbbbb")
            for f in feats:
                pts = np.array(f["pts"])
                ax.scatter(pts[:, ia], pts[:, 2], s=40, c="#1f77b4" if f["bridge"] else "#d62728", marker="s" if f["bridge"] else "o")
            ax.set_aspect("equal")
            ax.set_xlabel(f"{lab} (mm)")
            ax.set_title(f"{name}\nAnsicht {'von vorn' if j == 0 else 'von der Seite'}", fontsize=9)
            ax.tick_params(labelsize=7)
    fig.suptitle("rot = Überhang (hängt in der Luft), blau = Brücke", fontsize=11)
    fig.tight_layout()
    fig.savefig(png, dpi=130)
    print("Bild:", png)


if __name__ == "__main__":
    main()
