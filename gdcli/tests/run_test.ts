// gdcli-run tests: `run`, `shot`, `test` against a temp copy of the project.
//
//   deno test -A gdcli/tests/run_test.ts

import { judgeSuite, parseInputSpec, parseSolid, parseTestOutput, suiteArgs, suiteLines } from "../commands/run.ts";
import { UsageError } from "../output.ts";
import { assert, assertEquals, exec, gdcli, must, ok, withCopy } from "./helpers.ts";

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
    const tmp = await Deno.makeTempDir({ prefix: "gdcli-shot-test-" });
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
      const r = await gdcli(dir, ...args);
      assertEquals(r.code, 1, `${args.join(" ")}: ${r.stderr}`);
      assert(r.stderr.startsWith(`ERR ${code} `), `${args.join(" ")}: ${r.stderr}`);
    }
    for (const args of [["run", "level1.tscn", "--input", "0-:move_right"], ["run", "level1.tscn", "--eval", "x"]]) {
      const r = await gdcli(dir, ...args);
      assertEquals(r.code, 2, `${args.join(" ")}: ${r.stderr}`);
      assert(r.stderr.startsWith("ERR usage "), r.stderr);
    }
    await clean(dir);
  }));

// tests/runtime_solid.tscn: tiles on the "world" layer (1); `_ready` adds a StaticBody2D on
// "gates" (layer 5) over cells (2..3, 1..2) and half of (5, 1), and an Area2D over (6, 1).
const SOLID_SCENE = "tests/runtime_solid.tscn";
const TILES_ONLY = ["#......+", "........", "........", "########"];
const GATES_ONLY = ["........", "..##.+..", "..##....", "........"];

/** The grid rows of `run --solid` output, after its `solid origin=...` header. */
function solidRows(out: string): { header: string; rows: string[]; counts: string } {
  const lines = out.trimEnd().split("\n");
  const start = lines.findIndex((l) => l.startsWith("solid origin="));
  assert(start >= 0, `no solid header:\n${out}`);
  const end = lines.findIndex((l, i) => i > start && l.startsWith("solid full="));
  return { header: lines[start], rows: lines.slice(start + 1, end), counts: lines[end] };
}

Deno.test("--solid / --mask parser", () => {
  assertEquals(parseSolid("Level/Tiles", undefined), { node: "Level/Tiles", mask: [] });
  assertEquals(parseSolid("Tiles@-2,3,10,4", "1, walls"), { node: "Tiles", mask: ["1", "walls"], rect: [-2, 3, 10, 4] });
  for (const [spec, mask] of [["@0,0,1,1", undefined], ["Tiles@0,0", undefined], ["Tiles@0,0,0,1", undefined], ["Tiles", "1,,2"]]) {
    let threw = false;
    try {
      parseSolid(spec!, mask);
    } catch (e) {
      threw = e instanceof UsageError;
    }
    assert(threw, `expected UsageError for ${spec} ${mask}`);
  }
});

Deno.test("run --solid: bodies added in _ready show; tilemap solid doesn't see them; --mask filters", () =>
  withCopy(async (dir) => {
    const run = (...extra: string[]) => ok(dir, "run", SOLID_SCENE, "--frames", "1", ...extra);

    const all = solidRows(await run("--solid", "TileMapLayer"));
    assertEquals(all.header, "solid origin=0,0 size=8x4 mask=all");
    // The sensor Area2D over (6, 1) doesn't block, so that cell stays '.'.
    assertEquals(all.rows, ["#......+", "..##.+..", "..##....", "########"]);
    assertEquals(all.counts, "solid full=13 partial=2 none=17");

    const editor = (await ok(dir, "tilemap", "solid", `${SOLID_SCENE}:TileMapLayer`)).trimEnd().split("\n");
    assertEquals(editor.slice(2), TILES_ONLY, "tilemap solid reads the TileSet only");

    assertEquals(solidRows(await run("--solid", "TileMapLayer", "--mask", "5")).rows, GATES_ONLY);
    const named = solidRows(await run("--solid", "TileMapLayer", "--mask", "gates"));
    assertEquals([named.header, named.rows], ["solid origin=0,0 size=8x4 mask=5", GATES_ONLY]);
    assertEquals(solidRows(await run("--solid", "TileMapLayer", "--mask", "world")).rows, TILES_ONLY);
    assertEquals(solidRows(await run("--solid", "TileMapLayer", "--mask", "player,enemies")).rows, ["........", "........", "........", "........"]);

    const sub = solidRows(await run("--solid", "TileMapLayer@1,1,3,3", "--mask", "world,gates"));
    assertEquals([sub.header, sub.rows], ["solid origin=1,1 size=3x3 mask=1,5", [".##", ".##", "###"]]);

    const json = JSON.parse(await run("--solid", "TileMapLayer", "--mask", "gates", "--json"));
    assertEquals([json.frames_run, json.solid.rect, json.solid.mask], [1, [0, 0, 8, 4], "5"]);
    assertEquals(json.solid.cells.length, 32);
    assertEquals(json.solid.cells.find((c: { cell: number[] }) => `${c.cell}` === "5,1"), { cell: [5, 1], solid: "partial" });
    assertEquals(json.solid.cells.find((c: { cell: number[] }) => `${c.cell}` === "2,2"), { cell: [2, 2], solid: "full" });
    await clean(dir);
  }));

Deno.test("run --solid errors", () =>
  withCopy(async (dir) => {
    for (const [args, code] of [
      [["--solid", "Nope"], "unknown-node"],
      [["--solid", "Gate"], "not-a-tilemap"],
      [["--solid", "TileMapLayer", "--mask", "walls"], "unknown-layer"],
      [["--solid", "TileMapLayer", "--mask", "33"], "unknown-layer"],
      [["--solid", "TileMapLayer@0,0,201,1"], "region-too-large"],
    ] as [string[], string][]) {
      const r = await gdcli(dir, "run", SOLID_SCENE, "--frames", "1", ...args);
      assertEquals(r.code, 1, `${args.join(" ")}: ${r.stderr}`);
      assert(r.stderr.startsWith(`ERR ${code} `), `${args.join(" ")}: ${r.stderr}`);
    }
    const r = await gdcli(dir, "run", SOLID_SCENE, "--mask", "1");
    assertEquals(r.code, 2, r.stderr);
    await clean(dir);
  }));

Deno.test("gdcli test with no gdcli.json runs the fixture's suite as `default`", () =>
  withCopy(async (dir) => {
    const out = await ok(dir, "test");
    const lines = out.split("\n");
    assertEquals(lines.slice(0, 2), ["OK suites=1 passed=1 failed=0", "suite default ok passed=7 failed=0"], out);
    assert(/^ok {3}test_player_lands_on_floor$/m.test(out), out);
    await clean(dir);
  }));

// Suites written into the test copy (not the fixture): `lines.gd` prints `ok` / `FAIL`
// lines, `plain.gd` (and the scene `plain.tscn`) only exits with `--code=N`.
const SUITE_FILES: Record<string, string> = {
  "tests/lines.gd": `extends SceneTree

func _initialize() -> void:
	var args := OS.get_cmdline_user_args()
	print("ok   test_a")
	if "--crash" in args:
		quit(1)
		return
	if "--fail" in args:
		print("FAIL test_b")
		printerr("test_b: broke")
		print("1 failure(s)")
	else:
		print("ok   test_b")
		print("0 failure(s)")
	quit(0)
`,
  "tests/plain.gd": `extends SceneTree

func _initialize() -> void:
	print("plain suite: say=%s" % OS.get_environment("PLAIN_SAY"))
	if "--hang" in OS.get_cmdline_user_args():
		return
	var code := 0
	for a in OS.get_cmdline_user_args():
		if a.begins_with("--code="):
			code = int(a.trim_prefix("--code="))
	print("plain suite: exiting %d" % code)
	quit(code)
`,
  "tests/plain_node.gd": `extends Node

func _ready() -> void:
	var code := 0
	for a in OS.get_cmdline_user_args():
		if a.begins_with("--code="):
			code = int(a.trim_prefix("--code="))
	print("plain scene: exiting %d" % code)
	get_tree().quit(code)
`,
  "tests/plain.tscn": `[gd_scene load_steps=2 format=3]

[ext_resource type="Script" path="res://tests/plain_node.gd" id="1"]

[node name="Plain" type="Node"]
script = ExtResource("1")
`,
};

async function writeSuites(dir: string, tests: Record<string, unknown>): Promise<void> {
  for (const [path, text] of Object.entries(SUITE_FILES)) await Deno.writeTextFile(`${dir}/${path}`, text);
  await Deno.writeTextFile(`${dir}/gdcli.json`, JSON.stringify({ tests }, null, 2));
}

Deno.test("gdcli test runs gdcli.json's suites: all in order, named ones, unknown", () =>
  withCopy(async (dir) => {
    await writeSuites(dir, {
      gameplay: { script: "res://tests/run_tests.gd" },
      plain: { script: "tests/plain.gd", args: ["--code=0"], env: { PLAIN_SAY: "hello" } },
      scene: { scene: "res://tests/plain.tscn", args: ["--code=0"], timeout: 60 },
    });
    const all = await ok(dir, "test");
    const heads = all.split("\n").filter((l) => l.startsWith("suite ") || l.startsWith("OK"));
    assertEquals(heads, [
      "OK suites=3 passed=3 failed=0",
      "suite gameplay ok passed=7 failed=0",
      "suite plain ok",
      "suite scene ok",
    ], all);
    assert(/^ok {3}test_player_runs$/m.test(all), all);

    const named = await ok(dir, "test", "scene", "plain");
    assertEquals(named.trim().split("\n"), ["OK suites=2 passed=2 failed=0", "suite scene ok", "suite plain ok"], named);

    const unknown = await gdcli(dir, "test", "plain", "nope");
    assertEquals(unknown.code, 2, unknown.stderr);
    assertEquals(unknown.stderr.trim(), "ERR unknown-suite nope (suites: gameplay, plain, scene)");
    assertEquals(unknown.stdout, "");
  }));

Deno.test("gdcli test fails a suite on its exit code, a FAIL line, a crash, a timeout", () =>
  withCopy(async (dir) => {
    await writeSuites(dir, {
      "plain-fails": { script: "res://tests/plain.gd", args: ["--code=3"], env: { PLAIN_SAY: "hi there" } },
      "fail-line": { script: "res://tests/lines.gd", args: ["--fail"] },
      crash: { script: "res://tests/lines.gd", args: ["--crash"] },
      slow: { script: "res://tests/plain.gd", args: ["--hang"], timeout: 3 },
      lines: { script: "res://tests/lines.gd" },
    });
    const passing = await ok(dir, "test", "lines");
    assertEquals(passing.split("\n").slice(0, 4), [
      "OK suites=1 passed=1 failed=0",
      "suite lines ok passed=2 failed=0",
      "ok   test_a",
      "ok   test_b",
    ], passing);

    const r = await gdcli(dir, "test", "plain-fails", "fail-line", "crash", "slow", "lines");
    assertEquals(r.code, 1, r.stdout + r.stderr);
    assertEquals(r.stderr.trim(), "ERR test-failures suites=5 failed=4");
    const out = r.stdout;
    const block = (name: string) => {
      const lines = out.split("\n");
      const at = lines.findIndex((l) => l.startsWith(`suite ${name} `));
      const end = lines.findIndex((l, i) => i > at && l.startsWith("suite "));
      return lines.slice(at, end < 0 ? undefined : end);
    };
    const plain = block("plain-fails");
    assertEquals(plain[0], "suite plain-fails FAIL", out);
    assert(plain.includes("plain suite: say=hi there") && plain.includes("plain suite: exiting 3"), out);
    assert(plain.length <= 21, `the tail is at most 20 lines:\n${out}`);
    assertEquals(block("fail-line"), ["suite fail-line FAIL passed=1 failed=1", "ok   test_a", "FAIL test_b", "test_b: broke"], out);
    const crash = block("crash");
    assertEquals(crash.slice(0, 2), ["suite crash FAIL crashed passed=1 failed=0", "ok   test_a"], out);
    assert(crash.length > 2, `a crash shows the tail:\n${out}`);
    assertEquals(block("slow")[0], "suite slow FAIL timed-out", out);
    assertEquals(block("lines")[0], "suite lines ok passed=2 failed=0", out);

    const j = await gdcli(dir, "test", "fail-line", "plain-fails", "--json");
    assertEquals(j.code, 1, j.stderr);
    const suites = JSON.parse(j.stdout).suites;
    assertEquals(suites.map((s: { name: string; ok: boolean }) => [s.name, s.ok]), [["fail-line", false], ["plain-fails", false]]);
    assertEquals([suites[0].passed, suites[0].failed, suites[0].failures], [1, 1, ["test_b: broke"]]);
    assertEquals(suites[0].tail, undefined);
    assert(suites[1].passed === undefined && suites[1].results.length === 0 && suites[1].tail.length > 0, j.stdout);
  }));

Deno.test("gdcli test refuses a bad gdcli.json", () =>
  withCopy(async (dir) => {
    for (const [text, what] of [
      ["{ not json", "not JSON"],
      [`{"tests": {}, "extra": 1}`, `unknown key "extra"`],
      [`{"tests": {"a": {"script": "res://x.gd", "scene": "res://x.tscn"}}}`, "exactly one"],
      [`{"tests": {"a": {"args": []}}}`, "exactly one"],
      [`{"tests": {"a": {"script": "res://x.gd", "timout": 5}}}`, `unknown key "timout"`],
      [`{"tests": {"A b": {"script": "res://x.gd"}}}`, "[a-z0-9-]+"],
      [`{"tests": {"a": {"script": "res://x.gd", "args": "--x"}}}`, `"args"`],
      [`{"tests": {"a": {"script": "res://x.gd", "realtime": "yes"}}}`, `"realtime"`],
    ]) {
      await Deno.writeTextFile(`${dir}/gdcli.json`, text);
      const r = await gdcli(dir, "test");
      assertEquals(r.code, 1, `${text}: ${r.stdout}${r.stderr}`);
      assert(r.stderr.startsWith("ERR bad-config gdcli.json: ") && r.stderr.includes(what), `${text}: ${r.stderr}`);
    }
  }));

Deno.test("suite command lines", () => {
  const base = { args: [], env: {}, timeout: 360, rendered: false, realtime: false };
  assertEquals(suiteArgs("/p", { ...base, name: "a", script: "tests/t.gd" }), [
    "--headless", "--fixed-fps", "60", "--path", "/p", "-s", "res://tests/t.gd",
  ]);
  assertEquals(suiteArgs("/p", { ...base, name: "a", scene: "res://m.tscn", args: ["--x=1"], realtime: true }), [
    "--headless", "--path", "/p", "res://m.tscn", "--", "--x=1",
  ]);
  assertEquals(suiteArgs("/p", { ...base, name: "a", scene: "m.tscn", rendered: true }).slice(0, 5), [
    "--rendering-driver", "opengl3", "--audio-driver", "Dummy", "--fixed-fps",
  ]);
});

Deno.test("suite verdicts from lines and exit codes", () => {
  assert(judgeSuite("a", "noise\n", 0).ok, "no lines, exit 0 passes");
  const failedExit = judgeSuite("a", "x\ny\n", 2);
  assert(!failedExit.ok && failedExit.tail?.join() === "x,y", JSON.stringify(failedExit));
  const failLine = judgeSuite("a", "ok   t1\nFAIL t2\n", 0);
  assert(!failLine.ok && failLine.failed === 1 && !failLine.error && !failLine.tail, JSON.stringify(failLine));
  assertEquals(judgeSuite("a", "ok   t1\n", 1).error, "crashed");
  assertEquals(judgeSuite("a", "ok   t1\n1 failure(s)\n", 1).error, undefined);
  assertEquals(judgeSuite("a", "", 0, true).error, "timed-out");
  assertEquals(suiteLines(judgeSuite("a", "ok   t1\n0 failure(s)\n", 0)), ["suite a ok passed=1 failed=0", "ok   t1"]);
});
