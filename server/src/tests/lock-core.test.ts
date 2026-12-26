/**
 * The App lock's maths (lockCore.ts): the data key, its two wrapped copies,
 * and the encrypted snapshot. The distinctions tested here are the ones a
 * person sees: a wrong phrase says "try again"; damaged data goes read-only
 * and is never written over.
 *
 * New slots use a low iteration count via the test hook so the suite stays
 * quick; one test checks the production count is what a real lock gets.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  changePhrase, createLock, ENVELOPE_VERSION, formatRecoveryCode, fromTaggedJson, inspectEnvelope,
  isLockedEnvelope, LOCKED_RECORD_VERSION, MIN_READ_ITERATIONS, newRecoveryCode, normalizeRecoveryCode,
  MAX_READ_ITERATIONS, openWithKey, PBKDF2_ITERATIONS, phraseProblem, recoveryCodeEndsWith, seal, secretOpens,
  setIterationsForTests, toTaggedJson,
  unlock, type LockedEnvelope,
} from "../services/lockCore.js";
import { slow } from "./timeouts.js";

const TEST_ITERATIONS = 2_000;
const PHRASE = "correct horse battery";

beforeEach(() => setIterationsForTests(TEST_ITERATIONS));
afterEach(() => setIterationsForTests(null));

const sample = () => ({
  version: 3,
  savedAt: "2026-12-26T10:00:00.000Z",
  nextId: 7,
  generation: 4,
  store: {
    goal: [{ id: 1, name: "Trip", deadline: new Date("2027-06-01T00:00:00.000Z"), note: undefined }],
    transaction: [{ id: 2, amount: -12.5, date: new Date("2026-12-01T00:00:00.000Z") }],
  },
});

/** Flip one bit of a base64 field. */
function flipBit(b64: string, byte = 0): string {
  const bin = atob(b64);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  bytes[byte] ^= 1;
  return btoa(String.fromCharCode(...bytes));
}

describe("lockCore: locking and unlocking", () => {
  it("round-trips a snapshot, Dates and undefined included", async () => {
    const { key } = await createLock(PHRASE);
    const env = await seal(key, sample(), 5);
    expect(env.generation).toBe(5);
    const out = await unlock<ReturnType<typeof sample>>(env, { phrase: PHRASE });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.payload).toEqual(sample());
    expect(out.payload.store.goal[0].deadline).toBeInstanceOf(Date);
    expect("note" in out.payload.store.goal[0]).toBe(true);
  });

  it("stores nothing readable: the plaintext isn't in the envelope", async () => {
    const { key } = await createLock(PHRASE);
    const env = await seal(key, sample(), 1);
    const text = JSON.stringify(env);
    expect(text).not.toContain("Trip");
    expect(text).not.toContain(PHRASE);
  });

  it("a wrong phrase is wrongSecret, not damaged", async () => {
    const { key } = await createLock(PHRASE);
    const env = await seal(key, sample(), 1);
    expect(await unlock(env, { phrase: "correct horse battery!" })).toEqual({ ok: false, reason: "wrongSecret" });
    expect(await unlock(env, { recoveryCode: newRecoveryCode() })).toEqual({ ok: false, reason: "wrongSecret" });
    expect(await unlock(env, { recoveryCode: "not a code" })).toEqual({ ok: false, reason: "wrongSecret" });
  });

  it("a flipped ciphertext bit is damaged, not a wrong phrase", async () => {
    const { key } = await createLock(PHRASE);
    const env = await seal(key, sample(), 1);
    for (const byte of [0, 20]) {
      const bad = { ...env, ciphertext: flipBit(env.ciphertext, byte) };
      const out = await unlock(bad, { phrase: PHRASE });
      expect(out).toMatchObject({ ok: false, reason: "damaged" });
    }
  });

  it("a changed header field is damaged", async () => {
    const { key, recoveryCode } = await createLock(PHRASE);
    const env = await seal(key, sample(), 3);
    const tampered: LockedEnvelope[] = [
      { ...env, generation: 4 },
      { ...env, cipher: { ...env.cipher, iv: flipBit(env.cipher.iv) } },
      { ...env, slots: { ...env.slots, recovery: { ...env.slots.recovery, iterations: env.slots.recovery.iterations + 1 } } },
      { ...env, extra: "added" } as LockedEnvelope,
      { ...env, version: LOCKED_RECORD_VERSION + 1 },
    ];
    for (const bad of tampered) {
      expect(await unlock(bad, { phrase: PHRASE })).toMatchObject({ ok: false, reason: "damaged" });
    }
    // The phrase slot's own fields can't be proved without the phrase; the
    // recovery code still gets in and then reports the damage.
    const slotChanged = { ...env, slots: { ...env.slots, phrase: { ...env.slots.phrase, salt: flipBit(env.slots.phrase.salt) } } };
    expect(await unlock(slotChanged, { phrase: PHRASE })).toEqual({ ok: false, reason: "wrongSecret" });
    expect(await unlock(slotChanged, { recoveryCode })).toMatchObject({ ok: false, reason: "damaged" });
  });

  it("a held key detects damage too (no secret needed)", async () => {
    const { key } = await createLock(PHRASE);
    const env = await seal(key, sample(), 1);
    expect((await openWithKey(key, env)).ok).toBe(true);
    expect(await openWithKey(key, { ...env, generation: 9 })).toMatchObject({ ok: false, reason: "damaged" });
  });

  it("never repeats an IV across saves", async () => {
    const { key } = await createLock(PHRASE);
    const ivs = new Set<string>();
    for (let i = 0; i < 50; i++) ivs.add((await seal(key, sample(), i)).cipher.iv);
    expect(ivs.size).toBe(50);
  });

  it("the recovery code opens it, in any case and with or without dashes", async () => {
    const { key, recoveryCode } = await createLock(PHRASE);
    const env = await seal(key, sample(), 1);
    for (const typed of [recoveryCode, recoveryCode.toLowerCase(), recoveryCode.replace(/-/g, " "), recoveryCode.replace(/-/g, "")]) {
      expect((await unlock(env, { recoveryCode: typed })).ok).toBe(true);
    }
  });

  it("after a phrase change: the new phrase and the code open it, and an older envelope still opens with the old phrase", async () => {
    const { key, recoveryCode } = await createLock(PHRASE);
    const before = await seal(key, sample(), 1);
    const changed = (await changePhrase(key, { phrase: PHRASE }, "a brand new phrase"))!;
    expect(changed.dataKey).toBe(key.dataKey);
    expect(changed.slots.recovery).toEqual(key.slots.recovery);
    const after = await seal(changed, sample(), 2);

    expect((await unlock(after, { phrase: "a brand new phrase" })).ok).toBe(true);
    expect(await unlock(after, { phrase: PHRASE })).toEqual({ ok: false, reason: "wrongSecret" });
    expect((await unlock(after, { recoveryCode })).ok).toBe(true);
    // A locked backup made before the change: old phrase, and the code.
    expect((await unlock(before, { phrase: PHRASE })).ok).toBe(true);
    expect((await unlock(before, { recoveryCode })).ok).toBe(true);
  });

  it("a key held in one tab picks up a phrase changed in another, instead of undoing it", async () => {
    const { key } = await createLock(PHRASE);
    const changed = (await changePhrase(key, { phrase: PHRASE }, "a brand new phrase"))!;
    const stored = await seal(changed, sample(), 2);
    const out = await openWithKey(key, stored);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    const resaved = await seal(out.key, sample(), 3);
    expect((await unlock(resaved, { phrase: "a brand new phrase" })).ok).toBe(true);
  });

  it("the data key held in memory can't be exported", async () => {
    const { key } = await createLock(PHRASE);
    expect(key.dataKey.extractable).toBe(false);
    await expect(crypto.subtle.exportKey("raw", key.dataKey)).rejects.toThrow();
    const env = await seal(key, sample(), 1);
    const out = await unlock(env, { phrase: PHRASE });
    expect(out.ok && out.key.dataKey.extractable).toBe(false);
    const changed = (await changePhrase(key, { phrase: PHRASE }, "a brand new phrase"))!;
    expect(changed.dataKey.extractable).toBe(false);
  });

  it("a phrase change needs the current phrase or the code, and the code can make it", async () => {
    const { key, recoveryCode } = await createLock(PHRASE);
    expect(await changePhrase(key, { phrase: "not the phrase" }, "a brand new phrase")).toBeNull();
    expect(await changePhrase(key, { recoveryCode: "nope" }, "a brand new phrase")).toBeNull();
    const viaCode = (await changePhrase(key, { recoveryCode }, "a brand new phrase"))!;
    const env = await seal(viaCode, sample(), 2);
    expect((await unlock(env, { phrase: "a brand new phrase" })).ok).toBe(true);
    expect((await unlock(env, { recoveryCode })).ok).toBe(true);
  });

  it("checks the last four characters of a code as leniently as the whole code", () => {
    const code = "7K3M-9QXA-0B1C-DEFG-HJKM-NP0R";
    expect(recoveryCodeEndsWith(code, "NP0R")).toBe(true);
    expect(recoveryCodeEndsWith(code, "np-or")).toBe(true);
    expect(recoveryCodeEndsWith(code, "NP0")).toBe(false);
    expect(recoveryCodeEndsWith(code, "HJKM")).toBe(false);
    expect(recoveryCodeEndsWith(code, "MNP0R")).toBe(false);
  });

  it("checks a secret against the held key", async () => {
    const { key, recoveryCode } = await createLock(PHRASE);
    expect(await secretOpens(key, { phrase: PHRASE })).toBe(true);
    expect(await secretOpens(key, { phrase: "nope nope nope" })).toBe(false);
    expect(await secretOpens(key, { recoveryCode })).toBe(true);
  });

  it("refuses a phrase under 8 characters", async () => {
    expect(phraseProblem("1234567")).toBe("At least 8 characters.");
    expect(phraseProblem("12345678")).toBeNull();
    await expect(createLock("short")).rejects.toThrow("At least 8");
    const { key } = await createLock(PHRASE);
    await expect(changePhrase(key, { phrase: PHRASE }, "short")).rejects.toThrow("At least 8");
  });

  it("treats the same phrase in another Unicode form as the same phrase", async () => {
    const composed = "café au lait";
    const decomposed = composed.normalize("NFD");
    expect(decomposed).not.toBe(composed);
    const { key } = await createLock(composed);
    const env = await seal(key, sample(), 1);
    expect((await unlock(env, { phrase: decomposed })).ok).toBe(true);
  });
});

describe("lockCore: iterations", () => {
  it("reads the count from the envelope, not from the build", async () => {
    const { key } = await createLock(PHRASE);
    const env = await seal(key, sample(), 1);
    expect(env.slots.phrase.iterations).toBe(TEST_ITERATIONS);
    setIterationsForTests(TEST_ITERATIONS + 1_000);
    expect((await unlock(env, { phrase: PHRASE })).ok).toBe(true);
  });

  it("a real lock uses at least 600,000 iterations in both slots", async () => {
    setIterationsForTests(null);
    const { key, recoveryCode } = await createLock(PHRASE);
    expect(PBKDF2_ITERATIONS).toBeGreaterThanOrEqual(600_000);
    expect(key.slots.phrase.iterations).toBe(PBKDF2_ITERATIONS);
    expect(key.slots.recovery.iterations).toBe(PBKDF2_ITERATIONS);
    const env = await seal(key, sample(), 1);
    expect((await unlock(env, { recoveryCode })).ok).toBe(true);
  }, slow(30_000));

  it("won't lower the count below a sane floor, even for tests", () => {
    expect(() => setIterationsForTests(MIN_READ_ITERATIONS - 1)).toThrow();
  });

  it("outside the test runner, won't go below the production count at all", () => {
    const env = process.env;
    const saved = { VITEST: env.VITEST, NODE_ENV: env.NODE_ENV };
    delete env.VITEST;
    env.NODE_ENV = "production";
    try {
      expect(() => setIterationsForTests(TEST_ITERATIONS)).toThrow();
      expect(() => setIterationsForTests(PBKDF2_ITERATIONS - 1)).toThrow();
      expect(() => setIterationsForTests(PBKDF2_ITERATIONS)).not.toThrow();
      expect(() => setIterationsForTests(null)).not.toThrow();
    } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete env[k];
        else env[k] = v;
      }
    }
  });

  it("an impossible stored count is damaged, before any secret is tried", async () => {
    const { key } = await createLock(PHRASE);
    const env = await seal(key, sample(), 1);
    expect(MAX_READ_ITERATIONS).toBeLessThanOrEqual(10_000_000);
    for (const iterations of [1, MAX_READ_ITERATIONS + 1, 1e12, 1.5]) {
      const bad = { ...env, slots: { ...env.slots, phrase: { ...env.slots.phrase, iterations } } };
      expect(inspectEnvelope(bad).kind).toBe("damaged");
      expect(await unlock(bad, { phrase: PHRASE })).toMatchObject({ ok: false, reason: "damaged" });
    }
  });
});

describe("lockCore: the envelope", () => {
  it("keeps version, generation and the layout version in plain text", async () => {
    const { key } = await createLock(PHRASE);
    const env = await seal(key, sample(), 12);
    expect(env).toMatchObject({ version: LOCKED_RECORD_VERSION, format: "ikid-locked", envVersion: ENVELOPE_VERSION, generation: 12 });
    expect(isLockedEnvelope(env)).toBe(true);
    expect(isLockedEnvelope(sample())).toBe(false);
    expect(inspectEnvelope(env).kind).toBe("locked");
  });

  it("a newer layout is reported as newer before a secret is asked for", async () => {
    const { key } = await createLock(PHRASE);
    const env = await seal(key, sample(), 1);
    // A newer layout may look nothing like this one.
    const newer = { format: "ikid-locked", version: LOCKED_RECORD_VERSION, envVersion: ENVELOPE_VERSION + 1, generation: 2 };
    expect(inspectEnvelope(newer)).toEqual({ kind: "newer", envVersion: ENVELOPE_VERSION + 1 });
    expect(await unlock({ ...env, envVersion: ENVELOPE_VERSION + 1 }, { phrase: PHRASE }))
      .toEqual({ ok: false, reason: "newer", envVersion: ENVELOPE_VERSION + 1 });
  });

  it("a malformed envelope is damaged", () => {
    expect(inspectEnvelope({ format: "ikid-locked", envVersion: 1 }).kind).toBe("damaged");
    expect(inspectEnvelope({ format: "ikid-locked" }).kind).toBe("damaged");
  });
});

describe("lockCore: recovery codes", () => {
  it("are 24 Crockford base32 characters in six groups, and different every time", () => {
    const codes = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const c = newRecoveryCode();
      expect(c).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){5}$/);
      codes.add(c);
    }
    expect(codes.size).toBe(200);
  });

  it("normalise case, spaces, dashes and look-alike letters", () => {
    const code = "7K3M-9QXA-0B1C-DEFG-HJKM-NPQR";
    expect(normalizeRecoveryCode(code)).toBe("7K3M9QXA0B1CDEFGHJKMNPQR");
    expect(normalizeRecoveryCode(" 7k3m 9qxa  ob1c\tdefg–hjkm—npqr ")).toBe("7K3M9QXA0B1CDEFGHJKMNPQR");
    expect(normalizeRecoveryCode("7K3M-9QXA-0BIC-DEFG-HJKM-NPQR")).toBe("7K3M9QXA0B1CDEFGHJKMNPQR");
    expect(normalizeRecoveryCode("7K3M-9QXA-0BlC-DEFG-HJKM-NPQR")).toBe("7K3M9QXA0B1CDEFGHJKMNPQR");
    expect(formatRecoveryCode("7k3m9qxa0b1cdefghjkmnpqr")).toBe(code);
  });

  it("reject what can't be a code", () => {
    expect(normalizeRecoveryCode("")).toBeNull();
    expect(normalizeRecoveryCode("7K3M-9QXA-0B1C-DEFG-HJKM")).toBeNull();
    expect(normalizeRecoveryCode("7K3M-9QXA-0B1C-DEFG-HJKM-NPQRS")).toBeNull();
    // U isn't in the alphabet, nor is punctuation.
    expect(normalizeRecoveryCode("7K3M-9QXA-0B1C-DEFG-HJKM-NPQU")).toBeNull();
    expect(normalizeRecoveryCode("7K3M-9QXA-0B1C-DEFG-HJKM-NPQ!")).toBeNull();
  });
});

describe("lockCore: tagged JSON", () => {
  it("brings back dates, invalid dates, undefined, non-finite numbers and '$' keys exactly", () => {
    const value = {
      d: new Date("2026-01-02T03:04:05.678Z"),
      bad: new Date(NaN),
      u: undefined,
      n: [NaN, Infinity, -Infinity, 1.5, null],
      tricky: { $: "date", v: "not a real tag" },
      nested: [{ $: "x", inner: new Date(0) }],
    };
    const back = fromTaggedJson(toTaggedJson(value)) as typeof value;
    expect(back.d).toBeInstanceOf(Date);
    expect(back.d.toISOString()).toBe("2026-01-02T03:04:05.678Z");
    expect(Number.isNaN(back.bad.getTime())).toBe(true);
    expect("u" in back).toBe(true);
    expect(back.n).toEqual([NaN, Infinity, -Infinity, 1.5, null]);
    expect(back.tricky).toEqual({ $: "date", v: "not a real tag" });
    expect(back.nested[0].inner).toBeInstanceOf(Date);
    expect(back.nested[0].$).toBe("x");
  });

  it("keeps an own __proto__ key as a key, without touching the prototype", () => {
    const value = JSON.parse('{"__proto__": {"polluted": true}, "a": 1}') as Record<string, unknown>;
    expect(Object.prototype.hasOwnProperty.call(value, "__proto__")).toBe(true);
    const back = fromTaggedJson(toTaggedJson({ row: value })) as { row: Record<string, unknown> };
    expect(Object.getPrototypeOf(back.row)).toBe(Object.prototype);
    expect(Object.prototype.hasOwnProperty.call(back.row, "__proto__")).toBe(true);
    expect(Object.getOwnPropertyDescriptor(back.row, "__proto__")!.value).toEqual({ polluted: true });
    expect((back.row as { polluted?: unknown }).polluted).toBeUndefined();
    expect(({} as { polluted?: unknown }).polluted).toBeUndefined();
  });

  it("keeps array holes as holes and -0 as -0, as structured clone does", () => {
    const sparse = [1, , 3];
    const back = fromTaggedJson(toTaggedJson({ sparse, z: -0, list: [-0, 0] })) as { sparse: unknown[]; z: number; list: number[] };
    expect(back.sparse).toHaveLength(3);
    expect(1 in back.sparse).toBe(false);
    expect(back.sparse[2]).toBe(3);
    expect(Object.is(back.z, -0)).toBe(true);
    expect(Object.is(back.list[0], -0)).toBe(true);
    expect(Object.is(back.list[1], 0)).toBe(true);
    // An explicit undefined element is not a hole.
    const withUndef = fromTaggedJson(toTaggedJson([undefined])) as unknown[];
    expect(0 in withUndef).toBe(true);
    // And a real { $: "hole" } object is just an object.
    expect(fromTaggedJson(toTaggedJson([{ $: "hole" }]))).toEqual([{ $: "hole" }]);
  });

  it("refuses values it couldn't bring back the same", () => {
    expect(() => toTaggedJson({ m: new Map() })).toThrow();
    expect(() => toTaggedJson({ f: () => 1 })).toThrow();
    const loop: Record<string, unknown> = {};
    loop.self = loop;
    expect(() => toTaggedJson(loop)).toThrow();
  });

  it("rejects an unknown tag rather than guessing", () => {
    expect(() => fromTaggedJson('{"a":{"$":"regexp","v":"x"}}')).toThrow();
  });
});
