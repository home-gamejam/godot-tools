// gdctl-run tests: `run`, `shot`, `test` against a temp copy of the project.
//
//   deno test -A tools/gdctl/tests/run_test.ts

import { parseInputSpec, parseTestOutput } from "../commands/run.ts";
import { UsageError } from "../output.ts";
import { assert, assertEquals, exec, gdctl, must, ok, withCopy } from "./helpers.ts";

const FLOOR_Y = 217; // top of the arena floor in level1 (art edge: 1 px below the tile midline)

/** Rows of the watch table: frame -> values, parsed from `run` text output. */
function vec(cell: string): [number, number] {
  const m = cell.match(/^Vector2\(([-\d.e]+), ([-\d.e]+)\)$/);
  if (!m) throw new Error(`not a Vector2: ${cell}`);
  return [Number(m[1]), Number(m[2])];
}

function rows(out: string): Map<number, string> {
  const lines = out.trim().split("\n");
  const start = lines.findIndex((l) => l.startsWith("frame "));
  const map = new Map<number, string>();
  for (const line of lines.slice(start + 1)) {
    const m = line.match(/^(\d+)\s+(.*)$/);
    if (!m) break;
    map.set(Number(m[1]), m[2].trim());
  }
  return map;
}

function pngSize(bytes: Uint8Array): [number, number] {
  const v = new DataView(bytes.buffer, bytes.byteOffset);
  return [v.getUint32(16), v.getUint32(20)];
}

async function clean(dir: string): Promise<void> {
  assertEquals((await must("git", ["status", "--porcelain"], dir)).trim(), "", "run modified the project");
}

Deno.test("input spec parser", () => {
  assertEquals(parseInputSpec("0-59:move_right 20:jump 60-119:move_right+run"), [
    { from: 0, to: 59, action: "move_right" },
    { from: 20, to: 20, action: "jump" },
    { from: 60, to: 119, action: "move_right" },
    { from: 60, to: 119, action: "run" },
  ]);
  for (const bad of ["0-:x", "move_right", "5-2:jump", "1:jump+", "a-b:jump"]) {
    let threw = false;
    try {
      parseInputSpec(bad);
    } catch (e) {
      threw = e instanceof UsageError;
    }
    assert(threw, `expected UsageError for ${bad}`);
  }
});

Deno.test("test output parser keeps failures", () => {
  const r = parseTestOutput(
    "Godot Engine v4\nok   test_a\nFAIL test_b\nWARNING: noise\ntest_b: player should move\n1 failure(s)\n",
  );
  assert(r.finished, "finished");
  assertEquals(r.results.map((t) => [t.name, t.ok]), [["test_a", true], ["test_b", false]]);
  assertEquals(r.failures, ["test_b: player should move"]);
  assert(!parseTestOutput("ok   test_a\n").finished, "crash = not finished");
});

Deno.test("run: player settles on the floor, moves with input, stop_when ends early", () =>
  withCopy(async (dir) => {
    const settle = await ok(dir, "run", "level1.tscn", "--frames", "90", "--watch", "Player:global_position", "--every", "30");
    assertEquals(settle.split("\n")[0], "OK frames=90 stopped_by=frames");
    const samples = rows(settle);
    assertEquals([...samples.keys()], [0, 30, 60, 89], settle);
    const [, y] = vec(samples.get(89)!);
    assert(Math.abs(y - FLOOR_Y) < 1, `player should settle at y≈${FLOOR_Y}:\n${settle}`);

    const moved = await ok(
      dir, "run", "level1.tscn", "--frames", "61", "--watch", "Player:global_position",
      "--every", "60", "--input", "0-59:move_right+run",
    );
    const m = rows(moved);
    const dx = vec(m.get(60)!)[0] - vec(m.get(0)!)[0];
    assert(dx > 100, `player should move > 100 px right by frame 60, moved ${dx}:\n${moved}`);

    const stopped = await ok(dir, "run", "level1.tscn", "--frames", "600", "--stop-when", "Player.health < 5", "--watch", "Player:health");
    const head = stopped.split("\n")[0].match(/^OK frames=(\d+) stopped_by=stop_when$/);
    assert(head && Number(head[1]) < 600, `drone should hit the player before 600 frames:\n${stopped}`);
    const last = [...rows(stopped).values()].at(-1);
    assertEquals(last, "4", stopped);

    const evals = await ok(dir, "run", "level1.tscn", "--frames", "10", "--eval", "5:Player.max_health * 2", "--eval", "5:bogus(", "--watch", "Nope:x");
    assert(/^eval frame=5 expr="Player\.max_health \* 2" value=10$/m.test(evals), evals);
    assert(/^eval frame=5 expr=bogus\( error=/m.test(evals), evals);
    assert(/^0\s+<missing>$/m.test(evals), evals);
    await clean(dir);
  }));

Deno.test("shot: 1152x648 PNG, identical across runs (--fixed-fps is deterministic)", () =>
  withCopy(async (dir) => {
    const tmp = await Deno.makeTempDir({ prefix: "gdctl-shot-test-" });
    try {
      const a = (await ok(dir, "shot", "level1.tscn")).trim().match(/^OK path=(.+)$/)?.[1];
      assert(a && !a.startsWith(dir), `shot should default to the OS temp dir: ${a}`);
      const b = `${tmp}/b.png`;
      assertEquals((await ok(dir, "shot", "level1.tscn", "--out", b)).trim(), `OK path=${b}`);
      assertEquals(pngSize(await Deno.readFile(a)), [1152, 648]);
      const cmp = await exec("agentsprite", ["image", "compare", a, b, "--exit-code"], dir);
      assert(cmp.code === 0 && cmp.stdout.includes("identical=true"), `shots differ:\n${cmp.stdout}${cmp.stderr}`);
      await Deno.remove(a.replace(/\/[^/]*$/, ""), { recursive: true });

      const run = await ok(dir, "run", "level1.tscn", "--frames", "20", "--shot", "0,10", "--debug-collisions", "--out", `${tmp}/run`);
      assert(new RegExp(`^shot frame=10 path=${tmp}/run/frame-00010\\.png$`, "m").test(run), run);
      await Deno.stat(`${tmp}/run/frame-00000.png`);
    } finally {
      await Deno.remove(tmp, { recursive: true });
    }
    await clean(dir);
  }));

Deno.test("run errors: unknown action/scene exit 1, malformed spec exits 2", () =>
  withCopy(async (dir) => {
    for (const [args, code] of [
      [["run", "level1.tscn", "--frames", "5", "--input", "0-3:fly"], "unknown-action"],
      [["run", "nope.tscn"], "unknown-scene"],
      [["shot", "nope.tscn"], "unknown-scene"],
    ] as [string[], string][]) {
      const r = await gdctl(dir, ...args);
      assertEquals(r.code, 1, `${args.join(" ")}: ${r.stderr}`);
      assert(r.stderr.startsWith(`ERR ${code} `), `${args.join(" ")}: ${r.stderr}`);
    }
    for (const args of [["run", "level1.tscn", "--input", "0-:move_right"], ["run", "level1.tscn", "--eval", "x"]]) {
      const r = await gdctl(dir, ...args);
      assertEquals(r.code, 2, `${args.join(" ")}: ${r.stderr}`);
      assert(r.stderr.startsWith("ERR usage "), r.stderr);
    }
    await clean(dir);
  }));

Deno.test("gdctl test reports the gameplay suite", () =>
  withCopy(async (dir) => {
    const out = await ok(dir, "test");
    assertEquals(out.split("\n")[0], "OK passed=7 failed=0", out);
    assert(/^ok {3}test_player_lands_on_floor$/m.test(out), out);
    await clean(dir);
  }));
