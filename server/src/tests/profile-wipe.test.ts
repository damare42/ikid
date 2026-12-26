import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { PROFILE_WIPE_ORDER } from "../lib/prisma.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

describe("createProfile wipe list", () => {
  it("covers every model, so a new profile inherits nobody's rows", () => {
    const schema = fs.readFileSync(path.resolve(__dirname, "../../prisma/schema.prisma"), "utf8");
    const models = [...schema.matchAll(/^model (\w+) \{/gm)]
      .map((m) => m[1].charAt(0).toLowerCase() + m[1].slice(1))
      .sort();
    expect(models.length).toBeGreaterThan(10);
    expect([...PROFILE_WIPE_ORDER].sort()).toEqual(models);
  });
});
