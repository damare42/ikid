import tseslint from "typescript-eslint";

export default tseslint.config(
  ...tseslint.configs.recommended,
  {
    ignores: ["**/dist/**", "**/node_modules/**"],
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
      // ignoreRestSiblings covers `const { dropMe, ...rest } = obj` — the
      // standard way to omit a key, where the "unused" binding is the point.
      // varsIgnorePattern extends the ^_ convention beyond arguments.
      "@typescript-eslint/no-unused-vars": [
        "warn",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", ignoreRestSiblings: true },
      ],
    },
  },
  {
    // Stored dates are calendar days at UTC midnight, so code that touches
    // them does calendar arithmetic in UTC. Local-time getters and the local
    // `new Date(y, m, d)` constructor put every transaction on the 1st into
    // the previous month west of UTC — invisible in CI, which runs in UTC.
    // Use server/src/services/calendar.ts; `today()` there is the one place
    // that reads local time, on purpose.
    files: ["server/src/services/**", "server/src/routes/**", "server/src/repositories/**", "client/src/demo/**", "shared/**"],
    ignores: ["server/src/services/calendar.ts"],
    rules: {
      "no-restricted-properties": ["error",
        ...["getFullYear", "getMonth", "getDate", "getDay", "getHours",
          "setFullYear", "setMonth", "setDate", "setHours"].map((property) => ({
          property,
          message: "Local time. Use the UTC getter or calendar.ts — stored dates are UTC-midnight calendar days.",
        })),
      ],
      "no-restricted-syntax": ["error", {
        selector: "NewExpression[callee.name='Date'][arguments.length>1]",
        message: "new Date(y, m, d) is local midnight. Use monthStart/monthEnd/dayOf from calendar.ts.",
      }],
    },
  },
);
