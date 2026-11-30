// png.ts / image.ts and the `image` commands: every supported PNG colour type, refusals,
// comparison, diff pictures and alpha grids; the commands outside a project.
//
//   deno test -A gdcli/tests/image_test.ts

import * as asp from "../agentsprite.ts";
import { alphaGrid, blank, compare, diffImage, get, set } from "../image.ts";
import { decodePng, encodePng, type Rgba } from "../png.ts";
import { assert, assertEquals, exec, PROJECT, SHIM } from "./helpers.ts";

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function chunk(type: string, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + body.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, body.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(body, 8);
  let c = 0xffffffff;
  for (const b of out.subarray(4, 8 + body.length)) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  v.setUint32(8 + body.length, (c ^ 0xffffffff) >>> 0);
  return out;
}

async function deflate(bytes: Uint8Array): Promise<Uint8Array> {
  const r = new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(new CompressionStream("deflate")));
  return new Uint8Array(await r.arrayBuffer());
}

/** A PNG of any colour type from raw samples (one row a `samples` entry), filter 0. */
async function png(
  w: number,
  h: number,
  type: number,
  samples: number[][],
  extra: [string, number[]][] = [],
  depth = 8,
  interlace = 0,
): Promise<Uint8Array> {
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, w);
  v.setUint32(4, h);
  ihdr[8] = depth, ihdr[9] = type, ihdr[12] = interlace;
  const raw = samples.flatMap((row) => [0, ...row]);
  const parts = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    ...extra.map(([t, b]) => chunk(t, new Uint8Array(b))),
    chunk("IDAT", await deflate(new Uint8Array(raw))),
    chunk("IEND", new Uint8Array(0)),
  ];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) out.set(p, (o += p.length) - p.length);
  return out;
}

const px = (img: Rgba) => Array.from({ length: img.w * img.h }, (_, i) => get(img, i % img.w, Math.floor(i / img.w)));

Deno.test("png: colour types 0, 2, 3 (tRNS), 4 and 6 decode; the encoder round-trips", async () => {
  const grey = await decodePng(await png(2, 1, 0, [[10, 200]], [["tRNS", [0, 200]]]));
  assertEquals(px(grey), [[10, 10, 10, 255], [200, 200, 200, 0]]);
  const rgb = await decodePng(await png(2, 1, 2, [[1, 2, 3, 4, 5, 6]]));
  assertEquals(px(rgb), [[1, 2, 3, 255], [4, 5, 6, 255]]);
  const pal = await decodePng(await png(2, 1, 3, [[0, 1]], [["PLTE", [9, 8, 7, 6, 5, 4]], ["tRNS", [128]]]));
  assertEquals(px(pal), [[9, 8, 7, 128], [6, 5, 4, 255]]);
  const ga = await decodePng(await png(1, 2, 4, [[50, 60], [70, 0]]));
  assertEquals(px(ga), [[50, 50, 50, 60], [70, 70, 70, 0]]);
  const rgba = await decodePng(await png(1, 1, 6, [[1, 2, 3, 4]]));
  assertEquals(px(rgba), [[1, 2, 3, 4]]);

  const img = blank(5, 3);
  for (let i = 0; i < 15; i++) set(img, i % 5, Math.floor(i / 5), [i * 10, 255 - i, i, i % 2 ? 255 : 128]);
  assert(compare(img, await decodePng(await encodePng(img))).identical, "round trip");
});

Deno.test("png: refusals are bad-png", async () => {
  const cases: [Promise<Uint8Array>, string][] = [
    [png(1, 1, 6, [[0, 0, 0, 0, 0, 0, 0, 0]], [], 16), "bit depth 16"],
    [png(1, 1, 6, [[0, 0, 0, 0]], [], 8, 1), "interlaced"],
    [Promise.resolve(new Uint8Array([1, 2, 3])), "bad signature"],
  ];
  for (const [bytes, why] of cases) {
    const e = await decodePng(await bytes).then(() => null, (e) => e as { code: string; message: string });
    assert(e && e.code === "bad-png" && e.message.includes(why), `${why}: ${JSON.stringify(e)}`);
  }
  const good = await png(1, 1, 6, [[1, 2, 3, 4]]);
  good[good.length - 13] ^= 1; // corrupt IDAT's CRC... or IEND's: any CRC check
  const e = await decodePng(good).then(() => null, (e) => e as { code: string });
  assert(e?.code === "bad-png", "a bad CRC is refused");
});

Deno.test("image: compare, diff picture, alpha grid", () => {
  const a = blank(4, 2), b = blank(4, 2);
  set(a, 1, 0, [255, 0, 0, 255]);
  set(b, 1, 0, [255, 0, 0, 255]);
  set(b, 3, 1, [0, 0, 255, 128]);
  set(b, 0, 1, [7, 7, 7, 0]); // transparent with another RGB: equal
  assertEquals(compare(a, b), {
    identical: false,
    sizeEqual: true,
    a: { w: 4, h: 2 },
    b: { w: 4, h: 2 },
    changed: 1,
    bbox: { x: 3, y: 1, w: 1, h: 1 },
  });
  assert(compare(a, a).identical, "identical");
  const wide = blank(5, 2);
  const c = compare(a, wide);
  assertEquals([c.identical, c.sizeEqual, c.changed, c.bbox], [false, false, 1, { x: 1, y: 0, w: 1, h: 1 }]);

  const d = diffImage(a, b);
  assertEquals(get(d, 3, 1), [255, 0, 255, 255]);
  assertEquals(get(d, 1, 0), [255, 0, 0, 85]);
  assertEquals(get(d, 0, 0), [0, 0, 0, 0]);
  assertEquals(alphaGrid(b), { w: 4, h: 2, rows: [".#..", "...+"] });
  assertEquals(alphaGrid(b, [1, 0, 3, 2]), { w: 3, h: 2, rows: ["#..", "..+"] });
});

Deno.test("image: alpha grid matches agentsprite's for the fixture tiles (skipped without it)", async () => {
  if (!(await asp.available())) return;
  const path = `${PROJECT}/assets/platform-tiles.png`;
  const theirs = await asp.withDocument(path, async () => {
    const lines = await asp.call("image", "get", "--composite", "--format", "alpha");
    const h = Number(lines[0].match(/h=(\d+)/)![1]);
    return lines.slice(1, 1 + h).map((l) => l.trim().split(/\s+/).join(""));
  });
  const ours = alphaGrid(await decodePng(await Deno.readFile(path))).rows;
  assertEquals(ours, theirs);
});

Deno.test("image commands run outside a project: compare (exit 1 on a difference, --out), alpha", async () => {
  const dir = await Deno.makeTempDir({ prefix: "gdcli-image-test-" });
  try {
    const a = blank(3, 2), b = blank(3, 2);
    set(b, 2, 1, [1, 2, 3, 255]);
    await Deno.writeFile(`${dir}/a.png`, await encodePng(a));
    await Deno.writeFile(`${dir}/b.png`, await encodePng(b));
    const same = await exec(SHIM, ["image", "compare", "a.png", "a.png"], dir);
    assertEquals([same.code, same.stdout], [0, "OK identical=true size_equal=true a=3x2 b=3x2 changed=0\n"]);
    const diff = await exec(SHIM, ["image", "compare", "a.png", "b.png", "--out", "d.png"], dir);
    assertEquals([diff.code, diff.stdout], [1, "OK identical=false size_equal=true a=3x2 b=3x2 changed=1 bbox=2,1,1,1 out=d.png\n"]);
    assertEquals(get(await decodePng(await Deno.readFile(`${dir}/d.png`)), 2, 1), [255, 0, 255, 255]);
    const alpha = await exec(SHIM, ["image", "alpha", "b.png"], dir);
    assertEquals([alpha.code, alpha.stdout], [0, "OK w=3 h=2\n...\n..#\n"]);
    const missing = await exec(SHIM, ["image", "alpha", "nope.png"], dir);
    assertEquals([missing.code, missing.stderr], [1, "ERR unknown-file no such file: nope.png\n"]);
    const rect = await exec(SHIM, ["image", "alpha", "b.png", "--rect", "1,1"], dir);
    assertEquals(rect.code, 2, rect.stderr);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});
