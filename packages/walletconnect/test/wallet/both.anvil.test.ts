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
import * as AnvilRpc from "@ethect/core/rpc/Anvil";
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
/** Nobody else pays this one. */
const carol = Address.makeUnsafe(`0x${"ca".repeat(20)}`);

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
  Anvil.useSync((anvil) =>
    Layer.merge(
      Transport.layer(anvil.pipe(Transport.publicNode)),
      Transport.chains([anvil.pipe(Transport.publicNode)]),
    ),
  ),
).pipe(Layer.provide(FetchHttpClient.layer), Layer.provideMerge(node));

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
        const shown: Array<bigint> = [];
        const costs: Array<unknown> = [];
        /** The same request, had the app asked something else. */
        const others = Effect.fnUntraced(function* (request: Wallet.Request, maxFee: bigint) {
          const calls = [{ to: bob, data: "0x", value: 5n } as const];
          const several: Wallet.Request = {
            ...request,
            ask: {
              _tag: "Calls",
              from: alice,
              calls: [...calls, ...calls],
              atomicRequired: true,
              capabilities: {},
            },
          };
          const both = yield* Wallet.estimate(several);
          costs.push(both.request === several && both.maxFee > maxFee);
          // on a chain with no node: a message asks nothing of it
          const message: Wallet.Request = {
            ...request,
            chainId: 5,
            ask: { _tag: "Message", from: alice, message: "0x00" },
          };
          costs.push((yield* Wallet.estimate(message)).maxFee);
          costs.push((yield* Effect.flip(Wallet.estimate({ ...several, chainId: 5 })))._tag);
        });
        yield* Wallet.run({
          onProposal: ({ approve }) => approve({ chains: [anvil], accounts: [alice] }),
          onRequest: Effect.fnUntraced(function* (asked) {
            const { fee, maxFee, request } = yield* Wallet.estimate(asked);
            assert.isTrue(fee > 0n && fee <= maxFee);
            shown.push(maxFee);
            if (costs.length === 0) yield* others(asked, maxFee);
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
          assert.strictEqual(sent?.gas, fields.gas ?? 21_000n);
          assert.strictEqual(sent?.type === "eip1559" && sent.gas * sent.maxFeePerGas, most);
        }

        assert.deepStrictEqual(costs, [true, 0n, "TransportUnknownChain"]);

        // more than there is: what it costs is known all the same
        const poor = yield* Tx.send({ to: bob, value: 10n ** 30n }).pipe(
          Effect.provide(session.signer),
          Effect.flip,
        );
        assert.strictEqual(poor._tag, "SignerError");
        assert.lengthOf(shown, 1);
      }),
    );

    it.effect("lose no payment when another tab sends the same one before the next block", () =>
      Effect.gen(function* () {
        const anvil = yield* Anvil;
        yield* Wallet.run({
          onProposal: ({ approve }) => approve({ chains: [anvil], accounts: [alice] }),
          onRequest: Effect.fnUntraced(function* (asked) {
            const { request } = yield* Wallet.estimate(asked);
            yield* Wallet.answer(request);
          }),
        }).pipe(Effect.provide(Signer.privateKey(KEY)), Effect.forkScoped);
        const { approval, uri } = yield* WalletConnect.connect();
        yield* Wallet.pair(uri);
        const session = yield* approval;
        const pay = Tx.submit({ to: carol, value: 5n });
        const inOtherTab = pay.pipe(
          Effect.provide(Signer.privateKey(KEY)),
          Effect.provide(Layer.fresh(Transport.layer(anvil.pipe(Transport.publicNode)))),
          Effect.provide(FetchHttpClient.layer),
        );
        yield* Effect.acquireRelease(AnvilRpc.setAutomine(false), () =>
          Effect.ignore(AnvilRpc.setAutomine(true)),
        );
        yield* pay.pipe(Effect.provide(session.signer));
        yield* inOtherTab;
        yield* pay.pipe(Effect.provide(session.signer));
        yield* AnvilRpc.mine();
        assert.strictEqual(yield* Eth.getBalance(carol), 15n);
      }),
    );

    it.effect("send nothing while gas costs more than the limit around the wallet", () =>
      Effect.gen(function* () {
        const anvil = yield* Anvil;
        const limit = 2_000_000_000n;
        yield* Wallet.unattended({ chains: [anvil] }).pipe(
          Tx.limit(limit),
          Effect.provide(Signer.privateKey(KEY)),
          Effect.forkScoped,
        );
        const { approval, uri } = yield* WalletConnect.connect();
        yield* Wallet.pair(uri);
        const session = yield* approval;
        const pay = Tx.send({ to: bob, value: 5n }).pipe(Effect.provide(session.signer));

        yield* AnvilRpc.setNextBlockBaseFeePerGas(5n * limit);
        yield* AnvilRpc.mine();
        const before = yield* Eth.getBalance(bob);
        const { message } = yield* Effect.flip(pay);
        assert.include(message, "gas costs more than the wallet pays");
        assert.strictEqual(yield* Eth.getBalance(bob), before);

        yield* AnvilRpc.setNextBlockBaseFeePerGas(limit / 2n);
        yield* AnvilRpc.mine();
        const { transactionHash } = yield* pay;
        const paid = yield* Eth.getTransactionByHash(transactionHash);
        assert.isTrue(paid?.type === "eip1559" && paid.maxFeePerGas <= limit);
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
