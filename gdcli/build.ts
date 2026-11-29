// `deno task build`: compile gdcli, addon included, for every release target.
//
//   deno task build              all four targets, SHA256SUMS, and the release dir
//   deno task build --current    only this machine's target (a quick local check)
//
// Writes, under dist/gdcli/ (repo root), never committed:
//   <target>/gdcli     the binary (a devcontainer can mount this dir)
//   SHA256SUMS         `sha256sum -c` lines for <target>/gdcli
//   release/           what a GitHub release publishes: gdcli-<target>.gz, SHA256SUMS over
//                      those, install.sh, and gdcli-skill.zip (the skill, laid out for a
//                      claude.ai upload: godot-project-editing/SKILL.md) (full builds only)
// Cross-compiles from any host.

const TARGETS = [
  "x86_64-unknown-linux-gnu",
  "aarch64-unknown-linux-gnu",
  "x86_64-apple-darwin",
  "aarch64-apple-darwin",
];

const GDCLI_DIR = new URL(".", import.meta.url).pathname.replace(/\/$/, "");
const REPO = GDCLI_DIR.replace(/\/gdcli$/, "");
const DIST = `${REPO}/dist/gdcli`;

const current = Deno.args.includes("--current");
const targets = current ? [Deno.build.target] : TARGETS;
if (current && !TARGETS.includes(Deno.build.target)) {
  console.error(`ERR unsupported-platform ${Deno.build.target}`);
  Deno.exit(1);
}

async function sha256(path: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", await Deno.readFile(path));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

await Deno.remove(DIST, { recursive: true }).catch(() => {});
const sums: string[] = [];
for (const target of targets) {
  const out = `${DIST}/${target}/gdcli`;
  const { code } = await new Deno.Command(Deno.execPath(), {
    args: [
      "compile",
      "-A",
      "--quiet",
      "--include",
      "addon",
      "--target",
      target,
      "--output",
      out,
      "main.ts",
    ],
    cwd: GDCLI_DIR,
    stdout: "inherit",
    stderr: "inherit",
  }).output();
  if (code !== 0) {
    console.error(`ERR build-failed ${target}`);
    Deno.exit(1);
  }
  sums.push(`${await sha256(out)}  ${target}/gdcli`);
  console.log(`built ${out}`);
}
await Deno.writeTextFile(`${DIST}/SHA256SUMS`, sums.join("\n") + "\n");

if (!current) {
  // Gzipped: a third of the size, which is most of the install time in a cloud session.
  const release = `${DIST}/release`;
  await Deno.mkdir(release, { recursive: true });
  const relSums: string[] = [];
  for (const target of targets) {
    const name = `gdcli-${target}.gz`;
    const gz = new Response(
      (await Deno.open(`${DIST}/${target}/gdcli`)).readable.pipeThrough(
        new CompressionStream("gzip"),
      ),
    );
    await Deno.writeFile(`${release}/${name}`, new Uint8Array(await gz.arrayBuffer()));
    relSums.push(`${await sha256(`${release}/${name}`)}  ${name}`);
  }
  await Deno.writeTextFile(`${release}/SHA256SUMS`, relSums.join("\n") + "\n");
  await Deno.copyFile(`${REPO}/install.sh`, `${release}/install.sh`);
  const zip = await new Deno.Command("zip", {
    args: ["-qr", `${release}/gdcli-skill.zip`, "godot-project-editing"],
    cwd: `${REPO}/skills`,
  }).output();
  if (!zip.success) {
    console.error(
      `ERR build-failed gdcli-skill.zip (needs zip): ${new TextDecoder().decode(zip.stderr)}`,
    );
    Deno.exit(1);
  }
  console.log(`release ${release}`);
}
console.log(`OK targets=${targets.length} dir=${DIST}`);
