/**
 * What the tests download, kept outside the repository: `~/.cache/ethect-wallet-tests`, or
 * `WALLET_TESTS_CACHE`. Everything is pinned with its SHA-256, and compared with it when it is
 * downloaded: a file that is not the one expected fails the tests, and is not kept. What is in the
 * folder is trusted from then on: whoever can write there can change the tests too.
 *
 * ```text
 * releases/<name>-<sha256>/       the archive of a wallet, unpacked
 * code/<sha256>                   the code of a contract
 * profiles/<name>-<key>/          a browser profile with the wallet set up in it
 * making-<pid>-<random>/          what a run is making
 * ```
 */
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { Data, Effect, FileSystem, type PlatformError, type Scope } from "effect";
import * as ChildProcess from "effect/process/ChildProcess";
import type { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";

export const root =
  process.env["WALLET_TESTS_CACHE"] ?? join(homedir(), ".cache/ethect-wallet-tests");

/** What a folder is called while a process makes it. */
export const MAKING = "making-";

export class DownloadError extends Data.TaggedError("DownloadError")<{
  readonly message: string;
}> {}

export const sha256 = (content: string | Uint8Array) =>
  createHash("sha256").update(content).digest("hex");

/** Makes a folder of the cache once: it is filled aside, and put in its place when it is whole. */
export const folder = <E, R>(
  path: string,
  fill: (directory: string) => Effect.Effect<void, E, R>,
): Effect.Effect<
  string,
  E | PlatformError.PlatformError,
  Exclude<R, Scope.Scope> | FileSystem.FileSystem
> =>
  Effect.scoped(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const place = join(root, path);
      if (yield* fs.exists(place)) return place;
      yield* fs.makeDirectory(join(place, ".."), { recursive: true });
      const prefix = `${MAKING}${process.pid}-`;
      const aside = yield* fs.makeTempDirectoryScoped({ directory: root, prefix });
      const made = join(aside, "made");
      yield* fs.makeDirectory(made);
      yield* fill(made);
      // Another run may have made it in the meantime: the same content, and that one is kept.
      yield* fs
        .rename(made, place)
        .pipe(
          Effect.catch((error) =>
            Effect.flatMap(fs.exists(place), (there) => (there ? Effect.void : Effect.fail(error))),
          ),
        );
      return place;
    }),
  );

const checked = <C extends string | Uint8Array>(what: string, expected: string, content: C) => {
  const actual = sha256(content);
  return actual === expected
    ? Effect.succeed(content)
    : Effect.fail(
        new DownloadError({ message: `${what} is not the one pinned: its SHA-256 is ${actual}` }),
      );
};

const download = (url: string, init?: RequestInit) =>
  Effect.tryPromise({
    try: async (signal) => {
      const response = await fetch(url, { ...init, signal });
      if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
      return new Uint8Array(await response.arrayBuffer());
    },
    catch: (error) => new DownloadError({ message: `Could not download ${url}: ${String(error)}` }),
  });

/** The archive a wallet is released as. */
export interface Release {
  readonly version: string;
  /** A `.zip`, or the `.crx` of the Chrome Web Store. */
  readonly url: string;
  readonly sha256: string;
}

/**
 * The zip in an archive. A `.crx` is one behind the signatures of the store: "Cr24", a version, and
 * the length of the signatures. `unzip` takes it too, and then ends with a warning as if it failed.
 */
const zip = (archive: Uint8Array) => {
  const { buffer, byteOffset } = archive;
  const signed = new TextDecoder().decode(archive.subarray(0, 4)) === "Cr24";
  return signed
    ? archive.subarray(12 + new DataView(buffer, byteOffset).getUint32(8, true))
    : archive;
};

/** Downloads a release and unpacks it, once. Gives the folder of the extension. */
export const release = (
  name: string,
  { url, sha256: expected }: Release,
): Effect.Effect<
  string,
  DownloadError | PlatformError.PlatformError,
  FileSystem.FileSystem | ChildProcessSpawner
> =>
  folder(`releases/${name}-${expected}`, (directory) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const archive = `${directory}.zip`;
      yield* fs.writeFile(
        archive,
        zip(yield* Effect.flatMap(download(url), (content) => checked(url, expected, content))),
      );
      const code = yield* Effect.flatMap(
        ChildProcess.make("unzip", ["-q", archive, "-d", directory]),
        (unzip) => unzip.exitCode,
      );
      if (code !== 0) yield* new DownloadError({ message: `unzip gave up on ${url}: ${code}` });
    }),
  );

/** A contract a wallet counts on, copied from Base. */
export interface Contract {
  readonly address: `0x${string}`;
  /** Where its code is on Base, when a proxy is at the address: the copy needs no proxy. */
  readonly implementation?: `0x${string}`;
  /** The SHA-256 of its code, written in hex. */
  readonly sha256: string;
}

/** The code of a contract, asked of a public node once. */
export const code = (contract: Contract) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const kept = yield* folder(`code/${contract.sha256}`, (directory) =>
      Effect.gen(function* () {
        const answer = yield* download("https://mainnet.base.org", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "eth_getCode",
            params: [contract.implementation ?? contract.address, "latest"],
          }),
        });
        const { result } = JSON.parse(new TextDecoder().decode(answer)) as {
          readonly result: string;
        };
        yield* checked(`The code of ${contract.address}`, contract.sha256, result);
        yield* fs.writeFileString(join(directory, "code"), result);
      }),
    );
    return yield* fs.readFileString(join(kept, "code"));
  });
