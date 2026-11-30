// `.tiles` tables (tile_table.ts) and `tileset build`: parsing, collision forms, errors at
// file:line:col, and building into a temp copy of the fixture (create, rebuild unchanged,
// --check drift, removed tiles, alpha collision equal to `tileset collision`'s, settings
// the table doesn't own left alone).
//
//   deno test -A gdcli/tests/tile_table_test.ts

import { parseTiles } from "../tile_table.ts";
import { assert, assertEquals, gdcli, must, ok, PROJECT, withCopy } from "./helpers.ts";

async function commit(dir: string): Promise<void> {
  await must("git", ["add", "-A"], dir);
  await must("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "step"], dir);
}

async function clean(dir: string, why: string): Promise<void> {
  assertEquals((await must("git", ["status", "--porcelain"], dir)).trim(), "", why);
}

Deno.test("tile table: the fixture's table parses to the expected tiles", async () => {
  const { table, texture } = await parseTiles(`${PROJECT}/assets/blocks.tiles`, PROJECT);
  assertEquals(table.tileSize, [16, 16]);
  assertEquals(table.texture, "res://assets/blocks.png");
  assertEquals(table.physics, [{ name: "ground", layer: 1, mask: 0 }, { name: "hazard", layer: 6, mask: 1 }]);
  assertEquals(table.data.map((d) => `${d.name}:${d.type}`), ["name:string", "kind:int", "slippery:bool", "friction:float"]);
  assertEquals(table.tiles.map((t) => `${t.coords}/${t.size}`), ["0,0/1,1", "1,0/1,1", "2,0/1,1", "3,0/1,2"]);
  const ledge = table.tiles[1];
  assertEquals(ledge.alternatives, [
    { id: 0, data: { name: "ledge", kind: 1, slippery: false, friction: 0.5 }, sort: 0, origin: [0, 0], polygons: [{ layer: 0, points: [-8, -8, 8, -8, 8, 0, -8, 0] }] },
    { id: 1, data: { name: "ledge", kind: 2, slippery: true, friction: 0.5 }, sort: 0, origin: [0, 0], polygons: [{ layer: 1, points: [-8, 0, 8, 0, 0, -8] }] },
  ]);
  assertEquals(table.tiles[2].alternatives[0].data.name, "cut ledge");
  // The ledge picture's opaque top half, as one rectangle.
  assertEquals(table.tiles[2].alternatives[0].polygons, [{ layer: 0, points: [-8, -8, 8, -8, 8, 0, -8, 0] }]);
  assertEquals(table.tiles[0].alternatives[0].polygons[0].points, [-8, -8, 8, -8, 8, 8, -8, 8]);
  assert(texture && texture.w === 64 && texture.h === 32, `composed texture ${texture?.w}x${texture?.h}`);
  // The pillar (1x2, origin 0,8): alpha rectangles are moved up by the origin.
  const pillar = table.tiles[3].alternatives[0];
  assertEquals([pillar.sort, pillar.origin], [8, [0, 8]]);
  assert(pillar.polygons.every((p) => p.points.every((v, i) => i % 2 || (v >= -24 && v <= 8))), JSON.stringify(pillar.polygons));
});

Deno.test("tile table: errors name file:line:col", async () => {
  const dir = await Deno.makeTempDir({ prefix: "gdcli-tiles-" });
  try {
    await Deno.writeTextFile(`${dir}/project.godot`, "");
    const head = "tileset 16x16\ntexture t.png\nphysics wall layer=1\ndata kind int\n";
    const cases: [string, string][] = [
      ["texture t.png\n", "t.tiles:1:1: the first statement must be: tileset WxH"],
      ["tileset 16x16\n", "t.tiles:1:1: a table needs: texture <png>"],
      ["tileset 16x16\ntexture /elsewhere/t.png\n", "t.tiles:2:9: the texture must be inside the project"],
      [head + "tile 0,0 kind=x\n", 't.tiles:5:15: kind is an int, got "x"'],
      [head + "tile 0,0 colour=red\n", 't.tiles:5:10: no data layer "colour" (declare it with: data colour <type>)'],
      [head + "tile 0,0 size=1x2\ntile 0,1\n", "t.tiles:6:6: cell 0,1 is already tile 0,0's"],
      [head + "tile 0,0\n  collide lava\n", 't.tiles:6:11: no physics layer "lava" (declare it with: physics lava layer=<n>)'],
      [head + "tile 0,0\n  collide wall rect 4,0,2,8\n", "t.tiles:6:21: a rect is x0,y0,x1,y1 with x0 < x1 and y0 < y1"],
      [head + "tile 0,0\n  collide wall poly 0,0,1,1\n", 't.tiles:6:21: poly: expected 6 or more comma-separated numbers, got "0,0,1,1"'],
      [head + "tile 0,0\n  alt 0\n", "t.tiles:6:7: expected: alt <N> [key=value ...] (N is 1 or more)"],
      [head + "tile 0,0\n  alt 1 size=2x1\n", "t.tiles:6:9: an alternative has its tile's size"],
      [head + "tile 0,0\n  wobble\n", 't.tiles:6:3: unknown line "wobble" in a tile (image, collide, alt)'],
      ["tileset 16x16\ntexture t.png\ndata size int\n", 't.tiles:3:6: "size" is reserved (size, sort, origin)'],
      ["tileset 16x16\ntexture t.png\nphysics wall layer=33\n", 't.tiles:3:20: expected layer numbers 1-32 (comma-separated) or 0, got "33"'],
      [head + 'tile 0,0 kind=1 name="unclosed\n', "t.tiles:5:22: unclosed quote"],
    ];
    for (const [text, want] of cases) {
      await Deno.writeTextFile(`${dir}/t.tiles`, text);
      const e = await parseTiles(`${dir}/t.tiles`, dir).then(() => null, (e) => e as { code: string; message: string });
      assert(e, `expected an error for:\n${text}`);
      assertEquals([e.code, e.message.replace(/^.*\/t\.tiles:/, "t.tiles:")], ["bad-tiles", want], text);
    }
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

const TABLE = ["assets/blocks.tiles", "--tileset", "resources/blocks.tres"];

Deno.test("tileset build: create, rebuild unchanged, --check, removed tiles", () =>
  withCopy(async (dir) => {
    const before = await gdcli(dir, "tileset", "build", ...TABLE, "--check");
    assertEquals([before.code, before.stdout], [1, "OK drift=true\ntexture res://assets/blocks.png missing\ntileset res://resources/blocks.tres missing\n"]);

    assertEquals(
      await ok(dir, "tileset", "build", ...TABLE),
      "OK tileset=res://resources/blocks.tres source=0 tiles=4 alternatives=1 removed=0 texture_changed=true created=true\n",
    );
    assertEquals(await ok(dir, "tileset", "build", ...TABLE, "--check"), "OK drift=false\n");
    await commit(dir);
    assertEquals(
      await ok(dir, "tileset", "build", ...TABLE),
      "OK tileset=res://resources/blocks.tres source=0 tiles=4 alternatives=1 removed=0 texture_changed=false created=false\n",
    );
    await clean(dir, "a rebuild of an unchanged table changes nothing");

    // Drift: a data value, a dropped tile, a dropped alternative.
    const path = `${dir}/assets/blocks.tiles`;
    const text = await Deno.readTextFile(path);
    const edited = text
      .replace("tile 0,0 name=block kind=1", "tile 0,0 name=block kind=3")
      .replace(/tile 2,0 [^\n]*\n(  [^\n]*\n)*/, "")
      .replace(/  alt 1[^\n]*\n    collide[^\n]*\n/, "");
    await Deno.writeTextFile(path, edited);
    const drift = await gdcli(dir, "tileset", "build", ...TABLE, "--check");
    assertEquals(drift.code, 1, drift.stderr);
    assertEquals(drift.stdout.split("\n").filter(Boolean), [
      "OK drift=true",
      "texture changed=128 bbox=32,0,16,8",
      "tile 0:0 alt 0 data kind=1 expected=3",
      "tile 1:0 alt 1 extra",
      "tile 2:0 extra",
    ]);
    assertEquals(
      await ok(dir, "tileset", "build", ...TABLE),
      "OK tileset=res://resources/blocks.tres source=0 tiles=3 alternatives=0 removed=1 texture_changed=true created=false\nremoved 2:0\n",
    );
    assertEquals(await ok(dir, "tileset", "build", ...TABLE, "--check"), "OK drift=false\n");
  }));

Deno.test("tileset build: alpha collision equals tileset collision's; other settings survive", () =>
  withCopy(async (dir) => {
    // A table over the fixture's own tileset texture: every tile alpha-collided.
    const coords: string[] = [];
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) coords.push(`${x},${y}`);
    await Deno.writeTextFile(
      `${dir}/assets/all.tiles`,
      ["tileset 16x16", "texture platform-tiles.png", "physics world layer=1 mask=1", ...coords.flatMap((c) => [`tile ${c}`, "  collide world alpha"])].join("\n"),
    );
    await Deno.copyFile(`${dir}/resources/tiles.tres`, `${dir}/resources/copy.tres`);
    await ok(dir, "tileset", "build", "assets/all.tiles", "--tileset", "resources/copy.tres");
    const ours = JSON.parse(await ok(dir, "tileset", "collision", "resources/copy.tres", "--json")) as {
      tiles: { coords: [number, number]; polygons: number[][] }[];
    };
    // `tileset collision` rewrote the same polygons: nothing to check against but itself,
    // so compare the file before and after it.
    await commit(dir);
    await ok(dir, "tileset", "collision", "resources/copy.tres");
    await clean(dir, "build's alpha collision equals tileset collision's");
    assert(ours.tiles.length === 16, `tiles ${ours.tiles.length}`);
    const tres = await Deno.readTextFile(`${dir}/resources/copy.tres`);
    assert(/terrain_set_0\/mode = 1/.test(tres), "the terrain set survives a build");
    assert(/terrain_set_0\/terrain_0/.test(tres), "the terrain survives a build");
  }));
