// gdcli-addon tests: `addon install / sync / status`, the bridge version check, group help.
//
//   deno test -A gdcli/tests/addon_test.ts

import { BRIDGE_VERSION } from "../bridge.ts";
import { enablePlugin } from "../commands/addon.ts";
import { ADDON, assert, assertEquals, gdcli, must, ok, withCopy } from "./helpers.ts";

const CFG = '"res://addons/agent_bridge/plugin.cfg"';

Deno.test("BRIDGE_VERSION matches the addon's version.gd and plugin.cfg", () => {
  const gd = Deno.readTextFileSync(`${ADDON}/version.gd`);
  assertEquals(Number(gd.match(/^const BRIDGE_VERSION := (\d+)$/m)?.[1]), BRIDGE_VERSION, gd);
  const cfg = Deno.readTextFileSync(`${ADDON}/plugin.cfg`);
  assertEquals(cfg.match(/^version="(.*)"$/m)?.[1], String(BRIDGE_VERSION), cfg);
});

Deno.test("enablePlugin edits only the editor_plugins entry", () => {
  const base = "config_version=5\n\n[application]\n\nconfig/name=\"X\"\n";
  assertEquals(
    enablePlugin(base).text,
    `${base}\n[editor_plugins]\n\nenabled=PackedStringArray(${CFG})\n`,
  );
  const other = `${base}\n[editor_plugins]\n\nenabled=PackedStringArray("res://addons/x/plugin.cfg")\n\n[input]\n`;
  assertEquals(
    enablePlugin(other).text,
    other.replace('"res://addons/x/plugin.cfg"', `"res://addons/x/plugin.cfg", ${CFG}`),
  );
  const empty = `${base}\n[editor_plugins]\n\nenabled=PackedStringArray()\n`;
  assertEquals(enablePlugin(empty).text, empty.replace("()", `(${CFG})`));
  const noKey = `${base}\n[editor_plugins]\n\n[input]\n`;
  assertEquals(
    enablePlugin(noKey).text,
    noKey.replace("[editor_plugins]\n\n", `[editor_plugins]\n\nenabled=PackedStringArray(${CFG})\n`),
  );
  const done = enablePlugin(enablePlugin(base).text);
  assertEquals(done.changed, false);
});

Deno.test("addon install copies and enables the plugin; project info then works", () =>
  withCopy(async (dir) => {
    await must("rm", ["-rf", "addons"], dir);
    const godot = Deno.readTextFileSync(`${dir}/project.godot`);
    const without = godot.replace(/\[editor_plugins\]\n\nenabled=.*\n\n/, "");
    assert(without !== godot, "fixture should enable the plugin");
    Deno.writeTextFileSync(`${dir}/project.godot`, without);

    const out = await ok(dir, "addon", "install");
    assertEquals(out.trim(), `OK installed=res://addons/agent_bridge version=${BRIDGE_VERSION} enabled=true`);
    assertEquals(Deno.readTextFileSync(`${dir}/project.godot`), enablePlugin(without).text);
    assert((await ok(dir, "project", "info")).includes("plugin res://addons/agent_bridge/plugin.cfg"), "plugin");
    assertEquals((await ok(dir, "addon", "status")).trim(), `OK version=${BRIDGE_VERSION} gdcli=${BRIDGE_VERSION} current=true`);

    const again = await gdcli(dir, "addon", "install");
    assertEquals(again.code, 1);
    assert(again.stderr.startsWith("ERR addon-exists "), again.stderr);
  }));

Deno.test("addon status reports drift and exits 1; addon sync restores it and keeps .uid files", () =>
  withCopy(async (dir) => {
    const a = `${dir}/addons/agent_bridge`;
    Deno.writeTextFileSync(`${a}/dispatcher.gd`, "# edited\n", { append: true });
    Deno.writeTextFileSync(`${a}/stray.gd`, "extends Node\n");
    Deno.removeSync(`${a}/commands/tilemap.gd`);
    const uid = "uid://projectown\n";
    Deno.writeTextFileSync(`${a}/plugin.gd.uid`, uid);

    const lines = [
      "added res://addons/agent_bridge/commands/tilemap.gd",
      "changed res://addons/agent_bridge/dispatcher.gd",
      "removed res://addons/agent_bridge/stray.gd",
    ];
    const status = await gdcli(dir, "addon", "status");
    assertEquals(status.code, 1, status.stderr);
    assertEquals(status.stdout.trim().split("\n"), [
      `OK version=${BRIDGE_VERSION} gdcli=${BRIDGE_VERSION} current=false`,
      ...lines,
    ]);

    const sync = await ok(dir, "addon", "sync");
    assertEquals(sync.trim().split("\n"), [`OK version=${BRIDGE_VERSION}->${BRIDGE_VERSION} changed=3`, ...lines]);
    assertEquals(Deno.readTextFileSync(`${a}/plugin.gd.uid`), uid);
    assertEquals(await ok(dir, "addon", "status"), `OK version=${BRIDGE_VERSION} gdcli=${BRIDGE_VERSION} current=true\n`);
    const changed = await must("git", ["status", "--porcelain"], dir);
    assertEquals(changed.trim(), "M addons/agent_bridge/plugin.gd.uid");
  }));

Deno.test("a stale addon fails editor and runner commands with addon-outdated", () =>
  withCopy(async (dir) => {
    const gd = `${dir}/addons/agent_bridge/version.gd`;
    Deno.writeTextFileSync(gd, Deno.readTextFileSync(gd).replace(/BRIDGE_VERSION := \d+/, "BRIDGE_VERSION := 0"));
    const want = `ERR addon-outdated project addon is v0, gdcli is v${BRIDGE_VERSION}; run: gdcli addon sync`;
    for (const args of [["project", "info"], ["run", "level1.tscn", "--frames", "2"]]) {
      const r = await gdcli(dir, ...args);
      assertEquals([r.code, r.stdout, r.stderr.trim()], [1, "", want], args.join(" "));
    }
    const sync = await ok(dir, "addon", "sync");
    assert(sync.startsWith(`OK version=0->${BRIDGE_VERSION} changed=1\n`), sync);
    await ok(dir, "project", "info");
  }));

Deno.test("group help lists only that group", async () => {
  const help = await gdcli(".", "addon", "--help");
  assertEquals(help.code, 0);
  const lines = help.stdout.trim().split("\n");
  assertEquals(lines[0], "usage: gdcli addon <command> [args] [--json] [--limit N]");
  const commands = lines.filter((l) => /^ {2}\S/.test(l)).map((l) => l.trim());
  assertEquals(commands, ["addon install", "addon sync", "addon status"]);
  const bare = await gdcli(".", "tilemap");
  assertEquals(bare.code, 2);
  assert(bare.stderr.startsWith("usage: gdcli tilemap <command>"), bare.stderr);
  assert(!bare.stderr.includes("scene tree"), bare.stderr);
});
