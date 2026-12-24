import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { type Address, Call, Erc20 } from "@ethect/core";
import { AnvilNode, TestSigner } from "@ethect/core/testing";
import { Addresses, temporaryFolder } from "@ethect/examples-devnet";
import { KEY_FILE } from "../contracts/local.ts";

const SCRIPT = fileURLToPath(new URL("../src/main.ts", import.meta.url));

/** The script in a process of its own, with a person at its keyboard. */
export interface Run {
  readonly child: ChildProcess;
  readonly output: () => string;
  /** Waits until it writes this, after what was waited for before. Fails when it ends without. */
  readonly says: (text: string) => Effect.Effect<void>;
  readonly type: (text: string) => Effect.Effect<void>;
  /** Waits until it ended, by itself or killed. Gives its exit code. */
  readonly ended: Effect.Effect<number | null>;
  /** Ends it at once, as a power cut does: it cannot say or write anything more. */
  readonly kill: Effect.Effect<void>;
}

/** A folder with a payroll, and the ways to run the script on it. */
export const setUp = (payroll: string) =>
  Effect.gen(function* () {
    const folder = yield* temporaryFolder;
    const file = join(folder, "payroll.csv");
    writeFileSync(file, payroll);
    const record = `${file}.paid.json`;
    const { httpUrl } = yield* AnvilNode.AnvilNode;

    /** Starts it. `url` is the node, `args` what comes after the file. */
    const start = ({ url = httpUrl, args = ["--keystore", KEY_FILE] } = {}) =>
      Effect.acquireRelease(
        Effect.sync((): Run => {
          const child = spawn(process.execPath, [SCRIPT, file, "--chain", "anvil", ...args], {
            env: { ...process.env, RPC_URL: url },
          });
          let output = "";
          let heard = 0;
          const listeners = new Set<() => void>();
          const hear = (data: Buffer) => {
            output += data.toString();
            listeners.forEach((listener) => listener());
          };
          child.stdout.on("data", hear);
          child.stderr.on("data", hear);
          const closed = new Promise<number | null>((resolve) => child.on("close", resolve));
          const ended = Effect.promise(() => closed);
          return {
            child,
            output: () => output,
            says: (text) =>
              Effect.promise(
                () =>
                  new Promise<void>((resolve, reject) => {
                    const look = () => {
                      const found = output.indexOf(text, heard);
                      if (found < 0) return;
                      heard = found + text.length;
                      listeners.delete(look);
                      resolve();
                    };
                    listeners.add(look);
                    look();
                    void closed.then(() =>
                      reject(new Error(`It never said "${text}":\n${output}`)),
                    );
                  }),
              ),
            type: (text) => Effect.sync(() => void child.stdin.write(`${text}\r`)),
            ended,
            kill: Effect.andThen(
              Effect.sync(() => void child.kill("SIGKILL")),
              ended,
            ),
          };
        }),
        ({ kill }) => kill,
      );

    /** Starts it, and gives the password. */
    const unlock = (options?: Parameters<typeof start>[0]) =>
      Effect.gen(function* () {
        const run = yield* start(options);
        yield* run.says("Password");
        yield* run.type("test");
        return run;
      });

    /** Starts it, and says yes to what it shows. */
    const accept = (options?: Parameters<typeof start>[0]) =>
      Effect.gen(function* () {
        const run = yield* unlock(options);
        yield* run.says("to pay");
        yield* run.type("yes");
        return run;
      });

    return {
      folder,
      file,
      start,
      unlock,
      accept,
      /** The record as it is on the disk, if there is one. */
      record: () => (existsSync(record) ? JSON.parse(readFileSync(record, "utf8")) : undefined),
      recordFile: record,
    };
  });

/**
 * A node that leaves each transaction it is sent without an answer, after it took it or not. Reads
 * are answered. `asked` is all it was sent.
 */
export const silentNode = ({ takes }: { readonly takes: boolean }) =>
  Effect.gen(function* () {
    const { httpUrl } = yield* AnvilNode.AnvilNode;
    const bodies: Array<string> = [];
    let hear = () => {};
    const heard = new Promise<void>((resolve) => (hear = resolve));
    const server = yield* Effect.acquireRelease(
      Effect.promise(async () => {
        const server = createServer(async (request, response) => {
          const chunks: Array<Buffer> = [];
          for await (const chunk of request) chunks.push(chunk);
          const body = Buffer.concat(chunks).toString();
          bodies.push(body);
          const isSend = body.includes("eth_sendRawTransaction");
          if (!isSend || takes) {
            const headers = { "content-type": "application/json" };
            const answer = await fetch(httpUrl, { method: "POST", body, headers });
            if (!isSend) return void response.writeHead(200, headers).end(await answer.text());
          }
          hear();
        });
        await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
        return server;
      }),
      (server) =>
        Effect.sync(() => {
          server.closeAllConnections();
          server.close();
        }),
    );
    const { port } = server.address() as AddressInfo;
    return {
      url: `http://127.0.0.1:${port}`,
      heard: Effect.promise(() => heard),
      asked: () => bodies.join("\n"),
    };
  });

/** What an account has. */
export const holdings = (account: Address.Address) =>
  Call.all({
    ether: Call.balance(account),
    usdc: Erc20(Addresses.USDC).balanceOf(account),
    usdt: Erc20(Addresses.USDT).balanceOf(account),
  });

export const [, ALICE, BOB] = TestSigner.accounts;
export const PAYROLL = `to,amount,token
alice.eth,100,USDC
bob.eth,0.5,ETH
bob.eth,30.25,USDT
`;

/** What both have. */
export const balances = Effect.all({ alice: holdings(ALICE), bob: holdings(BOB) });

/** Each was paid what the file says, once. */
export const paidOnce = Effect.fnUntraced(function* (before: Effect.Success<typeof balances>) {
  const { alice, bob } = yield* balances;
  assert.strictEqual(alice.usdc - before.alice.usdc, 100_000_000n);
  assert.strictEqual(bob.ether - before.bob.ether, 5n * 10n ** 17n);
  assert.strictEqual(bob.usdt - before.bob.usdt, 30_250_000n);
});

export const paidNobody = Effect.fnUntraced(function* (before: Effect.Success<typeof balances>) {
  assert.deepStrictEqual(yield* balances, before);
});
