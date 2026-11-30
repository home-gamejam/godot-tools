// `.sprite` files (sprite_text.ts) and `sprite build|check|preview` with them: every
// statement and op renders the expected pixels, errors point at file:line:col, and the
// commands work against a temp copy of the fixture (no agentsprite involved).
//
//   deno test -A gdcli/tests/sprite_text_test.ts

import { compare, get, type Rgba } from "../image.ts";
import { decodePng } from "../png.ts";
import { parseSprite, sheetOf } from "../sprite_text.ts";
import { assert, assertEquals, gdcli, must, ok, withCopy } from "./helpers.ts";

const R = [255, 0, 0, 255], G = [0, 255, 0, 255], T = [0, 0, 0, 0];

/** Writes `text` as a .sprite file (plus other files) in a temp dir and parses it. */
async function sprite(text: string, files: Record<string, string> = {}) {
  const dir = await Deno.makeTempDir({ prefix: "gdcli-sprite-text-" });
  try {
    for (const [name, body] of Object.entries(files)) await Deno.writeTextFile(`${dir}/${name}`, body);
    await Deno.writeTextFile(`${dir}/t.sprite`, text);
    return await parseSprite(`${dir}/t.sprite`);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

/** The error message's `t.sprite:line:col: message` part. */
async function error(text: string, files: Record<string, string> = {}): Promise<string> {
  const e = await sprite(text, files).then(() => null, (e) => e as { code: string; message: string });
  assert(e, "expected an error");
  assertEquals(e.code, "bad-sprite", e.message);
  return e.message.replace(/^.*\/t\.sprite:/, "t.sprite:").replace(/^.*\/(\w+\.palette):/, "$1:");
}

/** A frame's pixels as rows of "r" (red), "g" (green), "." (transparent), "?" (other). */
function pic(img: Rgba): string[] {
  const rows: string[] = [];
  for (let y = 0; y < img.h; y++) {
    let row = "";
    for (let x = 0; x < img.w; x++) {
      const c = get(img, x, y).join();
      row += c === R.join() ? "r" : c === G.join() ? "g" : c === T.join() ? "." : "?";
    }
    rows.push(row);
  }
  return rows;
}

const HEAD = "sprite 4x3\npalette\n  r #ff0000\n  g #00ff00\n";

Deno.test("sprite text: grids, at, and every op", async () => {
  const doc = await sprite(HEAD + `
frame a at 1,0        # comment after a statement
  rg
  r_                  # _ is transparent in a base grid
frame shifted from a
  shift 1,0 2x2 by 1,1
frame patched from a
  patch at 0,1
    g.._
frame mirrored from a
  mirror x
frame flipped from a
  mirror y
frame swapped from a
  swap r=g g=r
anim run 8fps once: a shifted*2
`);
  assertEquals(doc.frames.map((f) => f.name), ["a", "shifted", "patched", "mirrored", "flipped", "swapped"]);
  const by = (n: string) => pic(doc.frames.find((f) => f.name === n)!.img);
  assertEquals(by("a"), [".rg.", ".r..", "...."]);
  // The rect 1,0 2x2 moves down-right; its transparent pixel leaves what's under it.
  assertEquals(by("shifted"), ["....", "..rg", "..r."]);
  assertEquals(by("patched"), [".rg.", "gr..", "...."]);
  assertEquals(by("mirrored"), [".gr.", "..r.", "...."]);
  assertEquals(by("flipped"), ["....", ".r..", ".rg."]);
  assertEquals(by("swapped"), [".gr.", ".g..", "...."]);
  assertEquals(doc.animations, [{
    name: "run",
    speed: 8,
    loop: false,
    fps: 8,
    frameNames: ["a", "shifted"],
    durations: [1, 2],
    frames: [{ region: [0, 0, 4, 3], duration: 1 }, { region: [4, 0, 4, 3], duration: 2 }],
  }]);
  const sheet = sheetOf(doc);
  assertEquals([sheet.w, sheet.h], [24, 3]);
});

Deno.test("sprite text: palette files, later entries win, frames built from frames defined later", async () => {
  const doc = await sprite(
    `sprite 2x1
palette p.palette
palette
  g #00ff00
frame late from early
frame early
  rg
`,
    { "p.palette": "# shared\nr #ff0000\ng #0000ff\n" },
  );
  assertEquals(pic(doc.frames[0].img), ["rg"]);
  assertEquals(pic(doc.frames[1].img), ["rg"]);
});

Deno.test("sprite text: errors name file:line:col", async () => {
  const cases: [string, string][] = [
    ["frame a\n  r\n", "t.sprite:1:1: the first statement must be: sprite WxH"],
    [HEAD + "frame a\n  rrrrr\n", "t.sprite:6:7: row is 5 wide, at most 4 fit"],
    [HEAD + "frame a\n  r\n  r\n  r\n  r\n", "t.sprite:9:3: grid is 4 rows tall, at most 3 fit"],
    [HEAD + "frame a\n  rx\n", 't.sprite:6:4: "x" is not in the palette'],
    [HEAD + "frame a\n  r\n   r\n", "t.sprite:7:4: grid rows all have the same indentation"],
    [HEAD + "frame a\n\tr\n", "t.sprite:6:1: tabs aren't allowed (indent with spaces)"],
    [HEAD + "frame a from b\n", 't.sprite:5:14: no frame named "b"'],
    [HEAD + "frame a from b\nframe b from a\n", 't.sprite:6:14: frame "a" is built from itself (a cycle)'],
    [HEAD + "frame a\n  r\nframe a\n  r\n", 't.sprite:7:7: frame "a" is defined twice'],
    [HEAD + "frame a\n  r\nframe b from a\n  spin 1\n", 't.sprite:8:3: unknown op "spin" (shift, patch, mirror, swap)'],
    [HEAD + "frame a\n  r\nframe b from a\n  shift 3,0 2x2 by 1,0\n", "t.sprite:8:9: rect 3,0 2x2 is outside the 4x3 frame"],
    [HEAD + "frame a\n  r\nanim go 8: a\n", 't.sprite:7:9: expected <fps>fps (e.g. 8fps), got "8"'],
    [HEAD + "frame a\n  r\nanim go 8fps: a b\n", 't.sprite:7:17: no frame named "b"'],
    ["sprite 4x3\npalette\n  . #ff0000\n", 't.sprite:3:3: "." can\'t be a palette character (one printable character, not space . _ #)'],
    ["sprite 4x3\npalette\n  r red\n", 't.sprite:3:5: expected #rrggbb or #rrggbbaa, got "red"'],
    ["sprite 4x3\npalette p.palette\n", "p.palette:2:3: expected #rrggbb or #rrggbbaa, got \"#12\""],
  ];
  for (const [text, want] of cases) {
    assertEquals(await error(text, { "p.palette": "r #ff0000\ng #12\n" }), want, text);
  }
});

const SRC = ["assets/walker.sprite", "--sheet", "assets/walker.png"];
const SCENE = ["--scene", "tests/walker.tscn", "--node", "."];

Deno.test("sprite build/check/preview from a .sprite file", () =>
  withCopy(async (dir) => {
    // Sheet only: no scene touched.
    assertEquals(await ok(dir, "sprite", "build", ...SRC), "OK sheet=res://assets/walker.png frames=6 sheet_changed=true\n");
    assertEquals(await ok(dir, "sprite", "check", ...SRC), "OK drift=false\n");
    const half = await gdcli(dir, "sprite", "build", ...SRC, "--scene", "tests/walker.tscn");
    assertEquals(half.code, 2, half.stderr);

    const built = await ok(dir, "sprite", "build", ...SRC, ...SCENE);
    assertEquals(built, [
      "OK sheet=res://assets/walker.png animations=3 sheet_changed=false",
      "anim idle frames=2 speed=4 loop=true",
      "anim walk frames=3 speed=8 loop=true",
      "anim hit frames=2 speed=12 loop=false",
      "kept default",
      "",
    ].join("\n"));
    assertEquals(await ok(dir, "sprite", "check", ...SRC, ...SCENE), "OK drift=false\n");
    await must("git", ["add", "-A"], dir);
    await must("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "built"], dir);
    await ok(dir, "sprite", "build", ...SRC, ...SCENE);
    assertEquals((await must("git", ["status", "--porcelain"], dir)).trim(), "", "a rebuild changes nothing");

    // The sheet's pixels are the parsed sprite's.
    const doc = await parseSprite(`${dir}/assets/walker.sprite`, dir);
    assert(compare(sheetOf(doc), await decodePng(await Deno.readFile(`${dir}/assets/walker.png`))).identical, "sheet pixels");

    // An edit is drift: the sheet's pixels (stand and the four frames built from it) and a speed.
    const path = `${dir}/assets/walker.sprite`;
    const text = await Deno.readTextFile(path);
    await Deno.writeTextFile(path, text.replace("  ......aaaa......", "  ......aaaaa.....").replace("anim idle 4fps", "anim idle 5fps"));
    const drift = await gdcli(dir, "sprite", "check", ...SRC, ...SCENE);
    assertEquals(drift.code, 1, drift.stderr);
    assertEquals(drift.stdout.split("\n").slice(0, 3), ["OK drift=true", "sheet changed=5 bbox=10,3,65,2", "anim idle speed=4 expected=5"]);

    // Preview: rows, sizes, --changes, and from the scene.
    const tmp = await Deno.makeTempDir();
    try {
      const p = await ok(dir, "sprite", "preview", "assets/walker.sprite", "--changes", "--scale", "2", "--out", `${tmp}/p.png`);
      assertEquals(p.split("\n").slice(0, 3), [
        `OK out=${tmp}/p.png scale=2 rows=7`,
        "row 0 anim idle frames=2 fps=5 loop=true durations=1,1",
        "row 1 changes idle",
      ]);
      assert(p.includes("row 3 changes walk\nrow 4 anim hit frames=2 fps=12 loop=false durations=1,1\n"), p);
      assert(p.endsWith("row 6 frames 6\n"), p);
      const img = await decodePng(await Deno.readFile(`${tmp}/p.png`));
      // 6 frames of 16*2 px plus 7 gaps of 4; 7 rows of 32 plus 8 gaps of 4.
      assertEquals([img.w, img.h], [6 * 32 + 7 * 4, 7 * 32 + 8 * 4]);
      const fromScene = await ok(dir, "sprite", "preview", ...SCENE);
      const out = fromScene.match(/^OK out=(\S+) scale=4 rows=4$/m)?.[1];
      assert(out && !out.startsWith(dir), `preview defaults to the OS temp dir: ${fromScene}`);
      assert(fromScene.includes("row 2 anim idle frames=2 fps=4 loop=true durations=1,1"), fromScene);
      await Deno.remove(out);
      const neither = await gdcli(dir, "sprite", "preview");
      assertEquals(neither.code, 2, neither.stderr);
    } finally {
      await Deno.remove(tmp, { recursive: true });
    }

    const bad = await gdcli(dir, "sprite", "build", "assets/walker.txt", "--sheet", "assets/w.png");
    assertEquals([bad.code, bad.stderr.split(" ")[1]], [1, "unknown-source"]);
  }));
