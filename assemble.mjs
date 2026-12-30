import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

// The same packaging step runs over the saved master during extraction
// and over the new HTML when a developer builds from the source package.
export function assemble(html, { cover, audio, bank }) {
  if (cover) {
    if (cover.length > 256 * 1024 || html.includes("genflick:cover")) {
      throw new Error("Expected one cover within the size limit");
    }
    const head = /<head[^>]*>/i.exec(html);
    if (!head) throw new Error("Missing document head");
    const at = head.index + head[0].length;
    const tag = '<meta name="genflick:cover" content="data:image/jpeg;base64,' + cover.toString("base64") + '">';
    html = html.slice(0, at) + tag + html.slice(at);
  }
  if (audio) {
    const at = html.search(/<script\b|<\/head\s*>|<body\b/i);
    if (at < 0 || !html.includes("gfSfx") || html.includes('data-audio="Genflick Seed Audio 1.5"')) {
      throw new Error("Expected an unassembled game with sound cues");
    }
    const tag = '<script data-audio="Genflick Seed Audio 1.5">(()=>{\n' + audio +
      "\nwindow.gfSfx=gameAudio(" + JSON.stringify(bank) + ");\n})();</script>";
    html = html.slice(0, at) + tag + html.slice(at);
  }
  if (Buffer.byteLength(html) > 5 * 1024 ** 2) throw new Error("Game exceeds the inline HTML limit");
  return html;
}

async function build() {
  process.chdir(dirname(fileURLToPath(import.meta.url)));
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length && args[0] !== "--verify")) throw new Error("Usage: node assemble.mjs [--verify]");
  const release = JSON.parse(await readFile("game.json", "utf8"));
  if (release.script) {
    await mkdir(dirname(release.entry), { recursive: true });
    const result = spawnSync(process.execPath, [release.script], {
      env: { PATH: process.env.PATH },
      stdio: "inherit",
      timeout: 120_000,
    });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error("Game build failed");
  }
  const html = await readFile(release.entry, "utf8");
  const cover = release.addCover ? await readFile("cover.jpg") : null;
  const audio = release.cues.length ? await readFile("effects/sound.js", "utf8") : null;
  const bank = {};
  for (const [cue, file] of release.cues) {
    bank[cue] = (await readFile("effects/" + file + ".mp3")).toString("base64");
  }
  const playable = assemble(html, { cover, audio, bank });
  const digest = createHash("sha256").update(playable).digest("hex");
  if (args[0] === "--verify" && digest !== release.playableSha256) {
    throw new Error("The rebuilt HTML differs from the recorded playable. SHA-256 " + digest);
  }
  await mkdir("out", { recursive: true });
  const temporary = "out/.game-" + process.pid;
  await writeFile(temporary, playable, { flag: "wx" });
  await rename(temporary, "out/index.html");
  console.log("out/index.html SHA-256 " + digest);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await build();
