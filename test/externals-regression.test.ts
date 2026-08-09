import { expect, test } from "bun:test";
import { rm } from "node:fs/promises";

import { join } from "node:path";
import { buildComponents } from "../src/build.ts";

// The externals plugin must never interfere with resolving a REAL package.
// Synthetic fixtures do not reproduce this: it took an actual dependency
// (Base UI — headless, deep internal graph, subpath + condition exports)
// to expose that a catch-all resolve filter silently drops the package
// while the build still reports success. Keep a real package in the loop.
test("a real third-party package is bundled while externals stay bare", async () => {
  const dir = join(import.meta.dir, ".real-fixture");
  await rm(dir, { recursive: true, force: true });
  try {
    await Bun.write(
      join(dir, "widget.tsx"),
      `import { Slider } from "@base-ui-components/react/slider";
       import { shared } from "#stores";
       export const parts = Object.keys(Slider);
       export const value = shared;`,
    );
    const [result] = await buildComponents(
      { outDir: ".", external: ["#stores"], entries: [{ src: "widget.tsx", name: "widget" }] },
      // resolve node_modules from this package, not the temp dir
      dir,
    );
    const code = await Bun.file(result.outFile).text();
    expect(code).toContain('"#stores"'); // declared external → still bare
    expect(code).toContain("base-ui-"); // the package really got bundled
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
