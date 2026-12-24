/**
 * The code MetaMask and Rainbow answer requests with, from the packages they publish. `handlers/`
 * lists them, each pinned by the hash of its archive. They are installed and built when the tests
 * run, and only the file that comes out is kept: the packages bring two hundred others.
 *
 * The stand-ins in that folder are for four parts of MetaMask that only lend them a few names.
 */
import { createHash } from "node:crypto";
import { cpSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Data, Effect } from "effect";
import * as ChildProcess from "effect/process/ChildProcess";
import { build } from "vite-plus";
import * as Cache from "../extension/Cache.ts";

type Hex = `0x${string}`;
type Json = unknown;
interface Request {
  readonly id: number;
  readonly jsonrpc: "2.0";
  readonly method: string;
  readonly params: unknown;
}
type Asked = Request & { readonly networkClientId: string; readonly origin: string };
interface Answer {
  result?: Json;
  readonly error?: { readonly code: number; readonly message: string };
}

/** The names MetaMask's code asks its other parts by, with what each is asked for here. */
export interface Messenger {
  readonly call: (name: string, ...args: ReadonlyArray<never>) => unknown;
}

type Permitted = { readonly getPermittedAccountsForOrigin: () => Promise<ReadonlyArray<string>> };

/** What is used of the packages, typed as far as it is used. */
export interface Handlers {
  readonly walletSendCalls: (
    req: Asked,
    res: Answer,
    hooks: Permitted & { readonly processSendCalls: (params: Json, req: Json) => Promise<Json> },
  ) => Promise<void>;
  readonly walletGetCapabilities: (
    req: Asked,
    res: Answer,
    hooks: Permitted & {
      readonly getCapabilities: (address: Hex, chainIds: ReadonlyArray<Hex>) => Promise<Json>;
    },
  ) => Promise<void>;
  readonly walletGetCallsStatus: (
    req: Asked,
    res: Answer,
    hooks: { readonly getCallsStatus: (id: Hex) => Promise<Json> },
  ) => Promise<void>;
  readonly processSendCalls: (
    hooks: Permitted & {
      readonly addTransaction: (tx: Json, options: { readonly batchId: Hex }) => Promise<void>;
      readonly addTransactionBatch: (request: {
        readonly from: Hex;
        readonly transactions: ReadonlyArray<{ readonly params: Json }>;
      }) => Promise<{ readonly batchId: Hex }>;
      readonly getDismissSmartAccountSuggestionEnabled: () => boolean;
      readonly isAtomicBatchSupported: (request: BatchSupportRequest) => Promise<Json>;
      readonly validateSecurity: () => Promise<void>;
      readonly isAuxiliaryFundsSupported: () => boolean;
    },
    messenger: Messenger,
    params: Json,
    req: Json,
  ) => Promise<Json>;
  readonly getCapabilities: (
    hooks: {
      readonly getDismissSmartAccountSuggestionEnabled: () => boolean;
      readonly getIsSmartTransaction: () => boolean;
      readonly isRelaySupported: () => Promise<boolean>;
      readonly getSendBundleSupportedChains: () => Promise<Record<string, boolean>>;
    },
    messenger: Messenger,
    address: Hex,
    chainIds: ReadonlyArray<Hex>,
  ) => Promise<Json>;
  readonly getCallsStatus: (messenger: Messenger, id: Hex) => Json;
  readonly createWalletMiddleware: (options: {
    readonly getAccounts: () => Promise<ReadonlyArray<string>>;
    readonly getNetworkClientById: (id: string) => Json;
    readonly processTransaction: (tx: Json) => Promise<Json>;
    readonly processPersonalMessage: (message: Signed) => Promise<Json>;
    readonly processTypedMessageV4: (message: Signed) => Promise<Json>;
  }) => Middleware;
  readonly JsonRpcServer: new (options: { readonly middleware: ReadonlyArray<Middleware> }) => {
    readonly handle: (
      request: Request,
      options: { readonly context: { readonly origin: string; readonly networkClientId: string } },
    ) => Promise<Answer>;
  };
  readonly handleProviderRequest: (options: {
    readonly providerRequestTransport: { readonly reply: (handle: RainbowHandler) => void };
    readonly getFeatureFlags: () => { readonly custom_rpc: boolean };
    readonly checkRateLimit: () => Promise<undefined>;
    readonly getSupportedChainIds: () => ReadonlyArray<number>;
    readonly getActiveSession: () => Session | null;
    readonly removeAppSession: () => void;
    readonly getChainNativeCurrency: () => { readonly symbol: string };
    readonly getProvider: () => { readonly send: (method: string, params: Json) => Promise<Json> };
    readonly messengerProviderRequest: (request: Request) => Promise<Json>;
    readonly onAddEthereumChain: (request: {
      readonly proposedChain: { readonly chainId: string };
    }) => { readonly chainAlreadyAdded: boolean };
    readonly onSwitchEthereumChainNotSupported: () => void;
    readonly onSwitchEthereumChainSupported: (request: { readonly proposedChain: Json }) => void;
    readonly getCapabilities: (request: {
      readonly address: Hex;
      readonly chainIds: ReadonlyArray<number>;
    }) => Promise<Json>;
    readonly getBatchByKey: (key: { readonly id: string }) => Promise<Json>;
    readonly setBatch: (batch: Batch) => void;
  }) => void;
}

export interface BatchSupportRequest {
  readonly address: Hex;
  readonly chainIds: ReadonlyArray<Hex>;
}
/** A message to sign. */
interface Signed {
  readonly from: string;
  readonly data: Json;
}
/** The account and the chain an app is on, for Rainbow. */
export interface Session {
  readonly address: string;
  readonly chainId: number;
}
/** What Rainbow keeps of a batch. */
export interface Batch {
  readonly id: string;
  readonly sender: string;
  readonly chainId: number;
  readonly atomic: boolean;
}
type RainbowHandler = (
  request: Request,
  meta: { readonly sender: { readonly url: string } },
) => Promise<Answer>;
export type Middleware = (params: {
  readonly request: Request;
  readonly next: () => Promise<Json>;
}) => Promise<Json>;

export class InstallError extends Data.TaggedError("InstallError")<{ readonly message: string }> {}

const folder = fileURLToPath(new URL("../../handlers/", import.meta.url));

/** What was installed is known by what asks for it, and by this file, which builds it. */
const key = () => {
  const hash = createHash("sha256").update(readFileSync(fileURLToPath(import.meta.url)));
  for (const file of readdirSync(folder, { recursive: true, encoding: "utf8" }).sort())
    if (/\.js(on)?$/.test(file)) hash.update(file).update(readFileSync(join(folder, file)));
  return hash.digest("hex").slice(0, 16);
};

const install = Effect.fnUntraced(function* (directory: string) {
  const place = join(directory, "packages");
  yield* Effect.sync(() => cpSync(folder, place, { recursive: true }));
  const code = yield* Effect.flatMap(
    // No script of a package runs.
    ChildProcess.make(
      "npm",
      ["ci", "--ignore-scripts", "--omit=dev", "--omit=optional", "--no-audit", "--no-fund"],
      { cwd: place },
    ),
    (npm) => npm.exitCode,
  );
  if (code !== 0) return yield* new InstallError({ message: `npm could not install: ${code}` });
  yield* Effect.tryPromise({
    try: async () => {
      await build({
        root: place,
        configFile: false,
        logLevel: "error",
        ssr: { noExternal: true },
        build: {
          ssr: join(place, "index.js"),
          outDir: join(directory, "out"),
          emptyOutDir: true,
          minify: false,
          target: "esnext",
          rollupOptions: { output: { entryFileNames: "handlers.mjs", codeSplitting: false } },
        },
      });
      renameSync(join(directory, "out", "handlers.mjs"), join(directory, "handlers.mjs"));
      for (const done of ["out", "packages"]) rmSync(join(directory, done), { recursive: true });
    },
    catch: (error) => new InstallError({ message: `The packages do not build: ${String(error)}` }),
  });
}, Effect.scoped);

/** The code of the packages, installed the first time. */
export const load = Effect.gen(function* () {
  const place = yield* Cache.folder(`handlers/${yield* Effect.sync(key)}`, install);
  const file = pathToFileURL(join(place, "handlers.mjs")).href;
  return (yield* Effect.promise(() => import(/* @vite-ignore */ file))) as Handlers;
});
