/**
 * The part of "Effect basics" that says what to provide for each service the compiler names, held to
 * what the compilers say. Each name of a row is read from the page and written as two programs: one
 * without what the row gives, whose error has to end with a line that names it, and one with it,
 * which has to compile. An item of the list under the table that starts with a name is a row too.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const PAGE = "apps/docs/src/content/docs/guides/effect-essentials.mdx";
/** The section of the page that holds the table. */
const HEADING = "### The compiler names what is missing";
/** The page that says what a write that nobody sends fails with. */
const WRITES = "apps/docs/src/content/docs/reference/fn/view.mdx";

const BEFORE = `import { type Config, Effect, Layer, ManagedRuntime, type Redacted, Stream } from "effect";
import { FetchHttpClient } from "effect/http";
import { Socket } from "effect/socket";
import { Address, Connection, Erc20, Signer, Transport, Tx, Wallets } from "@ethect/core";
import { base, mainnet } from "@ethect/core/chains";
import { Ens } from "@ethect/core/ens";
import { Eth } from "@ethect/core/rpc";

declare const key: Redacted.Redacted<string>;
declare const config: Config.Config<Redacted.Redacted<string>>;
declare const url: string;
declare const name: string;
const token = Erc20(Address.zero);
const node = Transport.layer(mainnet.pipe(Transport.http(url)));
const socket = Transport.layer(mainnet.pipe(Transport.webSocket(url)));
const runtime = ManagedRuntime.make(node.pipe(Layer.provide(FetchHttpClient.layer)));
export const unused = [runtime, Stream, Effect, FetchHttpClient, Socket, Connection, Signer, Tx, Wallets, base, Ens, Eth, key, config, url, name, token, node, socket];
`;

/** A program that lacks one thing, by what the compiler calls it, and the same with what the page gives. */
const PROGRAMS: { readonly [name: string]: (given: string | undefined) => string } = {
  Reader: (layer) => run("token.balanceOf(Address.zero)", layer, HTTP),
  Transport: (layer) => run("Eth.blockNumber()", layer, HTTP),
  HttpClient: (layer) => run("token.balanceOf(Address.zero)", "node", layer),
  Subscriptions: (transport) =>
    transport === undefined
      ? run(HEADS, "node", HTTP)
      : run(HEADS, `Transport.layer(mainnet.pipe(${transport}))`, WEB_SOCKET),
  WebSocketConstructor: (layer) => run("token.balanceOf(Address.zero)", "socket", layer),
  Chains: (layer) => run("token.balanceOf(Address.zero).pipe(Transport.on(base))", layer, HTTP),
  Sender: (layer) => run("token.approve(Address.zero, 1n).pipe(Tx.send)", layer, "node", HTTP),
  Signer: (layer) => run('Signer.signMessage("hello")', layer),
  Connection: (layer) => run("Connection.get", layer, "Wallets.browser"),
  Wallets: (layer) => run("Connection.get", "Connection.layer()", layer),
  Ens: (layer) => run('Ens.address("vitalik.eth")', layer, "node", HTTP),
  Once: (layer) =>
    run(
      'Tx.sendOnce(token.approve(Address.zero, 1n), { key: "approve" })',
      layer,
      "Signer.privateKey(key)",
      "node",
      HTTP,
    ),
  Scope: (verb) =>
    `Effect.acquireRelease(Effect.void, () => Effect.void).pipe(${verb === undefined ? "" : `${verb}, `}Effect.runPromise);`,
  // a write that is not sent: its own error, then this one where the program runs
  unknown: (verb) =>
    `Effect.gen(function* () { yield* token.approve(Address.zero, 1n)${verb === undefined ? "" : `.pipe(${verb})`}; }).pipe(Effect.provide(Signer.privateKey(key)), Effect.provide(node), Effect.provide(${HTTP}), Effect.runPromise);`,
};
const WEB_SOCKET = "Socket.layerWebSocketConstructorGlobal";
const HEADS = "Eth.subscribe.newHeads().pipe(Stream.runDrain)";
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
  /** The last line of the error, in the form the page shows. */
  readonly says: string;
  /** The code the page gives for it. */
  readonly give: string;
}

/** The line the page shows, for this name. */
const SHOWN = "Sender";

const sectionOf = (repoRoot: string): string => {
  const text = readFileSync(join(repoRoot, PAGE), "utf8");
  return text.split(`${HEADING}\n`)[1]?.split(/^#{2,3} /m)[0] ?? "";
};

/** The line the page shows in a fence of its own, whatever follows `text` there. */
const shownIn = (section: string): string => /^```text.*\n(.*)\n```$/m.exec(section)?.[1] ?? "";

/** `| \`Sender\`, \`Signer\` | \`layer\``, and `- **\`unknown\`** … \`verb\``: names, then the first code after them. */
const ROW = /^(?:\| |- \*\*)(`\w+`(?:, `\w+`)*)(?: \||\*\*) .*?`([^`]+)`/gm;

/** The names of the page: a row gives one thing for each name of its first cell. */
export const rows = (repoRoot: string): ReadonlyArray<Row> => {
  const section = sectionOf(repoRoot);
  const line = shownIn(section);
  return [...section.matchAll(ROW)].flatMap(([, names = "", give = ""]) =>
    [...names.matchAll(/\w+/g)].map(([name]) => ({
      name,
      says: line.replace(SHOWN, name),
      give,
    })),
  );
};

/** What the pages say beside the table: a program that has the error, and words that are in it. */
const BESIDE: ReadonlyArray<Row & { readonly program: string }> = [
  {
    name: "OnRuntime",
    says: "Type 'Sender' is not assignable to type 'Chains | Reader | Transport'",
    give: "",
    program: "runtime.runPromise(token.approve(Address.zero, 1n).pipe(Tx.send));",
  },
  {
    name: "Unsent",
    says: "Type 'Write<…>' must have a '[Symbol.iterator]()' method",
    give: "",
    program: PROGRAMS["unknown"]!(undefined),
  },
];

/** What is wrong with the table itself: a row with no program, a program with no row. */
export const unmatched = (repoRoot: string, table: ReadonlyArray<Row>): ReadonlyArray<string> => [
  ...(readFileSync(join(repoRoot, WRITES), "utf8").includes(BESIDE[1]!.says)
    ? []
    : [`${WRITES} does not say what a write that is not sent fails with`]),
  ...(shownIn(sectionOf(repoRoot)).includes(SHOWN)
    ? []
    : [`${PAGE} does not show the line of an error that names ${SHOWN}`]),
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
  const write = (kind: string, programs: ReadonlyArray<readonly [name: string, code: string]>) => {
    mkdirSync(join(directory, kind), { recursive: true });
    for (const [name, code] of programs) {
      writeFileSync(join(directory, kind, `${name}.ts`), `${BEFORE}\n${code}\n`);
    }
    const project = join(directory, kind, "tsconfig.json");
    writeFileSync(
      project,
      JSON.stringify({ extends: join(packageDir, "tsconfig.json"), include: ["."] }),
    );
    return project;
  };
  return {
    without: write("without", [
      ...table.map(({ name }) => [name, PROGRAMS[name]!(undefined)] as const),
      ...BESIDE.map(({ name, program }) => [name, program] as const),
    ]),
    provided: write(
      "provided",
      table.map(({ name, give }) => [name, PROGRAMS[name]!(give)] as const),
    ),
  };
};

/**
 * What a checker does not say: a row whose line is not the last one it prints for the program that
 * lacks it, and words of the page that are in no line of theirs.
 */
export const misquoted = (table: ReadonlyArray<Row>, output: string): ReadonlyArray<string> => {
  const lines = new Map<string, Array<string>>();
  let name = "";
  for (const line of output.split("\n")) {
    const found = /(\w+)\.ts[(:]\d+/.exec(line)?.[1];
    if (found !== undefined) name = found;
    // what follows an error of a program, and the line of the error itself
    if (/^\s+Type '|error TS/.test(line))
      lines.set(name, [...(lines.get(name) ?? []), line.trim()]);
  }
  const wrong = ({ name, says }: Row, said: ReadonlyArray<string>) => {
    const quoted = says.split("…");
    return said.some((line) => quoted.every((part) => line.includes(part)))
      ? []
      : [`${name}: the page says "${says}", the checker "${said.at(-1) ?? "nothing"}"`];
  };
  return [
    // the program that sends has a receipt in its type: by its name, the line that counts is near
    ...(/\btransactionHash\b/.test(output)
      ? ["an error spells out the fields of a receipt, where it could say `Receipt`"]
      : []),
    ...table.flatMap((row) => wrong(row, (lines.get(row.name) ?? []).slice(-1))),
    ...BESIDE.flatMap((row) => wrong(row, lines.get(row.name) ?? [])),
  ];
};
