// gdctl-core tests: each test copies the project (including .godot/, so no re-import)
// to a temp dir, makes it a git repo, and runs the real CLI against the copy.
//
//   deno test -A tools/gdctl/tests/

import { GODOT } from "../bridge.ts";

const GDCTL_DIR = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const SHIM = `${GDCTL_DIR}/gdctl`;
const PROJECT = GDCTL_DIR.replace(/\/tools\/gdctl$/, "");
const SKIP = new Set([".git", "node_modules"]);

interface Run {
  code: number;
  stdout: string;
  stderr: string;
}

async function exec(cmd: string, args: string[], cwd: string, env: Record<string, string> = {}): Promise<Run> {
  const out = await new Deno.Command(cmd, { args, cwd, env, stdout: "piped", stderr: "piped" }).output();
  const dec = new TextDecoder();
  return { code: out.code, stdout: dec.decode(out.stdout), stderr: dec.decode(out.stderr) };
}

async function must(cmd: string, args: string[], cwd: string): Promise<string> {
  const r = await exec(cmd, args, cwd);
  if (r.code !== 0) throw new Error(`${cmd} ${args.join(" ")} failed:\n${r.stdout}${r.stderr}`);
  return r.stdout;
}

/** Copies the project to a temp dir and commits it as a baseline. */
async function withCopy(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = await Deno.makeTempDir({ prefix: "gdctl-test-" });
  try {
    const entries = [...Deno.readDirSync(PROJECT)].map((e) => e.name).filter((n) => !SKIP.has(n));
    await must("cp", ["-a", ...entries.map((n) => `${PROJECT}/${n}`), dir], PROJECT);
    await must("git", ["init", "-q"], dir);
    await must("git", ["add", "-A"], dir);
    await must("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "base"], dir);
    await fn(dir);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

const gdctl = (dir: string, ...args: string[]) => exec(SHIM, args, dir);

async function ok(dir: string, ...args: string[]): Promise<string> {
  const r = await gdctl(dir, ...args);
  if (r.code !== 0) throw new Error(`gdctl ${args.join(" ")} exited ${r.code}:\n${r.stdout}${r.stderr}`);
  if (!r.stdout.startsWith("OK") && !args.includes("--json")) throw new Error(`no OK line:\n${r.stdout}`);
  return r.stdout;
}

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

function assertEquals<T>(actual: T, expected: T, msg = ""): void {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${msg}\nexpected: ${e}\nactual:   ${a}`);
}

const stripIds = (s: string) => s.replace(/ unique_id=\d+/g, "");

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
      const r = await gdctl(dir, ...args);
      assertEquals(r.code, 1, `${args.join(" ")}: ${r.stderr}`);
      assert(r.stderr.startsWith(`ERR ${code} `), `${args.join(" ")}: expected ERR ${code}, got:\n${r.stderr}`);
    }
    for (const args of [["scene", "tree", "level1.tscn", "--bogus"], ["scene", "frob"], ["scene", "get", "level1.tscn"]]) {
      const r = await gdctl(dir, ...args);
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
    const r = await gdctl(dir, "check");
    assertEquals(r.code, 1, r.stdout + r.stderr);
    assert(r.stdout.includes(`error res://enemies/bullet.gd:${line}: `), r.stdout);
    assert(r.stderr.startsWith("ERR script-errors "), r.stderr);
  }));

Deno.test("opening the project normally runs no command and writes nothing", () =>
  withCopy(async (dir) => {
    const response = `${dir}/../gdctl-inert-response.json`;
    // GDCTL_RESPONSE alone must not trigger the bridge; only GDCTL_REQUEST does.
    const r = await exec(GODOT, ["--headless", "--editor", "--path", dir, "--quit-after", "60"], dir, {
      GDCTL_REQUEST: "",
      GDCTL_RESPONSE: response,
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
