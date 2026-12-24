/**
 * An app and a wallet of this package, with a node: what `Tx.send` of the app sends is signed by the
 * key of the wallet, on the other side of a relay.
 */
import { NodeServices } from "@effect/platform-node";
import { assert, layer } from "@effect/vitest";
import { Context, Effect, Layer, Redacted } from "effect";
import { FetchHttpClient } from "effect/http";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Address from "@ethect/core/Address";
import * as Chain from "@ethect/core/Chain";
import * as Signature from "@ethect/core/Signature";
import * as Signer from "@ethect/core/Signer";
import * as Transport from "@ethect/core/Transport";
import * as Tx from "@ethect/core/Tx";
import * as Eth from "@ethect/core/rpc/Eth";
import { AnvilNode } from "@ethect/core/testing";
import { WalletConnect } from "../../src/index.ts";
import { Relay } from "../../src/relay.ts";
import { Wallet } from "../../src/wallet.ts";
import { metadata } from "../harness/app.ts";
import { scripted } from "../harness/signing.ts";

// the first two accounts of anvil, whose keys everybody knows
const KEY = Redacted.make("0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80");
const alice = Address.makeUnsafe("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266");
const bob = Address.makeUnsafe("0x70997970C51812dc3A010C7d01b50e0d17dc79C8");

/** The guide's: the fee of a transaction, fixed before the question. */
const priced = (request: Wallet.Request) =>
  Effect.gen(function* () {
    const { ask } = request;
    if (ask._tag !== "Transaction" || !ask.sends) return request;
    const { call, fields, from } = ask;
    const gas = fields.gas ?? (yield* Eth.estimateGas({ ...call, from, to: call.to ?? null }));
    const maxFeePerGas = 2n * (yield* Eth.gasPrice());
    return { ...request, ask: { ...ask, fields: { ...fields, gas, maxFeePerGas } } };
  }).pipe(
    Transport.on(request.chainId),
    Effect.timeout("5 seconds"),
    Effect.orElseSucceed(() => request),
  );

class Anvil extends Context.Service<Anvil, Chain.Chain>()("test/Anvil") {}

const node = Layer.effect(Anvil)(
  AnvilNode.AnvilNode.useSync(({ httpUrl }) =>
    Chain.make({
      id: 31337,
      name: "Anvil",
      nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
      rpc: { http: [httpUrl] },
      local: true,
    }),
  ),
).pipe(Layer.provide(AnvilNode.layer()), Layer.provide(NodeServices.layer));

/** The node, as the only chain of the app and of the wallet. */
const chains = Layer.unwrap(
  Anvil.useSync((anvil) => Layer.merge(Transport.layer(anvil), Transport.chains([anvil]))),
).pipe(Layer.provideMerge(node), Layer.provide(FetchHttpClient.layer));

const sides = Layer.unwrap(
  Anvil.useSync((anvil) =>
    Layer.mergeAll(
      WalletConnect.onRelay({ metadata, chains: [anvil] }),
      Wallet.onRelay({ metadata }),
    ),
  ),
).pipe(Layer.provide([Relay.memory, KeyValueStore.layerMemory]));

layer(Layer.provideMerge(sides, chains), { excludeTestServices: true })(
  "an app and a wallet",
  (it) => {
    it.effect("sign and send together", () =>
      Effect.gen(function* () {
        const anvil = yield* Anvil;
        yield* Wallet.unattended({ chains: [anvil] }).pipe(
          Effect.provide(Signer.privateKey(KEY)),
          Effect.forkScoped,
        );
        const { approval, uri } = yield* WalletConnect.connect();
        yield* Wallet.pair(uri);
        const session = yield* approval;

        yield* Effect.gen(function* () {
          assert.deepStrictEqual(yield* Signer.accounts, [alice]);
          const signature = yield* Signer.signMessage("Hello");
          assert.strictEqual(yield* Signature.recoverMessage("Hello", signature), alice);

          const receipt = yield* Tx.send({ to: bob, value: 5n });
          assert.strictEqual(receipt.status, "success");
          const transaction = yield* Eth.getTransactionByHash(receipt.transactionHash);
          assert.strictEqual(transaction?.from, alice);
          assert.strictEqual(transaction?.value, 5n);

          // a key takes one call at a time: the app is told so, and sends each on its own
          const both = [
            { to: bob, value: 1n },
            { to: bob, value: 2n },
          ];
          assert.lengthOf(yield* Tx.send(both), 2);
          const together = yield* Effect.flip(Tx.send(both, { batch: "atomic" }));
          assert.strictEqual(together._tag, "TxUnsupported");

          // more than there is: the node says so, and nothing is out
          const poor = yield* Effect.flip(Tx.send({ to: bob, value: 10n ** 30n }));
          assert.propertyVal(poor, "_tag", "SignerError");
          assert.deepPropertyVal(poor, "reason", { _tag: "InsufficientFunds" });
        }).pipe(Effect.provide(session.signer));
      }),
    );

    it.effect("agree on the most a transaction costs: it is what was shown", () =>
      Effect.gen(function* () {
        const anvil = yield* Anvil;
        const shown: Array<Tx.Fields> = [];
        yield* Wallet.run({
          onProposal: ({ approve }) => approve({ chains: [anvil], accounts: [alice] }),
          onRequest: Effect.fnUntraced(function* (asked) {
            const request = yield* priced(asked);
            if (request.ask._tag === "Transaction") shown.push(request.ask.fields);
            yield* Wallet.answer(request);
          }),
        }).pipe(Effect.provide(Signer.privateKey(KEY)), Effect.forkScoped);
        const { approval, uri } = yield* WalletConnect.connect();
        yield* Wallet.pair(uri);
        const session = yield* approval;

        for (const fields of [{}, { gas: 1_000_000n }]) {
          const { transactionHash } = yield* Tx.send({ to: bob, value: 5n }, { fields }).pipe(
            Effect.provide(session.signer),
          );
          const sent = yield* Eth.getTransactionByHash(transactionHash);
          const [most] = shown.splice(0);
          assert.strictEqual(most?.gas, fields.gas ?? 21_000n);
          assert.strictEqual(sent?.gas, most?.gas);
          assert.strictEqual(sent?.type === "eip1559" && sent.maxFeePerGas, most?.maxFeePerGas);
        }

        // it would fail: the node has no gas for it, and the question is asked all the same
        const poor = yield* Tx.send({ to: bob, value: 10n ** 30n }).pipe(
          Effect.provide(session.signer),
          Effect.flip,
        );
        assert.strictEqual(poor._tag, "SignerError");
        assert.deepStrictEqual(shown, [{}]);
      }),
    );

    it.effect("agree on what was not sent, and on what nobody can say", () =>
      Effect.gen(function* () {
        const anvil = yield* Anvil;
        const gone = new Signer.Error({ reason: { _tag: "Disconnected" }, message: "Gone" });
        const why = [gone, new Tx.Lost({ reason: { _tag: "Unanswered" }, receipts: [] })];
        const { layer: signer } = scripted({ submit: () => Effect.fail(why.shift()!) });
        yield* Wallet.unattended({ chains: [anvil] }).pipe(
          Effect.provideService(Transport.Chains, yield* Transport.Chains),
          Effect.provide(signer),
          Effect.forkScoped,
        );
        const { approval, uri } = yield* WalletConnect.connect();
        yield* Wallet.pair(uri);
        const session = yield* approval;
        for (const [tag, reason] of [
          ["SignerError", "Unknown"],
          ["TxLost", "Unanswered"],
        ] as const) {
          const error = yield* Effect.flip(
            Tx.send({ to: bob }).pipe(Effect.provide(session.signer)),
          );
          assert.propertyVal(error, "_tag", tag);
          assert.deepPropertyVal(error, "reason", { _tag: reason });
        }
        assert.lengthOf(why, 0);
      }),
    );
  },
);
