import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer, Option, Redacted, Schedule } from "effect";
import { FetchHttpClient } from "effect/http";
import { generatePrivateKey } from "viem/accounts";
import { anvil } from "../../src/chains.ts";
import { Bundler, EntryPoint, Passkey, SmartAccount, UserOperation } from "../../src/erc4337.ts";
import { Delegation, Signer, Transport, Tx } from "../../src/index.ts";
import { Anvil, BundlerRpc, Eth } from "../../src/rpc.ts";
import { TestPasskey } from "../../src/testing.ts";
import { InsufficientBalance, Token } from "../contract/definitions.ts";
import { bob, ether, key, setup } from "../erc4337/kit.ts";
import { deploySimple, simple } from "../erc4337/simple.ts";
import { initCode } from "../harness/entryPoints.ts";
import { deploy } from "../harness/deploy.ts";

// A bundler people run, on a local anvil: that what it answers is read, that its refusals are
// told apart, and that an operation of each entry point goes through. `TestBundler` is what the
// other tests have; this says where a real one differs.
//
//   ETHECT_RPC_URL=<anvil> ETHECT_BUNDLER_URL=<bundler> vp run test:integration test/integration/bundler.test.ts
//
// The contracts are put on the chain first, and the bundler is waited for: one that needs the
// entry points to be there when it starts is started a moment after the tests are.

const url = process.env["ETHECT_RPC_URL"] ?? "";
const bundlerUrl = process.env["ETHECT_BUNDLER_URL"];
/** The entry points the bundler was started with. */
const versions = (process.env["ETHECT_BUNDLER_VERSIONS"] ?? "0.6,0.7,0.8").split(",");

const Node = Transport.layer(anvil.pipe(Transport.http(url)));
const Http = FetchHttpClient.layer;

/** An answer of the bundler, once it listens. */
const up = Effect.retry(BundlerRpc.supportedEntryPoints(), Schedule.spaced("1 second")).pipe(
  Effect.timeout("45 seconds"),
  Effect.provide(Transport.layer(anvil.pipe(Transport.http(bundlerUrl ?? "")))),
  Effect.provide(Http),
);

/** The entry points, the contracts of the accounts and a token, once for every test. */
const contracts = Effect.gen(function* () {
  const { token } = yield* setup;
  const simples = {
    "0.7": yield* deploySimple("0.7"),
    "0.8": yield* deploySimple("0.8"),
  };
  const account = yield* deploy({ creation: initCode("0.8", "Simple7702Account") });
  yield* Anvil.setCode(Delegation.simple7702.address, yield* Eth.getCode(account));
  yield* up;
  return { token, simples };
});

const Live = Bundler.layer(anvil.pipe(Transport.http(bundlerUrl ?? ""))).pipe(
  Layer.provideMerge(Node),
  Layer.provideMerge(Http),
);

const said: Array<string> = [];
const note = (line: string) => Effect.sync(() => said.push(line));

/** What a refusal is read as, with what the bundler said. */
const refusal = <A, E, R>(name: string, sending: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const error = yield* Effect.flip(sending);
    assert.instanceOf(error, Signer.Error);
    const refused = Option.getOrThrow(UserOperation.refused(error));
    yield* note(`${name}: ${refused.reason._tag} ${refused.code ?? "-"} ${refused.message}`);
    return refused;
  });

const funded = Effect.tap(Signer.address, (me) => Anvil.setBalance(me, ether));

/** A number no run before had: each test has an account of its own. */
let next = BigInt(Date.now());

describe.skipIf(bundlerUrl === undefined)("a bundler people run", { concurrent: false }, () => {
  let deployed: Effect.Success<typeof contracts>;

  it.live("is there, with its entry points", () =>
    Effect.gen(function* () {
      deployed = yield* contracts;
      const points = yield* Bundler.ask(BundlerRpc.supportedEntryPoints());
      const { fees } = yield* Bundler.Bundler;
      const { maxFeePerGas, maxPriorityFeePerGas } = yield* fees;
      yield* note(`entry points: ${points.join(", ")}`);
      yield* note(`fees: ${maxFeePerGas} ${maxPriorityFeePerGas}`);
    }).pipe(Effect.provide(Live)),
  );

  /** Sends twice from a new account, and reads what became of the second. */
  const twice = Effect.gen(function* () {
    const { token } = deployed;
    const me = yield* funded;
    const first = yield* Tx.send([Token(token).mint(me, 10n), Token(token).transfer(bob, 4n)]);
    assert.strictEqual(first[0]!.logs.length, 3);
    const pending = yield* Tx.submit(Token(token).transfer(bob, 1n));
    assert(pending._tag === "Handle");
    const [second] = yield* Tx.wait(pending);
    assert.strictEqual(second!.logs.length, 2);
    // every field of these is read, or fails the test
    const hash = pending.id as `0x${string}`;
    const receipt = yield* Bundler.ask(BundlerRpc.getUserOperationReceipt(hash));
    const found = yield* Bundler.ask(BundlerRpc.getUserOperationByHash(hash));
    assert.strictEqual(receipt!.receipt.transactionHash, second!.transactionHash);
    assert.strictEqual(found!.transactionHash, second!.transactionHash);
    // the call that has too little is found by the estimate, with the error of the token
    const reverted = yield* Effect.flip(Tx.send(Token(token).transfer(bob, 100n)));
    assert(reverted._tag === "TxReverted");
    assert.instanceOf(reverted.reason, InsufficientBalance);
    return me;
  });

  /** An account of the first key of anvil, as the signer of a program. */
  const over = (account: ReturnType<typeof SmartAccount.coinbase>) =>
    SmartAccount.signer(account).pipe(Layer.provide(Signer.privateKey(key(0))));

  it.live.skipIf(!versions.includes("0.6"))("runs a Coinbase account, on 0.6", () =>
    twice.pipe(
      Effect.provide(over(SmartAccount.coinbase({ nonce: next++ }))),
      Effect.provide(Live),
    ),
  );

  it.live.skipIf(!versions.includes("0.6"))("runs a Coinbase account of a passkey, on 0.6", () =>
    Effect.gen(function* () {
      const saved = yield* Passkey.create({ name: "Ada" });
      const Mine = SmartAccount.signer(SmartAccount.coinbasePasskey(saved));
      yield* Effect.provide(twice, Mine);
    }).pipe(Effect.provide(TestPasskey.layer()), Effect.provide(Live)),
  );

  for (const version of ["0.7", "0.8"] as const) {
    it.live.skipIf(!versions.includes(version))(`runs an account of one's own, on ${version}`, () =>
      Effect.suspend(() => {
        const Mine = SmartAccount.signer(simple(deployed.simples[version], next++)).pipe(
          Layer.provide(Signer.privateKey(key(0))),
        );
        return Effect.provide(twice, Mine);
      }).pipe(Effect.provide(Live)),
    );
  }

  it.live.skipIf(!versions.includes("0.8"))(
    "runs the account of a key, delegated by its first operation",
    () =>
      Effect.suspend(() => {
        const Mine = SmartAccount.signer(SmartAccount.simple7702()).pipe(
          Layer.provide(Signer.privateKey(Redacted.make(generatePrivateKey()))),
        );
        return Effect.gen(function* () {
          const me = yield* Effect.provide(twice, Mine);
          assert.deepStrictEqual(
            yield* Delegation.of(me),
            Option.some(Delegation.simple7702.address),
          );
        });
      }).pipe(Effect.provide(Live)),
  );

  /** Three sends at once from a new account: one puts it there, and the others wait for it. */
  const together = Effect.gen(function* () {
    const me = yield* funded;
    const mint = Tx.send(Token(deployed.token).mint(me, 1n));
    yield* Effect.all([mint, mint, mint], { concurrency: "unbounded" });
    assert.strictEqual(yield* Token(deployed.token).balanceOf(me), 3n);
  });

  it.live.skipIf(!versions.includes("0.6"))("runs the first sends of an account at once", () =>
    together.pipe(
      Effect.provide(over(SmartAccount.coinbase({ nonce: next++ }))),
      Effect.provide(Live),
    ),
  );

  it.live.skipIf(!versions.includes("0.8"))("and those of a key that delegates", () =>
    Effect.suspend(() => {
      const Mine = SmartAccount.signer(SmartAccount.simple7702()).pipe(
        Layer.provide(Signer.privateKey(Redacted.make(generatePrivateKey()))),
      );
      return Effect.provide(together, Mine);
    }).pipe(Effect.provide(Live)),
  );

  it.live.skipIf(!versions.includes("0.6"))("refuses, and says why", () =>
    Effect.gen(function* () {
      const { token } = deployed;
      const nonce = next++;
      const Mine = over(SmartAccount.coinbase({ nonce }));
      const mint = Token(token).mint(bob, 1n);
      const poor = yield* refusal("nothing to pay with", Effect.provide(Tx.send(mint), Mine));
      assert.strictEqual(poor.reason._tag, "CannotPay");
      assert.match(poor.message, /has 0 ETH on Anvil, and this operation needs up to 0\.0\d+ ETH/);
      const me = yield* Effect.provide(funded, Mine);
      const cheap = yield* refusal(
        "one wei per gas",
        Tx.send(mint, { fields: { maxFeePerGas: 1n, maxPriorityFeePerGas: 1n } }).pipe(
          Effect.provide(Mine),
        ),
      );
      assert.strictEqual(cheap.reason._tag, "Fees");
      yield* Effect.provide(Tx.send(mint), Mine);
      const stranger = SmartAccount.signer(
        SmartAccount.coinbase({ existing: { address: me, ownerIndex: 0 } }),
      ).pipe(Layer.provide(Signer.privateKey(key(1))));
      const wrong = yield* refusal("signed by another", Effect.provide(Tx.send(mint), stranger));
      assert.strictEqual(wrong.reason._tag, "Signature");
      // the same nonce again: that of an operation in a block
      const account = yield* SmartAccount.coinbase({ nonce }).pipe(
        Effect.provide(Signer.privateKey(key(0))),
      );
      const operation = yield* UserOperation.prepare(account, [mint]);
      const again = { ...operation, nonce: operation.nonce - 1n };
      const spent = yield* UserOperation.sign(account, again).pipe(
        Effect.flatMap((signed) => UserOperation.send(EntryPoint.v06, signed)),
        Effect.flip,
      );
      assert(spent._tag === "UserOperationRefused");
      yield* note(
        `a nonce that is used: ${spent.reason._tag} ${spent.code ?? "-"} ${spent.message}`,
      );
      assert.strictEqual(spent.reason._tag, "Nonce");
      // and given twice before a block: known already
      const signed = yield* UserOperation.sign(account, operation);
      const hash = yield* UserOperation.send(EntryPoint.v06, signed);
      assert.strictEqual(yield* UserOperation.send(EntryPoint.v06, signed), hash);
    }).pipe(Effect.provide(Live)),
  );

  it("said", () => {
    console.log(said.join("\n"));
  });
});
