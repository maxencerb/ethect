/**
 * The table of "Effect essentials" that says what to provide for each service the compiler
 * names, held to what the compilers say. Each row is read from the page and written as two
 * programs: one without what the row gives, whose error has to end with the words of the row,
 * and one with it, which has to compile.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const PAGE = "apps/docs/src/content/docs/guides/effect-essentials.mdx";
/** The section of the page that holds the table. */
const HEADING = "### The compiler names what is missing";

const BEFORE = `import { Effect, type Redacted } from "effect";
import { FetchHttpClient } from "effect/http";
import { Socket } from "effect/socket";
import { Address, Connection, Erc20, Signer, Transport, Tx, Wallets } from "@ethect/core";
import { base, mainnet } from "@ethect/core/chains";
import { Ens } from "@ethect/core/ens";
import { Eth } from "@ethect/core/rpc";

declare const key: Redacted.Redacted<string>;
const chain = mainnet;
const token = Erc20(Address.zero);
const node = Transport.layer(chain);
const socket = Transport.layer(chain.pipe(Transport.webSocket("wss://rpc.example.com")));
export const unused = [Effect, FetchHttpClient, Socket, Connection, Signer, Tx, Wallets, base, Ens, Eth, key, token, node, socket];
`;

/** A program that lacks one thing, by what the compiler calls it, and the same with what the page gives. */
const PROGRAMS: { readonly [name: string]: (given: string | undefined) => string } = {
  Reader: (layer) => run("token.balanceOf(Address.zero)", layer, HTTP),
  Transport: (layer) => run("Eth.blockNumber()", layer, HTTP),
  HttpClient: (layer) => run("token.balanceOf(Address.zero)", "node", layer),
  WebSocketConstructor: (layer) => run("token.balanceOf(Address.zero)", "socket", layer),
  Chains: (layer) => run("token.balanceOf(Address.zero).pipe(Transport.on(base))", layer, HTTP),
  Sender: (layer) => run("token.approve(Address.zero, 1n).pipe(Tx.send)", layer, "node", HTTP),
  Signer: (layer) => run('Signer.signMessage("hello")', layer),
  Connection: (layer) => run("Connection.get", layer, "Wallets.browser"),
  Wallets: (layer) => run("Connection.get", "Connection.layer()", layer),
  Ens: (layer) => run('Ens.address("vitalik.eth")', layer, "node", HTTP),
  Scope: (verb) =>
    `Effect.acquireRelease(Effect.void, () => Effect.void).pipe(${verb === undefined ? "" : `${verb}, `}Effect.runPromise);`,
  Write: (verb) =>
    `export const program = Effect.gen(function* () { yield* token.approve(Address.zero, 1n)${verb === undefined ? "" : `.pipe(${verb})`}; });`,
};
const HTTP = "FetchHttpClient.layer";

/** A program that runs `effect`: with nothing provided when its first layer is the missing one. */
function run(effect: string, ...layers: ReadonlyArray<string | undefined>): string {
  // what comes under a missing layer is there for that layer: without it, it has nothing to do
  const missing = layers.indexOf(undefined);
  const given = missing === -1 ? layers : layers.slice(0, missing);
  return `${effect}.pipe(${[...given.map((layer) => `Effect.provide(${layer})`), "Effect.runPromise"].join(", ")});`;
}

export interface Row {
  /** `Reader`: what the compiler names. */
  readonly name: string;
  /** How the last line of the error ends. */
  readonly says: string;
  /** The code the page gives for it. */
  readonly give: string;
}

/** The rows of the table of the page. */
export const rows = (repoRoot: string): ReadonlyArray<Row> => {
  const text = readFileSync(join(repoRoot, PAGE), "utf8");
  const section = text.split(`${HEADING}\n`)[1]?.split(/^#{2,3} /m)[0] ?? "";
  return [...section.matchAll(/^\| `(Type '(\w+).*?)` \| .*?`([^`]+)`/gm)].map(
    ([, says = "", name = "", give = ""]) => ({ name, says, give }),
  );
};

/** What is wrong with the table itself: a row with no program, a program with no row. */
export const unmatched = (table: ReadonlyArray<Row>): ReadonlyArray<string> => [
  ...table
    .filter(({ name }) => !Object.hasOwn(PROGRAMS, name))
    .map(({ name }) => `${PAGE} has a row for ${name}, and scripts/missing.ts no program`),
  ...Object.keys(PROGRAMS)
    .filter((name) => !table.some((row) => row.name === name))
    .map((name) => `${PAGE} has no row for ${name}`),
];

/** Writes the two programs of each row, and gives the project of each kind. */
export const projects = (packageDir: string, table: ReadonlyArray<Row>) => {
  const directory = resolve(packageDir, "dist/missing");
  rmSync(directory, { recursive: true, force: true });
  const write = (kind: string, program: (row: Row) => string) => {
    mkdirSync(join(directory, kind), { recursive: true });
    for (const row of table) {
      writeFileSync(join(directory, kind, `${row.name}.ts`), `${BEFORE}\n${program(row)}\n`);
    }
    const project = join(directory, kind, "tsconfig.json");
    writeFileSync(
      project,
      JSON.stringify({ extends: join(packageDir, "tsconfig.json"), include: ["."] }),
    );
    return project;
  };
  return {
    without: write("without", ({ name }) => PROGRAMS[name]!(undefined)),
    provided: write("provided", ({ name, give }) => PROGRAMS[name]!(give)),
  };
};

/** The rows whose words are not the last ones a checker prints for the program that lacks them. */
export const misquoted = (table: ReadonlyArray<Row>, output: string): ReadonlyArray<string> => {
  const last = new Map<string, string>();
  let name = "";
  for (const line of output.split("\n")) {
    const found = /(\w+)\.ts[(:]\d+/.exec(line)?.[1];
    if (found !== undefined) name = found;
    // what follows an error of a program, and the line of the error itself
    if (/^\s+Type '|error TS/.test(line)) last.set(name, line.trim());
  }
  return table.flatMap((row) => {
    const said = last.get(row.name) ?? "nothing";
    const quoted = row.says.split("…").map((part) => part.trim());
    return quoted.every((part) => said.includes(part)) &&
      said.replace(/\.$/, "").endsWith(quoted.at(-1)!)
      ? []
      : [`${row.name}: the page says "${row.says}", the checker "${said}"`];
  });
};
