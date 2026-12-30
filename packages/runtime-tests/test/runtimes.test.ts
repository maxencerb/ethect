/**
 * The package as somebody installs it, on each runtime that the installation page names. It is packed as
 * a release packs it, and installed in a folder outside the repository, with the programs of `app/`.
 */
import { execFile } from "node:child_process";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { NodeServices } from "@effect/platform-node";
import { assert, layer } from "@effect/vitest";
import { Context, Effect, Layer, Record, Redacted } from "effect";
import { Miniflare } from "miniflare";
import { build } from "vite-plus";
import { Abi, Fn } from "@ethect/core";
import { Eth } from "@ethect/core/rpc";
import { AnvilNode, TestSigner } from "@ethect/core/testing";
import { creation } from "../../core/test/fixtures/contracts/Token.ts";

/** The Deno that npm has, whichever is on the machine. */
const DENO = "2.9.10";
/** Workers as of this day have no `Buffer`, no `process` and no `node:fs`. Those of December 2026 do. */
const WORKERS = "2026-01-01";

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));
const { version: EFFECT } = createRequire(import.meta.url)("effect/package.json");

/** Runs a command to its end, and gives what it printed. What it printed is in its failure too. */
const run = (
  command: string,
  args: ReadonlyArray<string>,
  options: { readonly cwd: string; readonly env?: Record<string, string> },
) =>
  Effect.promise((signal) => promisify(execFile)(command, args, { ...options, signal })).pipe(
    Effect.map(({ stdout }) => stdout.trim()),
  );

/** A folder with the package installed, and the runtimes that are not the one of this test. */
class Installed extends Context.Service<Installed>()("@ethect/runtime-tests/Installed", {
  make: Effect.gen(function* () {
    const folder = yield* Effect.acquireRelease(
      Effect.sync(() => mkdtempSync(join(tmpdir(), "ethect-runtimes-"))),
      (folder) => Effect.sync(() => rmSync(folder, { recursive: true, force: true })),
    );
    // The bun of the project: `bun` alone may be another one, outside the repository.
    const bun = yield* run("bun", ["-e", "console.log(process.execPath)"], { cwd: path("..") });
    const filename = join(folder, "core.tgz");
    yield* run(bun, ["pm", "pack", "--filename", filename], { cwd: path("../../core") });
    cpSync(path("../app"), folder, { recursive: true });
    const manifest = {
      type: "module",
      dependencies: { "@ethect/core": "file:./core.tgz", effect: EFFECT },
      devDependencies: { deno: DENO },
    };
    writeFileSync(join(folder, "package.json"), JSON.stringify(manifest));
    yield* run(bun, ["install"], { cwd: folder });
    return { folder, bun };
  }),
}) {}

const Node = AnvilNode.http().pipe(
  Layer.provideMerge(AnvilNode.layer()),
  Layer.provide(NodeServices.layer),
);

/** A node of its own, where the first account holds 100 of a token, and what a program is told of it. */
const setup = Effect.gen(function* () {
  const { httpUrl, wsUrl } = yield* AnvilNode.AnvilNode;
  const [from] = TestSigner.accounts;
  const { contractAddress } = yield* Eth.sendTransactionSync({ from, data: creation });
  const mint = Fn.nonpayable("mint", { inputs: [Abi.address, Abi.uint256] });
  const data = yield* Fn.encodeCall(mint(from, 100n));
  yield* Eth.sendTransactionSync({ from, to: contractAddress!, data });
  return {
    HTTP: httpUrl,
    WEB_SOCKET: wsUrl,
    TOKEN: contractAddress!,
    PRIVATE_KEY: Redacted.value(TestSigner.keys[0]),
  };
});

type Env = Effect.Success<typeof setup>;

/** The Worker in one file. Nothing stands in for what Node has: `Buffer` and `node:fs` stay as written. */
const bundled = (root: string) =>
  Effect.promise(async () => {
    const built = await build({
      root,
      configFile: false,
      logLevel: "error",
      ssr: { target: "webworker", noExternal: true },
      build: { ssr: "worker.ts", write: false },
    });
    const { output } = built as Extract<typeof built, { readonly output: unknown }>;
    assert.lengthOf(output, 1);
    return output[0].code;
  });

const configOf = (contents: string, env: Env) => ({
  name: "app",
  compatibilityDate: WORKERS,
  manifest: {
    mainModule: "worker.js",
    modulesRoot: "/",
    modules: { "worker.js": { type: "esm" as const, contents } },
  },
  env: Record.map(env, (value) => ({ type: "text" as const, value })),
});

/** How each runtime starts the program, and how it calls itself. */
const runtimes: Readonly<
  Record<
    string,
    {
      readonly name: RegExp;
      readonly start: (app: Installed["Service"], env: Env) => Effect.Effect<string>;
    }
  >
> = {
  Node: {
    name: /^Node\.js\//,
    start: ({ folder }, env) => run(process.execPath, ["main.ts"], { cwd: folder, env }),
  },
  Bun: {
    name: /^Bun\//,
    start: ({ folder, bun }, env) => run(bun, ["main.ts"], { cwd: folder, env }),
  },
  Deno: {
    name: /^Deno\//,
    // It reads its variables and asks one machine: it is given no other right.
    start: ({ folder }, env) =>
      run(
        join(folder, "node_modules/.bin/deno"),
        ["run", "--no-prompt", "--allow-env", "--allow-net=127.0.0.1", "main.ts"],
        {
          cwd: folder,
          env: { ...env, PATH: process.env["PATH"]!, DENO_DIR: join(folder, ".deno") },
        },
      ),
  },
  "Cloudflare Workers": {
    name: /^Cloudflare-Workers$/,
    start: ({ folder }, env) =>
      Effect.gen(function* () {
        const contents = yield* bundled(folder);
        const worker = yield* Effect.acquireRelease(
          Effect.sync(() => new Miniflare({ workers: [{ config: configOf(contents, env) }] })),
          (worker) => Effect.promise(() => worker.dispose()),
        );
        const response = yield* Effect.promise(() => worker.dispatchFetch("http://localhost"));
        return yield* Effect.promise(() => response.text());
      }).pipe(Effect.scoped),
  },
};

const [ALICE, BOB] = TestSigner.accounts;

layer(Layer.effect(Installed, Installed.make), { excludeTestServices: true, timeout: "3 minutes" })(
  "the package, installed",
  (it) => {
    for (const [runtime, { name, start }] of Object.entries(runtimes)) {
      it.effect(`reads, encodes, signs, listens and sends on ${runtime}`, () =>
        Effect.gen(function* () {
          const answer = JSON.parse(yield* start(yield* Installed, yield* setup));
          assert.match(answer.runtime, name);
          const hash = answer.sent[1];
          assert.deepStrictEqual(answer, {
            runtime: answer.runtime,
            held: "100",
            left: "95",
            // `cast calldata` and `cast wallet sign` write these two
            encoded: `0xa9059cbb${BOB.slice(2).toLowerCase().padStart(64, "0")}${"5".padStart(64, "0")}`,
            signature:
              "0x32e3efea07842d53adfc320c30434824cda7741b46f38754d13da06ea1fbb3a17597870d0f35aa5c1f44df72e86ff342e08b8cf33a07529b049c6b17c91b4ded1c",
            signer: ALICE.toLowerCase(),
            sent: ["success", hash, "3"],
            heard: [
              [ALICE.toLowerCase(), "100", answer.heard[0][2]],
              [BOB.toLowerCase(), "5", hash],
            ],
          });
        }).pipe(Effect.provide(Node)),
      );
    }
  },
);
