// gdcli-core tests: each test copies the project (including .godot/, so no re-import)
// to a temp dir, makes it a git repo, and runs the real CLI against the copy.
//
//   deno test -A gdcli/tests/

import { BRIDGE_VERSION, GODOT } from "../bridge.ts";
import { GDCLI_VERSION } from "../version.ts";
import { assert, assertEquals, exec, gdcli, must, ok, withCopy } from "./helpers.ts";

// First-save normalization: the editor adds unique_id= to nodes and uid= to ext_resources
// (the latter once the referenced file has a uid, e.g. player.tscn after `sprite build`).
const stripIds = (s: string) => s.replace(/ unique_id=\d+/g, "").replace(/ uid="uid:\/\/[a-z0-9]+"/g, "");

Deno.test("--version prints the CLI and bridge versions, without a project", async () => {
  const dir = await Deno.makeTempDir({ prefix: "gdcli-test-" });
  try {
    const r = await gdcli(dir, "--version");
    assertEquals(r.code, 0, r.stderr);
    assertEquals(r.stdout, `gdcli ${GDCLI_VERSION} bridge=${BRIDGE_VERSION}\n`);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("project inputs lists the game's actions with their keys", () =>
  withCopy(async (dir) => {
    const out = await ok(dir, "project", "inputs");
    const lines = out.trim().split("\n");
    assertEquals(lines[0], "OK actions=4");
    for (const [action, key] of [["move_left", "Key A"], ["move_right", "Key D"], ["jump", "Key Space"], ["run", "Key Shift"]]) {
      const line = lines.find((l) => l.startsWith(`${action} `));
      assert(line, `missing ${action}:\n${out}`);
      assert(line.includes(key) && line.includes("deadzone=0.2"), `bad ${action} line: ${line}`);
    }
    const layers = JSON.parse(await ok(dir, "project", "layers", "--json"));
    assertEquals([layers[1].layer, layers[1].name, layers[1].bit], [2, "player", 2]);
  }));

Deno.test("scene tree shows the authored scene; --limit truncates", () =>
  withCopy(async (dir) => {
    const out = await ok(dir, "scene", "tree", "level1.tscn");
    assert(/^ {2}Player\s+<player\/player\.tscn>\s+position=Vector2\(-420, 200\)$/m.test(out), out);
    const resolved = await ok(dir, "scene", "tree", "res://level1.tscn", "--resolved", "--limit", "2");
    const lines = resolved.trim().split("\n");
    assertEquals(lines.length, 4, resolved);
    assert(/^\.\.\. \d+ more \(--limit\)$/.test(lines[3]), resolved);
  }));

Deno.test("scene set changes exactly that line (apart from normalization)", () =>
  withCopy(async (dir) => {
    const out = await ok(dir, "scene", "set", "level1.tscn", "Drone", "position=Vector2(1, 2)");
    assertEquals(out.trim().split("\n"), ["OK set=1", "position=Vector2(1, 2)"]);
    const diff = await must("git", ["diff", "--no-color", "-U0", "--", "level1.tscn"], dir);
    const body = diff.split("\n").filter((l) => /^[-+](?![-+]{2} )/.test(l));
    const removed = body.filter((l) => l.startsWith("-")).map((l) => stripIds(l.slice(1)));
    const added = body.filter((l) => l.startsWith("+")).map((l) => stripIds(l.slice(1)));
    const changedRemoved = removed.filter((l) => !added.includes(l));
    const changedAdded = added.filter((l) => !removed.includes(l));
    assertEquals(changedRemoved, ["position = Vector2(-120, 40)"], diff);
    assertEquals(changedAdded, ["position = Vector2(1, 2)"], diff);
    const status = await must("git", ["status", "--porcelain"], dir);
    assertEquals(status.trim(), "M level1.tscn");
  }));

Deno.test("a value printed by scene get is accepted unchanged by scene set", () =>
  withCopy(async (dir) => {
    const got = (await ok(dir, "scene", "get", "level1.tscn", "Drone", "terrain")).trim().split("\n");
    assertEquals(got, ["OK node=Drone props=1", 'terrain=NodePath("../TileMapLayer")']);
    const set = await ok(dir, "scene", "set", "level1.tscn", "Drone", got[1]);
    assertEquals(set.trim().split("\n")[1], got[1]);
    const pos = (await ok(dir, "scene", "get", "level1.tscn", "Player", "position")).trim().split("\n")[1];
    const set2 = await ok(dir, "scene", "set", "level1.tscn", "Player", pos);
    assertEquals(set2.trim().split("\n")[1], pos);
  }));

Deno.test("scene add + scene remove restore the file byte-for-byte", () =>
  withCopy(async (dir) => {
    // First save normalizes the file (unique_id=...); compare against that.
    await ok(dir, "scene", "set", "level1.tscn", "Drone", "position=Vector2(-120, 40)");
    const before = await Deno.readFile(`${dir}/level1.tscn`);
    const added = await ok(dir, "scene", "add", "level1.tscn", ".", "--name", "Marker", "--type", "Marker2D", "position=Vector2(5, 5)");
    assertEquals(added.trim().split("\n"), ["OK added=Marker", "position=Vector2(5, 5)"]);
    assertEquals((await ok(dir, "scene", "add", "level1.tscn", ".", "--name", "Drone2", "--instance", "enemies/drone.tscn")).trim(), "OK added=Drone2");
    const tree = await ok(dir, "scene", "tree", "level1.tscn");
    assert(/^ {2}Marker\s+Marker2D\s+position=Vector2\(5, 5\)$/m.test(tree), tree);
    assert(/^ {2}Drone2\s+<enemies\/drone\.tscn>$/m.test(tree), tree);
    assertEquals((await ok(dir, "scene", "remove", "level1.tscn", "Marker")).trim(), "OK removed=Marker");
    assertEquals((await ok(dir, "scene", "remove", "level1.tscn", "Drone2")).trim(), "OK removed=Drone2");
    const after = await Deno.readFile(`${dir}/level1.tscn`);
    assertEquals(new TextDecoder().decode(after), new TextDecoder().decode(before));
  }));

Deno.test("errors: exit 1 with code for bad node/property/value, exit 2 for bad flags", () =>
  withCopy(async (dir) => {
    const cases: [string[], string][] = [
      [["scene", "set", "level1.tscn", "Nope", "position=Vector2(1, 2)"], "unknown-node"],
      [["scene", "set", "level1.tscn", "Drone", "nope=1"], "unknown-property"],
      [["scene", "set", "level1.tscn", "Drone", "position=Vector2(1, "], "bad-value"],
      [["scene", "get", "level1.tscn", "Drone", "nope"], "unknown-property"],
    ];
    for (const [args, code] of cases) {
      const r = await gdcli(dir, ...args);
      assertEquals(r.code, 1, `${args.join(" ")}: ${r.stderr}`);
      assert(r.stderr.startsWith(`ERR ${code} `), `${args.join(" ")}: expected ERR ${code}, got:\n${r.stderr}`);
    }
    for (const args of [["scene", "tree", "level1.tscn", "--bogus"], ["scene", "frob"], ["scene", "get", "level1.tscn"]]) {
      const r = await gdcli(dir, ...args);
      assertEquals(r.code, 2, `${args.join(" ")}: ${r.stderr}`);
      assert(r.stderr.startsWith("ERR usage "), r.stderr);
    }
    assertEquals((await must("git", ["status", "--porcelain"], dir)).trim(), "");
  }));

Deno.test("check passes on the project and reports a broken script", () =>
  withCopy(async (dir) => {
    assert(/^OK checked=\d+ errors=0$/.test((await ok(dir, "check")).trim()), "check not clean");
    const path = `${dir}/enemies/bullet.gd`;
    const src = await Deno.readTextFile(path);
    const line = src.replace(/\n*$/, "").split("\n").length + 1;
    await Deno.writeTextFile(path, src.replace(/\n*$/, "\n") + "func broken(:\n\tpass\n");
    const r = await gdcli(dir, "check");
    assertEquals(r.code, 1, r.stdout + r.stderr);
    assert(r.stdout.includes(`error res://enemies/bullet.gd:${line}: `), r.stdout);
    assert(r.stderr.startsWith("ERR script-errors "), r.stderr);
  }));

Deno.test("check resolves autoload names and still reports real errors", () =>
  withCopy(async (dir) => {
    // ui/stats_label.gd names the Stats autoload (project.godot [autoload]).
    assertEquals((await ok(dir, "check", "ui/stats_label.gd", "autoload")).trim(), "OK checked=2 errors=0");
    const user = `${dir}/ui/stats_label.gd`;
    const src = await Deno.readTextFile(user);
    const line = src.replace(/\n*$/, "").split("\n").length + 1;
    await Deno.writeTextFile(user, src.replace(/\n*$/, "\n") + "var oops := Stats.hits_taken + missing_name\n");
    const autoload = `${dir}/autoload/stats.gd`;
    await Deno.writeTextFile(autoload, (await Deno.readTextFile(autoload)) + "func broken(:\n\tpass\n");
    const r = await gdcli(dir, "check");
    assertEquals(r.code, 1, r.stdout + r.stderr);
    const lines = r.stdout.trim().split("\n");
    assert(lines.some((l) => l.startsWith(`error res://ui/stats_label.gd:${line}: `) && l.includes("missing_name")), r.stdout);
    assert(lines.some((l) => l.startsWith("error res://autoload/stats.gd:")), r.stdout);
    assert(!r.stdout.includes("Identifier not found: Stats"), r.stdout);
    assert(/^ERR script-errors checked=\d+ errors=\d+$/.test(r.stderr.trim()), r.stderr);
  }));

Deno.test("opening the project normally runs no command and writes nothing", () =>
  withCopy(async (dir) => {
    const response = `${dir}/../gdcli-inert-response.json`;
    // GDCLI_RESPONSE alone must not trigger the bridge; only GDCLI_REQUEST does.
    const r = await exec(GODOT, ["--headless", "--editor", "--path", dir, "--quit-after", "60"], dir, {
      GDCLI_REQUEST: "",
      GDCLI_RESPONSE: response,
    });
    assertEquals(r.code, 0, r.stdout + r.stderr);
    let exists = true;
    try {
      await Deno.stat(response);
    } catch {
      exists = false;
    }
    assert(!exists, "bridge wrote a response without a request");
    assertEquals((await must("git", ["status", "--porcelain"], dir)).trim(), "");
  }));
