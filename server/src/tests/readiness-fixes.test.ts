/**
 * Fixes from the final design check before the first user test
 * (docs/reviews/2026-12-no-install-app/design-ux-final.md, m-a and m-b).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  NUDGE_DISMISSED_KEY, NUDGE_DISMISSED_PENDING, dismissNudgeUntilChange,
} from "../../../client/src/lib/backupNudge.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const src = (p: string) => fs.readFileSync(path.resolve(__dirname, "../../../client/src", p), "utf8");

describe("'Not now' in the keep-it-safe step also quiets the reminder strip", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("leaves a marker the strip adopts as dismissed", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("window", {
      sessionStorage: { setItem: (k: string, v: string) => store.set(k, v), getItem: (k: string) => store.get(k) ?? null },
    });
    dismissNudgeUntilChange();
    expect(store.get(NUDGE_DISMISSED_KEY)).toBe(NUDGE_DISMISSED_PENDING);
  });

  it("is wired: the done step sets it, the strip honours it and re-reads it when the dialog closes", () => {
    expect(src("components/KeepItSafe.tsx")).toMatch(/dismissNudgeUntilChange\(\);\s*setState\("dismissed"\)/);
    const banner = src("components/DemoBanner.tsx");
    expect(banner).toContain("dismissed === NUDGE_DISMISSED_PENDING");
    expect(banner).toMatch(/setImportOpen\(isImportDialogOpen\(\)\);\s*setDismissed\(readDismissed\(\)\)/);
  });
});

describe("'Import all anyway' is not offered when the whole file is already in Ikid", () => {
  it("is hidden behind !nothingNew and is a full-size tap target", () => {
    const dialog = src("components/ImportDialog.tsx");
    expect(dialog).toMatch(/\{!nothingNew && \(\s*<button className="tap-size[^"]*" onClick=\{toggleAllDuplicates\}>/);
  });
});
