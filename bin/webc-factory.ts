#!/usr/bin/env bun
// hono-aep-webc-factory — build-once compiler for no-build sites.
//   webc-factory build [--config webc.config.json]
//   webc-factory wrap <react|vue> <npm-pkg> --tag <x-tag> [--export Name]
//                     [--out src/wrappers/<tag>.tsx] [--build]
import { resolve } from "node:path";
import { buildComponents, loadConfig, type FactoryConfig } from "../src/build.ts";
import { inspectExport, isInstalled, wrapComponent } from "../src/wrap.ts";

const argv = process.argv.slice(2);
const command = argv[0];

function flag(name: string, fallback?: string): string | undefined {
  const index = argv.indexOf(`--${name}`);
  return index === -1 ? fallback : (argv[index + 1] ?? fallback);
}
const has = (name: string) => argv.includes(`--${name}`);

function usage(code = 0): never {
  console.log(`hono-aep-webc-factory

  build [--config webc.config.json]
      Compile every entry into <outDir>/<name>.gen.js

  wrap <react|vue> <npm-package> --tag <x-tag> [--export Name]
       [--out FILE] [--config FILE] [--build] [--compose]
      Generate a custom-element wrapper around a component you did not
      write, so a no-build page can use it as a plain HTML tag.

Docs: https://github.com/MahmoodKhalil57/hono-aep-webc-factory`);
  process.exit(code);
}

if (!command || has("help") || command === "help") usage();

if (command === "build") {
  const configPath = resolve(flag("config", "webc.config.json")!);
  const { config, dir } = await loadConfig(configPath);
  const results = await buildComponents(config, dir);
  for (const r of results) console.log(`${r.name}.gen.js\t${(r.bytes / 1024).toFixed(1)} KB\t(${r.engine})`);
  console.log(`\n${results.length} artifact(s) → ${config.outDir}`);
  console.log("Note: each artifact carries its own framework runtime — N react artifacts = N copies of React.");
} else if (command === "wrap") {
  const engine = argv[1] as "react" | "vue";
  const pkg = argv[2];
  const tag = flag("tag");
  if (!["react", "vue"].includes(engine) || !pkg || !tag) usage(1);

  const outFile = flag("out", `src/wrappers/${tag}.${engine === "react" ? "tsx" : "ts"}`)!;
  if (!(await isInstalled(pkg, process.cwd()))) {
    console.error(`✗ ${pkg} is not installed here — the wrapper BUNDLES it, so install it first:\n\n    bun add ${pkg}\n`);
    process.exit(1);
  }

  // Look before generating: a headless/compound export needs a compose
  // scaffold, and emitting a direct mount for it would produce code that
  // builds fine and throws at runtime.
  const shape = await inspectExport(pkg, flag("export"));
  let compose = has("compose");
  let parts: string[] = [];
  if (shape.kind === "compound") {
    parts = shape.parts;
    if (!compose) {
      console.log(`ℹ ${pkg} exports a namespace of parts (${parts.join(", ")}) — headless library.`);
      console.log("  Emitting a compose scaffold instead of a direct mount; the markup is yours to write.\n");
      compose = true;
    }
  } else if (shape.kind === "missing") {
    console.error(`✗ ${pkg} has no ${flag("export") ? `export "${flag("export")}"` : "default export"}`);
    process.exit(1);
  } else if (shape.kind === "unknown") {
    console.log(`ℹ could not inspect ${pkg} (${shape.reason}) — generating the direct mount; verify it renders.`);
  }

  const written = await wrapComponent({ engine, pkg, tag, exportName: flag("export"), outFile, compose, parts });
  console.log(`${compose ? "scaffold" : "wrapper"} → ${written}`);

  if (has("build")) {
    const configPath = resolve(flag("config", "webc.config.json")!);
    const { config, dir } = await loadConfig(configPath);
    const merged: FactoryConfig = {
      ...config,
      entries: [...config.entries, { src: outFile, engine, tag, name: tag }],
    };
    const results = await buildComponents(merged, dir);
    const built = results.at(-1)!;
    console.log(`${built.name}.gen.js\t${(built.bytes / 1024).toFixed(1)} KB`);
    console.log(`\nAdd the entry to ${flag("config", "webc.config.json")} to keep it building:`);
    console.log(`  { "src": ${JSON.stringify(outFile)}, "engine": ${JSON.stringify(engine)}, "tag": ${JSON.stringify(tag)} }`);
  } else {
    console.log(`\nNext: add it to your config entries and run \`webc-factory build\`:`);
    console.log(`  { "src": ${JSON.stringify(outFile)}, "engine": ${JSON.stringify(engine)}, "tag": ${JSON.stringify(tag)} }`);
  }
} else {
  usage(1);
}
