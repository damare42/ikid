// Types for shell-checks.mjs, which the server tests import.
export function readCsp(html: string): string | null;
export function cspProblems(policy: string): string[];
export function findInlineCode(html: string): string[];
export function readPrecache(workerSource: string): { id: string; files: string[] } | null;
export function checkShell(
  dir: string,
  report: { pass: (msg: string) => void; fail: (msg: string) => void },
): void;
