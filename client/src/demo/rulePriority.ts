/**
 * Snapshot migration 2 → 3: built-in rules get priority 0, as on the server.
 *
 * The browser build used to seed each built-in rule with its keyword's length
 * as its priority. The categorizer ranks by priority before anything else, so
 * the built-in "COSTCO" (6) beat a person's own correction "COSTCO → Shopping"
 * learned at import (5): the correction was saved, and the next import ignored
 * it. On the server built-ins are 0 and the same correction wins.
 *
 * Only rules with `source: "default"` change. Rules the person made or Ikid
 * learned from them are left alone, and no transaction is re-categorised:
 * this changes which rule wins on the next import, nothing already imported.
 */
type Rows = Record<string, unknown>[];

export function resetDefaultRulePriority(store: Record<string, unknown>): Record<string, unknown> {
  const rules = store.rule;
  if (!Array.isArray(rules)) return store;
  return {
    ...store,
    rule: (rules as Rows).map((r) => (r.source === "default" && r.priority !== 0 ? { ...r, priority: 0 } : r)),
  };
}
