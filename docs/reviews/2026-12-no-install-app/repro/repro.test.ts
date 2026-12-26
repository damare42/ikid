import { flush, handle, memoryBackend, ready, setPersistBackend, startEmpty, restore, rawSnapshot } from "../../../client/src/demo/index.js";
import { db } from "../../../client/src/demo/store.js";
import { toExportDocument } from "../services/exportService.js";

describe("repro", () => {
  it("version bump / unreadable snapshot replaces real data with demo", async () => {
    const b = memoryBackend(); setPersistBackend(b);
    await startEmpty();
    await handle("POST", "/api/goals", { name: "MY REAL GOAL", targetAmount: 5000 });
    await flush();
    const s = await b.load(); (s as any).version = 2; await b.save(s!); // simulate a snapshot from another build
    setPersistBackend(b);
    await ready(); await flush();
    const after = await b.load();
    const names = (after!.store as any).goal.map((g: any) => g.name);
    console.log("after reload goals:", names.slice(0,5), "version", after!.version);
    expect(names).not.toContain("MY REAL GOAL");
  }, 60000);

  it("backup round-trip drops quarters, accountType, aliases; replace leaves orphan quarters", async () => {
    const b = memoryBackend(); setPersistBackend(b);
    await ready(); // demo world with investment history
    const st = db();
    console.log("before: quarters", st.investmentQuarter.length, "aliases", st.merchantAlias.length,
      "assets w/ accountType", st.asset.filter((a: any) => a.accountType).length);
    const doc = JSON.parse(JSON.stringify(toExportDocument(rawSnapshot(st), { profile: "x", appVersion: "t" })));
    await startEmpty();
    restore(doc, "replace");
    const st2 = db();
    console.log("after restore into empty: quarters", st2.investmentQuarter.length,
      "assets w/ accountType", st2.asset.filter((a: any) => a.accountType).length);
    await ready();
    const st3 = db();
    // replace on top of the demo itself
    setPersistBackend(memoryBackend()); await ready();
    const q0 = db().investmentQuarter.length;
    restore(doc, "replace");
    const assetIds = new Set(db().asset.map((a) => a.id));
    const orphans = db().investmentQuarter.filter((q: any) => !assetIds.has(q.assetId)).length;
    console.log("replace over demo: quarters kept", db().investmentQuarter.length, "of", q0, "orphans", orphans);
  }, 60000);
});
