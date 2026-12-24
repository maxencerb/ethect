import { fileURLToPath } from "node:url";

/** `@ethect/core` is its source here, as in the `paths` of `tsconfig.json`: nothing to build first. */
export const source = [
  {
    find: /^@ethect\/core$/,
    replacement: fileURLToPath(new URL("../core/src/index.ts", import.meta.url)),
  },
  {
    find: /^@ethect\/core\/(.*)$/,
    replacement: `${fileURLToPath(new URL("../core/src/", import.meta.url))}$1.ts`,
  },
];
