/**
 * Per-test time limits that stretch on Windows. CI's Windows runner writes
 * SQLite files several times slower than Linux or macOS (one backup test file
 * took 93 s there), so a limit that is generous on Linux times out on
 * Windows. The limits stay strict where the suite is usually run.
 */
export const SLOW_PLATFORM = process.platform === "win32";

export function slow(ms: number): number {
  return SLOW_PLATFORM ? ms * 4 : ms;
}
