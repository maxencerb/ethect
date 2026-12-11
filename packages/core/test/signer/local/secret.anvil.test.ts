import { inspect } from "node:util";
import { NodeServices } from "@effect/platform-node";
import { assert, describe, it } from "@effect/vitest";
import { Effect, Exit, Layer, Logger, Redacted, Scope, Tracer } from "effect";
import { FetchHttpClient } from "effect/http";
import * as Secp256k1 from "../../../src/crypto/Secp256k1.ts";
import { Signer, Signing, Transport } from "../../../src/index.ts";
import { Anvil } from "../../../src/rpc.ts";
import { AnvilNode } from "../../../src/testing.ts";
import { accounts } from "../../crypto/keys.ts";
import * as Fixtures from "../../crypto/typedData.fixtures.ts";
import * as Probe from "../../fixtures/contracts/Probe.ts";
import { anvil } from "../../harness/anvil.ts";
import { deploy } from "../../harness/deploy.ts";
import { marker, observed, written } from "../../harness/leaks.ts";
import { ANVIL, bob, fail, pay, probe, receipts, sent, submit } from "./kit.ts";
import { alone } from "../../harness/transports.ts";

// The secret of these tests is the key of anvil's sixth account. Its own
// digits are the marker: whatever writes them anywhere has leaked the key.
const holder = accounts[5]!;
const digits = holder.hex.slice(2);

/** The key in every way it could be written: its digits, either half of them, its bytes as numbers. */
const forms = [digits, digits.slice(0, 32), digits.slice(32), Array.from(holder.key).join(",")];

/** Nothing in `text` is the key. Spaces are no hiding place: an inspected array has some. */
const assertNoKey = (text: string) => {
  const squeezed = text.replaceAll(/\s+/g, "").toLowerCase();
  for (const form of forms) assert.notInclude(squeezed, form);
};

/** Nothing that was written, logged or recorded holds the key, and the test did look. */
const assertSealed = (seen: {
  readonly written: string;
  readonly logs: string;
  readonly spans: string;
}) => {
  assertNoKey(seen.written);
  assertNoKey(seen.logs);
  assertNoKey(seen.spans);
  assert.include(seen.logs, "The call failed");
};

/** Everything a value shows of itself. A bigint is written as its digits, where JSON has no word for it. */
const shown = (value: unknown) =>
  [
    String(value),
    JSON.stringify(value, (_, held: unknown) => (typeof held === "bigint" ? `${held}n` : held)),
    inspect(value, { depth: Infinity, showHidden: true }),
  ].join("\n");

/**
 * Runs an effect that works, as an application that logs what it gets and
 * traces its calls does. Gives what it gave, with all that was logged and
 * every span that was recorded.
 */
const watched = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const logs: Array<string> = [];
    const spans: Array<Tracer.Span> = [];
    const native = yield* Tracer.Tracer;
    const tracer = Tracer.make({
      span: (options) => {
        const span = native.span(options);
        spans.push(span);
        return span;
      },
    });
    const capture = (format: Logger.Logger<unknown, string>) =>
      Logger.map(format, (line) => void logs.push(line));
    const value = yield* effect.pipe(
      Effect.tap((value) => Effect.logInfo("The call gave", shown(value))),
      Effect.provide(Logger.layer([capture(Logger.formatJson), capture(Logger.formatLogFmt)])),
      Effect.provideService(Tracer.Tracer, tracer),
    );
    return {
      value,
      logs: logs.join("\n"),
      spans: spans.map((span) => inspect(span, { depth: Infinity, showHidden: true })).join("\n"),
    };
  });

const secret = Redacted.make(holder.hex, { label: "deployer" });
const Holder = Signer.privateKey(secret);

/** A call of these tests that fails: what it needs, and that its failure has a tag. */
type Failing = Effect.Effect<
  unknown,
  { readonly _tag: string },
  Signer.Signer | Signer.Sender | Transport.Transport
>;

anvil("the key of a local signer stays secret", (it) => {
  it.effect("in all it gives when everything works", () =>
    Effect.gen(function* () {
      const seen = yield* watched(
        Effect.gen(function* () {
          const signer = yield* Signer.Signer;
          const sender = yield* Signer.Sender;
          const pending = yield* sent(holder.address, [pay(bob.address), pay(bob.address)]);
          return {
            signer,
            sender,
            address: yield* Signer.address,
            capabilities: yield* Signer.capabilities(),
            message: yield* Signer.signMessage("hello"),
            typed: yield* Signer.signTypedData(Fixtures.permit),
            signed: yield* sender.signTransaction(holder.address, pay(bob.address), {}),
            pending,
            receipts: yield* receipts(pending),
          };
        }),
      );
      assert.strictEqual(seen.value.address, holder.address);
      assert.strictEqual(seen.value.receipts.length, 2);
      assertNoKey(shown(seen.value));
      assertNoKey(seen.logs);
      assertNoKey(seen.spans);
      // and the test did look: what it gave was logged, and its requests were recorded
      assert.include(seen.logs, seen.value.signed.raw);
      assert.include(seen.spans, "eth_sendRawTransaction");
    }).pipe(Effect.provide(Holder)),
  );

  it.effect("when the account has no funds, a call reverts, or it is asked what it cannot do", () =>
    Effect.gen(function* () {
      const contract = yield* deploy(Probe);
      yield* Anvil.setBalance(holder.address, 0n);
      const failures: Record<string, Failing> = {
        // refused by the node, when it is sent
        noFunds: submit(holder.address, [pay(bob.address)], { transaction: { gas: 21_000n } }),
        // found by the estimate, of one call and of several
        revert: submit(holder.address, [probe(contract, fail)]),
        reverts: submit(holder.address, [pay(bob.address, 0n), probe(contract, fail)]),
        signedRevert: Signer.Sender.use((signer) =>
          signer.signTransaction(holder.address, probe(contract, fail), {}),
        ),
        otherAccount: submit(bob.address, [pay(holder.address)]),
        otherChain: submit(holder.address, [pay(bob.address)], { chainId: 1 }),
        asOne: submit(holder.address, [pay(bob.address), pay(bob.address)], { atomic: true }),
        type: submit(holder.address, [pay(bob.address)], { transaction: { type: "eip4844" } }),
        fees: submit(holder.address, [pay(bob.address)], {
          transaction: { maxFeePerGas: 1n, maxPriorityFeePerGas: 2n },
        }),
        typedData: Signer.signTypedData({ ...Fixtures.permit, primaryType: "Missing" }),
        handle: Signer.Sender.use((signer) =>
          signer.status({
            _tag: "Handle",
            kind: "eip5792",
            id: "1",
            from: holder.address,
            chainId: ANVIL,
          }),
        ),
      };
      const tags: Record<string, string> = {};
      for (const [name, failure] of Object.entries(failures)) {
        const seen = yield* observed(failure);
        tags[name] = seen.error._tag;
        assertSealed(seen);
      }
      assert.deepStrictEqual(tags, {
        noFunds: "RpcError",
        revert: "EstimateReverted",
        reverts: "EstimateReverted",
        signedRevert: "RpcError",
        otherAccount: "SignerError",
        otherChain: "SignerError",
        asOne: "TxUnsupported",
        type: "TxUnsupported",
        fees: "SignerError",
        typedData: "SignerError",
        handle: "SignerError",
      });
    }).pipe(Effect.provide(Holder)),
  );
});

describe("the key of a local signer stays secret", () => {
  it.live("when the node is down", () =>
    Effect.gen(function* () {
      const life = yield* Scope.make();
      const node = yield* Scope.provide(AnvilNode.make(), life);
      const transport = alone(Transport.http(node.httpUrl)).pipe(
        Layer.provide(FetchHttpClient.layer),
      );
      yield* Effect.gen(function* () {
        yield* sent(holder.address, [pay(bob.address)]);
        yield* Scope.close(life, Exit.void);
        const failures: ReadonlyArray<Failing> = [
          submit(holder.address, [pay(bob.address)]),
          Signer.Sender.use((signer) =>
            signer.signTransaction(holder.address, pay(bob.address), {}),
          ),
        ];
        for (const failure of failures) {
          const seen = yield* observed(failure);
          assert.strictEqual(seen.error._tag, "TransportError");
          assertSealed(seen);
        }
      }).pipe(Effect.provide([transport, Holder]));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("when the signer, its layer or the key itself is printed", () =>
    Effect.gen(function* () {
      const signer = yield* Signer.Signer.pipe(Effect.provide(Holder));
      const sender = yield* Signer.Sender.pipe(Effect.provide(Holder));
      const values = [signer, sender, Holder, secret, Signer.all(Holder), { key: secret }];
      for (const value of [...values, Signing.privateKey(secret)]) {
        assertNoKey(shown(value));
      }
      assert.strictEqual(JSON.stringify(secret), '"<redacted:deployer>"');
    }),
  );

  it.effect("and a value that is no key fails the layer, without a word of it", () =>
    Effect.gen(function* () {
      const order = Secp256k1.order.toString(16);
      const noKeys: ReadonlyArray<unknown> = [
        marker,
        `0x${marker}`,
        "",
        "0x",
        // zero, the order of the curve, and above it
        `0x${"00".repeat(32)}`,
        `0x${order}`,
        `0x${"ff".repeat(32)}`,
        // a byte short, a byte long, a digit that is none, a space in front
        `0x${digits.slice(2)}`,
        `0x${digits}ab`,
        `0x${digits.slice(1)}g`,
        ` 0x${digits}`,
        // what a caller without types could wrap
        7,
        undefined,
        { toString: 1 },
        holder.key,
      ];
      for (const value of noKeys) {
        const layer = Signer.privateKey(Redacted.make(value as string));
        const error = yield* Effect.flip(Signer.accounts.pipe(Effect.provide(layer)));
        assert.strictEqual(error._tag, "SignerError");
        assert.strictEqual(error.reason, "InvalidKey");
        assert.strictEqual(
          error.message,
          "Expected a private key: 32 bytes of hex, with or without the 0x prefix, above zero and below the order of secp256k1",
        );
        assert.notInclude(written(error), marker);
        assert.notInclude(written(error), order);
        assertNoKey(written(error));
      }
      // what is not wrapped at all is no key either
      const bare = Signer.privateKey(holder.hex as never);
      const error = yield* Effect.flip(Signer.accounts.pipe(Effect.provide(bare)));
      assert.strictEqual(error.reason, "InvalidKey");
      assertNoKey(written(error));
    }),
  );

  it.effect("a key that is wiped once the layer is built signs nothing more", () =>
    Effect.gen(function* () {
      const wiped = Redacted.make(holder.hex);
      const error = yield* Effect.gen(function* () {
        assert.strictEqual(yield* Signer.address, holder.address);
        yield* Signer.signMessage("hello");
        Redacted.wipeUnsafe(wiped);
        return yield* Effect.flip(Signer.signMessage("hello"));
      }).pipe(Effect.provide(Signer.privateKey(wiped)));
      assert.strictEqual(error._tag === "SignerError" && error.reason, "InvalidKey");
      assertNoKey(written(error));
    }),
  );
});
