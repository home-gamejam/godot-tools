// gdctl-tilemap tests: `tilemap info|dump|solid|cell|set|erase|paint`, against a temp copy
// of the project (level1.tscn in the real repo is never touched).
//
//   deno test -A tools/gdctl/tests/tilemap_test.ts

import { type CellInfo, parseLayer, parseRect, parseTile, renderDump, renderSolid } from "../commands/tilemap.ts";
import { assert, assertEquals, exec, gdctl, ok, withCopy } from "./helpers.ts";

const L = "level1.tscn:TileMapLayer";
/** Cells in level1 before any edit (the arena plus the hand-painted chunk). */
const LEVEL_CELLS = 944;

/** The grid rows of an ASCII `dump` / `solid` (between the origin header and the legend). */
function gridRows(stdout: string): string[] {
  const lines = stdout.trimEnd().split("\n");
  const size = lines[1].match(/^origin -?\d+,-?\d+ size=(\d+)x(\d+)$/);
  assert(size, `no origin header:\n${stdout}`);
  return lines.slice(2, 2 + Number(size[2]));
}

const dumpJson = async (dir: string, rect: string) =>
  JSON.parse(await ok(dir, "tilemap", "dump", L, "--rect", rect, "--json")) as { rect: number[]; cells: CellInfo[] };

const tiles = (cells: CellInfo[]) => cells.map((c) => `${c.cell} ${c.source}:${c.atlas}:${c.alt}`);

/**
 * Every corner vertex in `rect` (cells x0..x0+w, y0..y0+h) is shared by four cells; their
 * corner bits must agree (an empty cell counts as no terrain). Returns the mismatches.
 */
function orphanedCorners(cells: CellInfo[], [x0, y0, w, h]: number[]): string[] {
  const at = new Map(cells.map((c) => [`${c.cell}`, c]));
  // Corner bit index (TL, TR, BL, BR) each of the four cells around vertex (vx, vy) uses.
  const around: [number, number, number][] = [[-1, -1, 3], [0, -1, 2], [-1, 0, 1], [0, 0, 0]];
  const bad: string[] = [];
  for (let vy = y0 + 1; vy < y0 + h; vy++) {
    for (let vx = x0 + 1; vx < x0 + w; vx++) {
      const bits = around.map(([dx, dy, i]) => at.get(`${vx + dx},${vy + dy}`)?.corners[i] ?? -1);
      if (new Set(bits).size > 1) bad.push(`vertex ${vx},${vy} bits=${bits}`);
    }
  }
  return bad;
}

Deno.test("parsers and ASCII renderers", () => {
  assertEquals(parseLayer("level1.tscn:TileMapLayer"), { scene: "res://level1.tscn", node: "TileMapLayer" });
  assertEquals(parseLayer("res://a/b.tscn:World/Tiles"), { scene: "res://a/b.tscn", node: "World/Tiles" });
  assertEquals(parseRect("-3,2,4,1"), [-3, 2, 4, 1]);
  assertEquals(parseTile("1:2,3"), { source: 1, atlas: [2, 3], alt: 0 });
  assertEquals(parseTile("1:2,3:4"), { source: 1, atlas: [2, 3], alt: 4 });
  const cell = (x: number, y: number, ax: number, alt = 0) =>
    ({ cell: [x, y], source: 1, atlas: [ax, 0], alt }) as CellInfo;
  assertEquals(renderDump([-1, 0, 3, 2], [cell(-1, 0, 5), cell(1, 0, 2), cell(0, 1, 5, 1)]), [
    "origin -1,0 size=3x2",
    "A.B",
    ".C.",
    "A = 1:5,0",
    "B = 1:2,0",
    "C = 1:5,0:1",
  ]);
  assertEquals(renderSolid([0, 0, 3, 1], [{ cell: [0, 0], solid: "full" }, { cell: [2, 0], solid: "partial" }]), [
    "origin 0,0 size=3x1",
    "#.+",
  ]);
});

Deno.test("tilemap reads: info, solid floor, cell, dump", async () => {
  await withCopy(async (dir) => {
    const info = await ok(dir, "tilemap", "info", L);
    assertEquals(info.trim(), `OK cells=${LEVEL_CELLS} rect=-31,-13,77,30 tile_size=16x16 tileset=res://resources/tiles.tres`);

    // The floor's two inner rows (y=14, 15) are solid wall to wall; the row above is air.
    const solid = gridRows(await ok(dir, "tilemap", "solid", L, "--rect", "-31,11,77,5"));
    assertEquals(solid[3], `+${"#".repeat(75)}+`, "floor row y=14");
    assertEquals(solid[4], `+${"#".repeat(75)}+`, "floor row y=15");
    assert(solid[0].slice(4, 60) === ".".repeat(56), `air above the floor: ${solid[0]}`);

    assertEquals((await ok(dir, "tilemap", "cell", L, "0,15")).split("\n")[1], "cell 0,15 source=1 atlas=2,1 alt=0 px=8,248 solid=full terrain=0:0");
    assertEquals((await ok(dir, "tilemap", "cell", L, "0,0")).split("\n")[1], "cell 0,0 source=-1 atlas=-1,-1 alt=-1 px=8,8 solid=none terrain=none");

    const dump = await ok(dir, "tilemap", "dump", L);
    assert(dump.startsWith(`OK rect=-31,-13,77,30 cells=${LEVEL_CELLS}\norigin -31,-13 size=77x30\n`), dump.slice(0, 200));
    assert(/^[A-Za-z0-9] = 1:2,1$/m.test(dump), "legend lists the full tile");
    const cells = await ok(dir, "tilemap", "dump", L, "--format", "cells", "--rect", "0,14,2,1");
    assertEquals(cells.trim().split("\n"), ["OK rect=0,14,2,1 cells=2", "cell 0,14 source=1 atlas=2,1 alt=0", "cell 1,14 source=1 atlas=2,1 alt=0"]);

    const bad = await gdctl(dir, "tilemap", "info", "level1.tscn:Player");
    assertEquals([bad.code, bad.stderr.split(" ")[1]], [1, "not-a-tilemap"], bad.stderr);
  });
});

Deno.test("tilemap set / erase, region-too-large", async () => {
  await withCopy(async (dir) => {
    assertEquals((await ok(dir, "tilemap", "set", L, "0,0", "1:3,0")).split("\n")[0], "OK set=1");
    assertEquals((await ok(dir, "tilemap", "cell", L, "0,0")).split("\n")[1], "cell 0,0 source=1 atlas=3,0 alt=0 px=8,8 solid=partial terrain=0:0");
    const missing = await gdctl(dir, "tilemap", "set", L, "0,0", "1:9,9");
    assertEquals([missing.code, missing.stderr.split(" ")[1]], [1, "unknown-tile"], missing.stderr);

    // A tile far out makes the used rect wider than 200 cells: reads need --rect.
    await ok(dir, "tilemap", "set", L, "300,0", "1:2,1");
    const big = await gdctl(dir, "tilemap", "dump", L);
    assertEquals([big.code, big.stderr.split(" ")[1]], [1, "region-too-large"], big.stderr);
    assert((await ok(dir, "tilemap", "solid", L, "--rect", "299,0,3,1")).includes("\n.#.\n"), "explicit rect still works");

    assertEquals((await ok(dir, "tilemap", "erase", L, "--rect", "-1,-1,2,2")).trim(), "OK erased=1");
    assertEquals((await ok(dir, "tilemap", "erase", L, "--rect", "300,0,1,1")).trim(), "OK erased=1");
    assert((await ok(dir, "tilemap", "cell", L, "0,0")).includes("source=-1"), "erased");
    assert((await ok(dir, "tilemap", "info", L)).startsWith(`OK cells=${LEVEL_CELLS} `), "back to the original cells");
  });
});

/** Calls set_cells_terrain_connect directly on a fresh instance and prints the region's cells. */
const DIRECT = `extends SceneTree
func _initialize() -> void:
	var level: Node = load("res://level1.tscn").instantiate()
	var layer: TileMapLayer = level.get_node("TileMapLayer")
	var cells: Array[Vector2i] = []
	for y in range(%Y0%, %Y1%):
		for x in range(%X0%, %X1%):
			cells.append(Vector2i(x, y))
	layer.set_cells_terrain_connect(cells, 0, 0)
	for c in layer.get_used_cells():
		if Rect2i(%REGION%).has_point(c):
			print("TILE %d,%d %d:%d,%d:%d" % [c.x, c.y, layer.get_cell_source_id(c), layer.get_cell_atlas_coords(c).x, layer.get_cell_atlas_coords(c).y, layer.get_cell_alternative_tile(c)])
	level.free()
	quit()
`;

Deno.test("tilemap paint: Godot's terrain solver, erase re-fits neighbours", async () => {
  await withCopy(async (dir) => {
    // An empty 4x2 area in the open arena, with a one-cell margin around it.
    const region = "-1,-7,6,4";
    assertEquals((await dumpJson(dir, region)).cells.length, 0, "area starts empty");

    assertEquals((await ok(dir, "tilemap", "paint", L, "--terrain-set", "0", "--terrain", "0", "--rect", "0,-6,4,2")).trim(), "OK painted=8 changed=8");
    // Match corners: the painted cells' outer corners face empty cells, so the eight tiles
    // together make one solid block between the cell centres; every one of them is solid.
    assertEquals(gridRows(await ok(dir, "tilemap", "solid", L, "--rect", region)), ["......", ".++++.", ".++++.", "......"]);
    const painted = await dumpJson(dir, region);
    assertEquals(orphanedCorners(painted.cells, painted.rect), [], "painted block is consistent");
    assert(painted.cells.every((c) => c.source === 1 && c.atlas[0] < 4 && c.atlas[1] < 4), "green block tiles only");

    // Same choices as calling the solver directly.
    const script = DIRECT.replace("%X0%", "0").replace("%X1%", "4").replace("%Y0%", "-6").replace("%Y1%", "-4")
      .replace("%REGION%", region.replaceAll(",", ", "));
    await Deno.writeTextFile(`${dir}/direct_paint.gd`, script);
    const direct = await exec("timeout", ["120", Deno.env.get("GODOT") ?? "godot", "--headless", "--path", ".", "-s", "res://direct_paint.gd"], dir);
    const want = direct.stdout.split("\n").filter((l) => l.startsWith("TILE ")).map((l) => l.slice(5)).sort();
    assertEquals(want.length, 8, direct.stdout + direct.stderr);
    assertEquals(painted.cells.map((c) => `${c.cell} ${c.source}:${c.atlas}:${c.alt}`).sort(), want, "matches set_cells_terrain_connect");

    // Erase removes the terrain; nothing is left behind.
    assertEquals((await ok(dir, "tilemap", "paint", L, "--terrain-set", "0", "--terrain", "0", "--rect", "0,-6,4,2", "--erase")).trim(), "OK painted=8 changed=8");
    assertEquals((await dumpJson(dir, region)).cells.length, 0, "erased");

    // A 6x4 paint fully covers its inner 4x2 cells with collision.
    assertEquals((await ok(dir, "tilemap", "paint", L, "--terrain-set", "0", "--terrain", "0", "--rect", region)).trim(), "OK painted=24 changed=24");
    assertEquals(gridRows(await ok(dir, "tilemap", "solid", L, "--rect", "-2,-8,8,6")), [
      "........",
      ".++++++.",
      ".+####+.",
      ".+####+.",
      ".++++++.",
      "........",
    ]);

    // Next to existing terrain (on the floor): erase re-fits the neighbours to what they were.
    const floor = "-2,10,8,6";
    const before = await dumpJson(dir, floor);
    const p = await ok(dir, "tilemap", "paint", L, "--terrain-set", "0", "--terrain", "0", "--cells", "0,11;1,11;2,11;3,11;0,12;1,12;2,12;3,12");
    assert(p.startsWith("OK painted=8 changed="), p);
    const mid = await dumpJson(dir, floor);
    assertEquals(orphanedCorners(mid.cells, mid.rect), [], "painted next to the floor");
    await ok(dir, "tilemap", "paint", L, "--terrain-set", "0", "--terrain", "0", "--rect", "0,11,4,2", "--erase");
    const after = await dumpJson(dir, floor);
    assertEquals(tiles(after.cells), tiles(before.cells), "floor restored");
    assertEquals(orphanedCorners(after.cells, after.rect), [], "no orphaned corner pieces");

    // Clean up the 6x4 block too, then the gameplay tests still pass in the copy.
    await ok(dir, "tilemap", "paint", L, "--terrain-set", "0", "--terrain", "0", "--rect", region, "--erase");
    assert((await ok(dir, "tilemap", "info", L)).startsWith(`OK cells=${LEVEL_CELLS} `), "round trip restores the cell count");
    await Deno.remove(`${dir}/direct_paint.gd`);
    const t = await ok(dir, "test");
    assert(/failed=0/.test(t), t);
  });
});
