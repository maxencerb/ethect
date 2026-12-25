import { NodeServices } from "@effect/platform-node";
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem, Layer, Schema, Stream } from "effect";
import { FetchHttpClient } from "effect/http";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { Transport } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { AnvilNode } from "../../src/testing.ts";
import { alone } from "../harness/transports.ts";

const Platform = NodeServices.layer;

/** Runs `effect` over HTTP against the node at `url`. */
const over = (url: string) =>
  Effect.provide(alone(Transport.http(url)).pipe(Layer.provide(FetchHttpClient.layer)));

/** Whether the node at `url` still answers. */
const answers = (url: string) =>
  Eth.chainId().pipe(
    over(url),
    Effect.as(true),
    Effect.catchReason("TransportError", "Unreachable", () => Effect.succeed(false)),
  );

const directoryOf = (node: AnvilNode.AnvilNode["Service"]) =>
  node.ipcPath.slice(0, node.ipcPath.lastIndexOf("/"));

describe("AnvilNode", () => {
  it.live("is a node for as long as its scope is open, and leaves nothing behind", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const node = yield* Effect.scoped(
        Effect.gen(function* () {
          const node = yield* AnvilNode.make({ args: ["--chain-id", "1337"] });
          assert.strictEqual(yield* Eth.chainId().pipe(over(node.httpUrl)), 1337);
          assert.isTrue(yield* fs.exists(node.ipcPath));
          return node;
        }),
      );
      assert.isFalse(yield* answers(node.httpUrl));
      assert.isFalse(yield* fs.exists(directoryOf(node)));
    }).pipe(Effect.provide(Platform)),
  );

  it.live("starts nodes that do not share a port, a socket or a chain", () =>
    Effect.gen(function* () {
      const [first, second] = yield* Effect.all([AnvilNode.make(), AnvilNode.make()], {
        concurrency: "unbounded",
      });
      assert.notStrictEqual(first.httpUrl, second.httpUrl);
      assert.notStrictEqual(first.ipcPath, second.ipcPath);
      const [from, to] = yield* Eth.accounts().pipe(over(first.httpUrl));
      yield* Eth.sendTransactionSync({ from: from!, to: to!, value: 1n }).pipe(over(first.httpUrl));
      assert.strictEqual(yield* Eth.blockNumber().pipe(over(first.httpUrl)), 1n);
      assert.strictEqual(yield* Eth.blockNumber().pipe(over(second.httpUrl)), 0n);
    }).pipe(Effect.scoped, Effect.provide(Platform)),
  );

  it.live("finds a node told to listen on every address", () =>
    Effect.gen(function* () {
      const node = yield* AnvilNode.make({ args: ["--host", "0.0.0.0"] });
      assert.match(node.httpUrl, /^http:\/\/127\.0\.0\.1:\d+$/);
      assert.strictEqual(yield* Eth.chainId().pipe(over(node.httpUrl)), 31337);
    }).pipe(Effect.scoped, Effect.provide(Platform)),
  );

  it.live("says how to install anvil when the binary is missing", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(AnvilNode.make({ binary: "no-such-anvil" }));
      assert.strictEqual(error._tag, "AnvilError");
      assert.include(error.message, 'Could not find the anvil binary "no-such-anvil"');
      assert.include(error.message, "foundryup");
    }).pipe(Effect.scoped, Effect.provide(Platform)),
  );

  it.live("reports what anvil printed when it exits instead of listening", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(AnvilNode.make({ args: ["--no-such-flag"] }));
      assert.include(error.message, "exited with code");
      assert.include(error.output, "--no-such-flag");
    }).pipe(Effect.scoped, Effect.provide(Platform)),
  );

  // The case no finalizer can cover: the process that started anvil is killed
  // outright, as a test runner is by Ctrl-C or by a CI timeout.
  it.live.each(["SIGKILL", "SIGINT"] as const)(
    "takes anvil and its files down when its owner dies of %s",
    (signal) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const owner = yield* spawner.spawn(
          ChildProcess.make("node", [new URL("../harness/orphan.ts", import.meta.url).pathname]),
        );
        const node = yield* owner.stdout.pipe(
          Stream.decodeText(),
          Stream.splitLines,
          Stream.runHead,
          Effect.flatMap(Effect.fromOption),
          Effect.flatMap(Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown))),
          Effect.map((node) => node as AnvilNode.AnvilNode["Service"]),
        );
        assert.isTrue(yield* answers(node.httpUrl));

        yield* owner.kill({ killSignal: signal });
        // nothing tells this process when the orphan is gone: it asks until it is
        yield* Effect.repeat(answers(node.httpUrl), { until: (alive) => !alive });
        yield* Effect.repeat(fs.exists(directoryOf(node)), { until: (exists) => !exists });
      }).pipe(Effect.scoped, Effect.provide(Platform)),
  );
});
