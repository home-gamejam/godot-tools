// gdcli-assets tests: `sprite build|check` from Aseprite files, `tileset collision|terrain`,
// against a temp copy of the project. The sprite tests need agentsprite (it reads
// .aseprite files); the tileset tests don't (PNGs are read by png.ts).
//
//   deno test -A gdcli/tests/assets_test.ts

import * as asp from "../agentsprite.ts";
import { animationsFromTags, tagFrames } from "../commands/sprite.ts";
import { quadrants, rectangles, tileRange } from "../commands/tileset.ts";
import { type AlphaGrid, alphaGrid } from "../image.ts";
import { readPng } from "../png.ts";
import { assert, assertEquals, exec, gdcli, must, ok, SHIM, withCopy } from "./helpers.ts";

const SPRITE = ["assets/blue.aseprite", "--sheet", "assets/blue.png", "--scene", "player/player.tscn", "--node", "AnimatedSprite2D"];

async function clean(dir: string, why: string): Promise<void> {
  assertEquals((await must("git", ["status", "--porcelain"], dir)).trim(), "", why);
}

const grid = (rows: string[]): AlphaGrid => ({ w: rows[0].length, h: rows.length, rows });

/** Even-odd point-in-polygon on flat [x0, y0, x1, y1, ...] points. */
function inside(px: number, py: number, flat: number[]): boolean {
  let hit = false;
  const n = flat.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const [xi, yi, xj, yj] = [flat[2 * i], flat[2 * i + 1], flat[2 * j], flat[2 * j + 1]];
    if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

/** Rasterizes tile-local centred polygons at pixel centres into a "#"/"." grid. */
function rasterize(polygons: number[][], w: number, h: number): string[] {
  const rows: string[] = [];
  for (let y = 0; y < h; y++) {
    let row = "";
    for (let x = 0; x < w; x++) {
      const p = [x + 0.5 - w / 2, y + 0.5 - h / 2];
      row += polygons.some((poly) => inside(p[0], p[1], poly)) ? "#" : ".";
    }
    rows.push(row);
  }
  return rows;
}

Deno.test("animations from tags: order, speed, durations, loop", () => {
  const tag = (direction: string, repeats = 0): asp.Tag => ({ name: "Walk", from: 2, to: 4, direction, repeats });
  assertEquals(tagFrames(tag("forward")), [2, 3, 4]);
  assertEquals(tagFrames(tag("reverse")), [4, 3, 2]);
  assertEquals(tagFrames(tag("pingpong")), [2, 3, 4, 3]);
  const timings = [1, 2, 3, 4].map((frame) => ({ frame, durationMs: frame === 3 ? 400 : 200 }));
  const [a] = animationsFromTags([tag("forward", 2)], timings, { w: 32, h: 16 });
  assertEquals(a, {
    name: "walk",
    speed: 5,
    loop: false,
    frames: [
      { region: [32, 0, 32, 16], duration: 1 },
      { region: [64, 0, 32, 16], duration: 2 },
      { region: [96, 0, 32, 16], duration: 1 },
    ],
  });
});

Deno.test("rectangles cover exactly the opaque pixels; quadrants; tile ranges", () => {
  const g = grid([
    "##..",
    "##..",
    "####",
    "..##", // bottom-left quadrant exactly half opaque: not "mostly"
  ]);
  const rects = rectangles(g);
  assertEquals(rects, [
    { x0: 0, y0: 0, x1: 2, y1: 2 },
    { x0: 0, y0: 2, x1: 4, y1: 3 },
    { x0: 2, y0: 3, x1: 4, y1: 4 },
  ]);
  assertEquals(quadrants(g), [true, false, false, true]);
  const inRange = tileRange("0:0-3:3");
  assert(inRange([3, 3]) && inRange([0, 2]) && !inRange([4, 0]), "tile range");
});

Deno.test("sprite: check reports no drift; build keeps jump and changes nothing; SKIP without agentsprite", () =>
  withCopy(async (dir) => {
    assertEquals(await ok(dir, "sprite", "check", ...SPRITE), "OK drift=false\n");

    const built = await ok(dir, "sprite", "build", ...SPRITE);
    const lines = built.trim().split("\n");
    assertEquals(lines[0], "OK sheet=res://assets/blue.png animations=3 sheet_changed=false");
    assertEquals(lines.slice(1), [
      "anim idle frames=2 speed=10 loop=true",
      "anim walk frames=4 speed=5 loop=true",
      "anim run frames=4 speed=10 loop=true",
      "kept jump",
    ]);
    await clean(dir, "rebuilding unchanged art should leave the project unchanged");

    const skip = await exec(SHIM, ["sprite", "check", ...SPRITE], dir, { AGENTSPRITE: "/nonexistent/agentsprite" });
    assertEquals([skip.code, skip.stdout], [0, "SKIP agentsprite not available\n"]);
    const fail = await exec(SHIM, ["sprite", "build", ...SPRITE], dir, { AGENTSPRITE: "/nonexistent/agentsprite" });
    assertEquals(fail.code, 1);
    assert(fail.stderr.startsWith("ERR agentsprite-failed"), fail.stderr);
  }));

Deno.test("sprite: a changed frame duration is drift until rebuilt", () =>
  withCopy(async (dir) => {
    const copy = `${dir}/tmp-blue.aseprite`;
    await Deno.copyFile(`${dir}/assets/blue.aseprite`, copy);
    await asp.withDocument(copy, async () => {
      await asp.setFrameDuration(4, 400); // Walk is 3-6 @200ms
      await asp.save();
    });
    const args = [copy, ...SPRITE.slice(1)];
    const drift = await gdcli(dir, "sprite", "check", ...args);
    assertEquals(drift.code, 1, drift.stdout + drift.stderr);
    assertEquals(drift.stdout, "OK drift=true\nanim walk frame=1 duration=1 expected=2\n");

    await ok(dir, "sprite", "build", ...args);
    assertEquals(await ok(dir, "sprite", "check", ...args), "OK drift=false\n");
    const tscn = await Deno.readTextFile(`${dir}/player/player.tscn`);
    assert(tscn.includes('"name": &"jump"'), "jump must survive a build");
  }));

Deno.test("tileset: collision equals the alpha of every tile; terrain bits; refusals", () =>
  withCopy(async (dir) => {
    const r = JSON.parse(await ok(dir, "tileset", "collision", "resources/tiles.tres", "--json")) as {
      tiles: { coords: [number, number]; polygons: number[][] }[];
    };
    const whole = alphaGrid(await readPng(`${dir}/assets/platform-tiles.png`));
    assert(r.tiles.length > 0, "no tiles");
    for (const t of r.tiles) {
      const [x, y] = t.coords;
      const expected = whole.rows.slice(y * 16, y * 16 + 16).map((row) => row.slice(x * 16, x * 16 + 16).replace(/\+/g, "."));
      assertEquals(rasterize(t.polygons, 16, 16), expected, `tile ${x}:${y}`);
    }
    await clean(dir, "the committed tileset should already hold the generated collision");

    const terrain = await ok(dir, "tileset", "terrain", "resources/tiles.tres", "--tiles", "0:0-3:3");
    assert(terrain.startsWith("OK tiles=15\n"), terrain);
    assert(terrain.includes("tile 2:1 corners=1111\n"), terrain);
    assert(terrain.includes("tile 3:3 corners=1000\n"), terrain);
    await clean(dir, "the committed tileset should already hold the generated terrain bits");
    const json = JSON.parse(await ok(dir, "tileset", "terrain", "resources/tiles.tres", "--tiles", "2:1-2:1", "--json"));
    assertEquals(json.tiles, [{ coords: [2, 1], corners: [true, true, true, true], terrain: 0 }]);

    const bad = await gdcli(dir, "tileset", "terrain", "resources/tiles.tres", "--tiles", "0:0");
    assertEquals(bad.code, 2, bad.stderr);

    const tres = `${dir}/resources/tiles.tres`;
    await Deno.writeTextFile(tres, (await Deno.readTextFile(tres)).replace("terrain_set_0/mode = 1", "terrain_set_0/mode = 2"));
    const sides = await gdcli(dir, "tileset", "terrain", "resources/tiles.tres");
    assertEquals(sides.code, 1, sides.stdout);
    assert(sides.stderr.startsWith("ERR unsupported-terrain-mode"), sides.stderr);
  }));
