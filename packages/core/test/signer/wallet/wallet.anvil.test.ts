import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { decodeFunctionResult, encodeFunctionData, keccak256, parseTransaction } from "viem";
import { Address, type Eip1193, Hex, Signer, type Tx } from "../../../src/index.ts";
import { Eth, Txpool } from "../../../src/rpc.ts";
import { TestWallet } from "../../../src/testing.ts";
import { accounts } from "../../crypto/keys.ts";
import * as fixtures from "../../crypto/typedData.fixtures.ts";
import * as Probe from "../../fixtures/contracts/Probe.ts";
import { anvil, everyPushTransport } from "../../harness/anvil.ts";
import * as Chain from "../../harness/chain.ts";
import { deploy } from "../../harness/deploy.ts";
import * as WalletProvider from "../../harness/walletProvider.ts";
import { fields, parsed } from "../parsed.ts";
import { over, tagged } from "./scripted.ts";

const ANVIL = 31337;

/** The first two accounts of the node: the keys of `accounts`. */
const [{ address: alice, viem }, { address: bob }] = accounts as [
  (typeof accounts)[number],
  (typeof accounts)[number],
];

/** An address as a request has it: in EIP-55. */
const wire = Address.checksum;

/** A user who says no to the requests given, and yes to the rest. Every prompt is kept. */
const user = (...refused: ReadonlyArray<string>) => {
  const prompts: Array<string> = [];
  return {
    prompts,
    approve: ({ method }: { readonly method: string }) =>
      Effect.sync(() => {
        prompts.push(method);
        return !refused.includes(method);
      }),
  };
};

const data = {
  set: (value: bigint) =>
    encodeFunctionData({ abi: Probe.abi, functionName: "set", args: [value] }),
  fail: encodeFunctionData({ abi: Probe.abi, functionName: "fail" }),
  pay: encodeFunctionData({ abi: Probe.abi, functionName: "pay" }),
};

/** The value the probe holds. */
const valueOf = (probe: Address.Address) =>
  Effect.map(
    Eth.call({ to: probe, data: encodeFunctionData({ abi: Probe.abi, functionName: "value" }) }),
    (data) => decodeFunctionResult({ abi: Probe.abi, functionName: "value", data }),
  );

/** A write and a payment to the probe, as a signer receives them. */
const twoCalls = (probe: Address.Address) => [
  { to: probe, data: data.set(7n), value: 0n },
  { to: probe, data: data.pay, value: 5n },
];

/** What was asked of the wallet, method by method. */
const asked = (wallet: TestWallet.TestWallet) =>
  Effect.map(wallet.requests, (requests) => requests.map((request) => request.method));

/**
 * The fixture with every kind of value, without its struct that holds itself:
 * anvil refuses such a type ("circular dependency"), which a wallet may too.
 */
const flat: Signer.TypedData = (() => {
  const { chain: _chain, links: _links, ...message } = fixtures.everything.message;
  const fields = fixtures.everything.types["Everything"]!;
  const Everything = fields.filter((field) => !field.type.startsWith("Link"));
  return { ...fixtures.everything, types: { Everything }, message };
})();

anvil("Signer.wallet: one call", (it) => {
  it.effect("is sent and mined when the user approves", () =>
    Effect.gen(function* () {
      const probe = yield* deploy(Probe);
      const wallet = yield* TestWallet.make({ accounts: [alice], permitted: true });
      const signer = yield* over(wallet.provider);
      const pending = yield* signer.submit({
        calls: [{ to: probe, data: data.set(7n), value: 0n }],
        atomic: false,
        from: alice,
        chainId: ANVIL,
      });
      assert.strictEqual(pending._tag, "Transactions");
      const [hash] = pending._tag === "Transactions" ? pending.hashes : [];
      const receipt = yield* Chain.mined(hash!);
      assert.strictEqual(receipt.from, alice);
      assert.strictEqual(receipt.status, "success");
      // the reads of the application go to its node, never through the wallet
      assert.strictEqual(yield* valueOf(probe), 7n);
      assert.deepStrictEqual(yield* wallet.requests, [
        { method: "eth_chainId", params: [] },
        {
          method: "eth_sendTransaction",
          params: [
            {
              from: wire(alice),
              chainId: "0x7a69",
              to: wire(probe),
              data: data.set(7n),
              value: "0x0",
            },
          ],
        },
      ]);
    }),
  );

  it.effect("is the call, with the fees of a transaction that was read and given whole", () =>
    Effect.gen(function* () {
      const wallet = yield* TestWallet.make({ accounts: [alice], permitted: true });
      const signer = yield* over(wallet.provider);
      const pending = yield* signer.submit({
        calls: [{ to: bob, data: "0x", value: 5n }],
        atomic: false,
        from: alice,
        chainId: ANVIL,
        fields: parsed,
      });
      const { transactionHash } = yield* Chain.mined((pending as Tx.Transactions).hashes[0]!);
      const mined = (yield* Eth.getTransactionByHash(transactionHash))!;
      assert.deepStrictEqual([mined.to, mined.value, mined.input], [bob, 5n, "0x"]);
      assert.strictEqual(mined.type === "eip1559" && mined.chainId, ANVIL);
      assert.deepStrictEqual(
        mined.type === "eip1559" && [mined.gas, mined.maxFeePerGas, mined.maxPriorityFeePerGas],
        [fields.gas, fields.maxFeePerGas, fields.maxPriorityFeePerGas],
      );
    }),
  );

  it.effect("is SignerRejected when the user refuses, and nothing was sent", () =>
    Effect.gen(function* () {
      const refusing = user("eth_sendTransaction");
      const wallet = yield* TestWallet.make({
        accounts: [alice],
        permitted: true,
        approve: refusing.approve,
      });
      const signer = yield* over(wallet.provider);
      yield* Chain.automine(false);
      const error = yield* Effect.flip(
        signer.submit({
          calls: [{ to: bob, data: "0x", value: 1n }],
          atomic: false,
          from: alice,
          chainId: ANVIL,
        }),
      );
      assert.strictEqual(error._tag, "SignerRejected");
      assert.deepStrictEqual(refusing.prompts, ["eth_sendTransaction"]);
      assert.strictEqual((yield* Txpool.status()).pending, 0);
      assert.strictEqual(yield* Eth.getTransactionCount(alice, "pending"), 0);
    }),
  );

  it.effect("fails as a value for an account the wallet does not hold, or once it is gone", () =>
    Effect.gen(function* () {
      const wallet = yield* TestWallet.make({ accounts: [alice], permitted: true });
      const signer = yield* over(wallet.provider);
      const transfer = (from: Address.Address) =>
        Effect.flip(
          signer.submit({
            calls: [{ to: bob, data: "0x", value: 1n }],
            atomic: false,
            from,
            chainId: ANVIL,
          }),
        );
      assert.deepStrictEqual(yield* signer.accounts, [alice]);
      assert.strictEqual(tagged(yield* transfer(bob)), "SignerError Unauthorized");
      yield* wallet.disconnect;
      assert.strictEqual(tagged(yield* transfer(alice)), "SignerError Disconnected");
      assert.strictEqual((yield* Effect.flip(signer.accounts)).reason._tag, "Disconnected");
    }),
  );
});

anvil("Signer.wallet: several calls", (it) => {
  it.effect("are one transaction of a wallet that batches: pending, then included", () =>
    Effect.gen(function* () {
      const probe = yield* deploy(Probe);
      const asking = user();
      const wallet = yield* TestWallet.make({
        accounts: [alice],
        permitted: true,
        approve: asking.approve,
      });
      const signer = yield* over(wallet.provider);
      yield* Chain.automine(false);
      const calls = twoCalls(probe);
      const pending = yield* signer.submit({
        calls,
        atomic: true,
        from: alice,
        chainId: ANVIL,
        id: "0xfeed",
      });
      const handle: Tx.Handle = {
        _tag: "Handle",
        kind: "eip5792",
        id: "0xfeed",
        from: alice,
        chainId: ANVIL,
      };
      assert.deepStrictEqual(pending, handle);
      // one prompt for both calls
      assert.deepStrictEqual(asking.prompts, ["wallet_sendCalls"]);
      assert.deepStrictEqual((yield* wallet.requests).at(-1), {
        method: "wallet_sendCalls",
        params: [
          {
            version: "2.0.0",
            id: "0xfeed",
            from: wire(alice),
            chainId: "0x7a69",
            atomicRequired: true,
            calls: [
              { to: wire(probe), data: data.set(7n), value: "0x0" },
              { to: wire(probe), data: data.pay, value: "0x5" },
            ],
          },
        ],
      });

      assert.deepStrictEqual(yield* signer.status(handle), { _tag: "Pending" });
      yield* Chain.mine();
      const status = yield* signer.status(handle);
      assert.strictEqual(status._tag, "Included");
      const hashes = status._tag === "Included" ? status.hashes : [];
      assert.strictEqual(hashes.length, 1);
      // the hash is enough: the receipt is the node's to give
      const receipt = yield* Chain.mined(hashes[0]!);
      assert.strictEqual(receipt.from, alice);
      assert.strictEqual(yield* valueOf(probe), 7n);
      assert.strictEqual(yield* Eth.getBalance(probe, "latest"), 5n);
    }),
  );

  it.effect("say reverted, with the hash, when one of them reverts", () =>
    Effect.gen(function* () {
      const probe = yield* deploy(Probe);
      const wallet = yield* TestWallet.make({ accounts: [alice], permitted: true });
      const signer = yield* over(wallet.provider);
      const calls = [
        { to: probe, data: data.set(7n), value: 0n },
        { to: probe, data: data.fail, value: 0n },
      ];
      const pending = yield* signer.submit({ calls, atomic: true, from: alice, chainId: ANVIL });
      assert.strictEqual(pending._tag, "Handle");
      if (pending._tag !== "Handle") return;
      // an id of the signer's own making: 32 bytes
      assert.match(pending.id, /^0x[0-9a-f]{64}$/);
      const status = yield* Effect.repeat(signer.status(pending), {
        until: (status) => status._tag !== "Pending",
      });
      assert.strictEqual(status._tag, "Reverted");
      const [hash] = status._tag === "Reverted" ? status.hashes : [];
      assert.strictEqual((yield* Chain.mined(hash!)).status, "reverted");
      assert.strictEqual(yield* valueOf(probe), 0n);
    }),
  );

  it.effect("say nothing sure when the transaction left the pool", () =>
    Effect.gen(function* () {
      const probe = yield* deploy(Probe);
      const wallet = yield* TestWallet.make({ accounts: [alice], permitted: true });
      const signer = yield* over(wallet.provider);
      yield* Chain.automine(false);
      const pending = yield* signer.submit({
        calls: twoCalls(probe),
        atomic: true,
        from: alice,
        chainId: ANVIL,
      });
      assert.strictEqual(pending._tag, "Handle");
      if (pending._tag !== "Handle") return;
      const queued = yield* Eth.getBlockByNumber("pending", false);
      yield* Chain.drop(queued!.transactions[0]!);
      // the wallet gave up on it, which proves nothing: it may still be mined
      const gaveUp = yield* Effect.flip(signer.status(pending));
      assert.strictEqual(tagged(gaveUp), "SignerError UnknownBatch");
      assert.include(gaveUp.message, "gave up on the batch");
      // nor can it say where a batch it never had stands
      const unknown = yield* Effect.flip(signer.status({ ...pending, id: "0x00" }));
      assert.strictEqual(tagged(unknown), "SignerError UnknownBatch");
    }),
  );

  it.effect("ask the user to upgrade a wallet that is ready, then to send", () =>
    Effect.gen(function* () {
      const probe = yield* deploy(Probe);
      const asking = user();
      const wallet = yield* TestWallet.make({
        accounts: [alice],
        permitted: true,
        atomic: "ready",
        approve: asking.approve,
      });
      const signer = yield* over(wallet.provider);
      assert.strictEqual((yield* signer.capabilities(alice, ANVIL)).atomic, "ready");
      const pending = yield* signer.submit({
        calls: twoCalls(probe),
        atomic: true,
        from: alice,
        chainId: ANVIL,
      });
      assert.strictEqual(pending._tag, "Handle");
      assert.deepStrictEqual(asking.prompts, ["upgrade", "wallet_sendCalls"]);
    }),
  );

  it.effect("fail with upgradeRejected when that user declines the upgrade", () =>
    Effect.gen(function* () {
      const probe = yield* deploy(Probe);
      const declining = user("upgrade");
      const wallet = yield* TestWallet.make({
        accounts: [alice],
        permitted: true,
        atomic: "ready",
        approve: declining.approve,
      });
      const signer = yield* over(wallet.provider);
      yield* Chain.automine(false);
      const error = yield* Effect.flip(
        signer.submit({ calls: twoCalls(probe), atomic: true, from: alice, chainId: ANVIL }),
      );
      assert.strictEqual(tagged(error), "TxUnsupported UpgradeRejected");
      assert.deepStrictEqual(declining.prompts, ["upgrade"]);
      assert.strictEqual((yield* Txpool.status()).pending, 0);
    }),
  );

  for (const atomic of ["unsupported", "none"] as const) {
    it.effect(`fail with TxUnsupported atomic on a wallet that is ${atomic}`, () =>
      Effect.gen(function* () {
        const probe = yield* deploy(Probe);
        const wallet = yield* TestWallet.make({ accounts: [alice], permitted: true, atomic });
        const signer = yield* over(wallet.provider);
        yield* Chain.automine(false);
        assert.strictEqual((yield* signer.capabilities(alice, ANVIL)).atomic, "unsupported");
        const error = yield* Effect.flip(
          signer.submit({ calls: twoCalls(probe), atomic: true, from: alice, chainId: ANVIL }),
        );
        assert.strictEqual(tagged(error), "TxUnsupported Atomic");
        // the wallet was asked, and said no
        assert.deepStrictEqual(yield* asked(wallet), [
          "wallet_getCapabilities",
          "eth_chainId",
          "wallet_sendCalls",
        ]);
        assert.strictEqual((yield* Txpool.status()).pending, 0);
      }),
    );
  }

  it.effect("fail on a capability the wallet lacks, unless it is optional", () =>
    Effect.gen(function* () {
      const wallet = yield* TestWallet.make({ accounts: [alice], permitted: true });
      const signer = yield* over(wallet.provider);
      const sponsored = (optional: boolean) =>
        signer.submit({
          calls: [{ to: bob, data: "0x", value: 1n }],
          atomic: true,
          from: alice,
          chainId: ANVIL,
          capabilities: { paymasterService: { url: "https://paymaster.example", optional } },
        });
      assert.strictEqual(tagged(yield* Effect.flip(sponsored(false))), "TxUnsupported Capability");
      const pending = yield* sponsored(true);
      assert.strictEqual(pending._tag, "Handle");
    }),
  );

  it.effect("give the same handle for the same id, and send once", () =>
    Effect.gen(function* () {
      const probe = yield* deploy(Probe);
      const wallet = yield* TestWallet.make({ accounts: [alice], permitted: true });
      const signer = yield* over(wallet.provider);
      const submit = signer.submit({
        calls: twoCalls(probe),
        atomic: true,
        from: alice,
        chainId: ANVIL,
        id: "0x1d",
      });
      const first = yield* submit;
      assert.deepStrictEqual(yield* submit, first);
      const status = yield* Effect.repeat(signer.status(first as never), {
        until: (status) => status._tag !== "Pending",
      });
      assert.strictEqual(status._tag, "Included");
      // the deployment, then one transaction for the batch: not two
      assert.strictEqual(yield* Eth.getTransactionCount(alice, "latest"), 2);
    }),
  );
});

anvil("Signer.wallet: a wallet on another chain", (it) => {
  const transfer = {
    calls: [{ to: bob, data: "0x" as Hex.Hex, value: 1n }],
    atomic: false,
    from: alice,
    chainId: ANVIL,
  };

  it.effect("is brought to the chain of the transaction, then signs", () =>
    Effect.gen(function* () {
      const asking = user();
      const wallet = yield* TestWallet.make({
        accounts: [alice],
        permitted: true,
        approve: asking.approve,
      });
      const signer = yield* over(wallet.provider);
      yield* wallet.setChain(1);
      const pending = yield* signer.submit(transfer);
      assert.strictEqual(pending._tag, "Transactions");
      assert.deepStrictEqual(asking.prompts, ["wallet_switchEthereumChain", "eth_sendTransaction"]);
      assert.deepStrictEqual((yield* wallet.requests).slice(0, 3), [
        { method: "eth_chainId", params: [] },
        { method: "wallet_switchEthereumChain", params: [{ chainId: "0x7a69" }] },
        { method: "eth_chainId", params: [] },
      ]);
      // it is there for the next one, which is asked where it is and no more
      yield* signer.submit(transfer);
      assert.deepStrictEqual(yield* asked(wallet), [
        "eth_chainId",
        "wallet_switchEthereumChain",
        "eth_chainId",
        "eth_sendTransaction",
        "eth_chainId",
        "eth_sendTransaction",
      ]);
    }),
  );

  it.effect("that its user moves as it is asked refuses the transaction: nothing is sent", () =>
    Effect.gen(function* () {
      const asking = user();
      const wallet = yield* TestWallet.make({
        accounts: [alice],
        permitted: true,
        chains: [ANVIL, 1],
        approve: asking.approve,
      });
      // the user picks another chain in the wallet, after ethect asked which one it is on
      const moving: Eip1193.Provider = {
        ...wallet.provider,
        request: async (request) => {
          if (request.method === "eth_sendTransaction") await Effect.runPromise(wallet.setChain(1));
          return wallet.provider.request(request);
        },
      };
      const signer = yield* over(moving);
      const error = yield* Effect.flip(signer.submit(transfer));
      assert.strictEqual(tagged(error), "SignerError ChainMismatch");
      assert.deepStrictEqual(asking.prompts, []);
      assert.strictEqual(yield* Eth.getTransactionCount(alice, "pending"), 0);
    }),
  );

  it.effect('fails with ChainMismatch under "fail", and is not asked to switch', () =>
    Effect.gen(function* () {
      const wallet = yield* TestWallet.make({ accounts: [alice], permitted: true });
      const signer = yield* over(wallet.provider, { onWrongChain: "fail" });
      // the user leaves for another chain
      yield* wallet.setChain(1);
      yield* Chain.automine(false);
      const error = yield* Effect.flip(signer.submit(transfer));
      assert.strictEqual(tagged(error), "SignerError ChainMismatch");
      assert.deepStrictEqual(yield* asked(wallet), ["eth_chainId"]);
      assert.strictEqual((yield* Txpool.status()).pending, 0);
      // they come back, and the same call signs
      yield* wallet.setChain(ANVIL);
      assert.strictEqual((yield* signer.submit(transfer))._tag, "Transactions");
      assert.deepStrictEqual(yield* asked(wallet), [
        "eth_chainId",
        "eth_chainId",
        "eth_sendTransaction",
      ]);
    }),
  );

  it.effect("fails with UnknownChain when the wallet does not have that chain", () =>
    Effect.gen(function* () {
      const wallet = yield* TestWallet.make({ accounts: [alice], permitted: true, chains: [1] });
      const signer = yield* over(wallet.provider);
      const error = yield* Effect.flip(signer.submit(transfer));
      assert.strictEqual(tagged(error), "SignerError UnknownChain");
      assert.strictEqual(
        error.message,
        `The wallet does not know chain ${ANVIL}: Connection.switchChain(chain) offers to add it`,
      );
      assert.notInclude(yield* asked(wallet), "eth_sendTransaction");
    }),
  );

  it.effect("fails with SignerRejected when the user refuses to switch", () =>
    Effect.gen(function* () {
      const refusing = user("wallet_switchEthereumChain");
      const wallet = yield* TestWallet.make({
        accounts: [alice],
        permitted: true,
        approve: refusing.approve,
      });
      const signer = yield* over(wallet.provider);
      yield* wallet.setChain(1);
      yield* Chain.automine(false);
      const error = yield* Effect.flip(signer.submit(transfer));
      assert.strictEqual(error._tag, "SignerRejected");
      assert.deepStrictEqual(refusing.prompts, ["wallet_switchEthereumChain"]);
      assert.strictEqual((yield* Txpool.status()).pending, 0);
    }),
  );
});

anvil("Signer.wallet: capabilities and listeners", (it) => {
  it.effect(
    "asks capabilities once, keeps them after chainChanged, and asks again after accountsChanged",
    () =>
      Effect.gen(function* () {
        const wallet = yield* TestWallet.make({ accounts: [alice], permitted: true });
        const signer = yield* over(wallet.provider);
        const expected: Signer.Capabilities = {
          atomic: "supported",
          unattended: false,
          all: { atomic: { status: "supported" } },
        };
        assert.deepStrictEqual(yield* signer.capabilities(alice, ANVIL), expected);
        assert.deepStrictEqual(yield* signer.capabilities(alice, ANVIL), expected);
        assert.deepStrictEqual(yield* wallet.requests, [
          { method: "wallet_getCapabilities", params: [wire(alice), ["0x7a69"]] },
        ]);
        // the chain is in what they are kept by: another chain of the wallet changes nothing
        yield* wallet.setChain(1);
        yield* signer.capabilities(alice, ANVIL);
        assert.strictEqual((yield* wallet.requests).length, 1);
        yield* wallet.setAccounts([alice, bob]);
        yield* signer.capabilities(alice, ANVIL);
        yield* signer.capabilities(alice, ANVIL);
        assert.strictEqual((yield* wallet.requests).length, 2);
      }),
  );

  it.effect("leaves no listener on the provider once the layer's scope closes", () =>
    Effect.gen(function* () {
      const wallet = yield* TestWallet.make({ accounts: [alice], permitted: true });
      const events = ["accountsChanged", "message"];
      const listeners = Effect.forEach(events, wallet.listenerCount);
      const during = yield* Effect.andThen(Signer.accounts, listeners).pipe(
        Effect.provide(Signer.wallet(wallet.provider)),
      );
      // nothing is subscribed to: it hears of accounts, and of no message
      assert.deepStrictEqual(during, [1, 0]);
      assert.deepStrictEqual(yield* listeners, [0, 0]);
    }),
  );
});

anvil("Signer.wallet: signing without sending", (it) => {
  it.effect("signs a message as the account's key does", () =>
    Effect.gen(function* () {
      const wallet = yield* TestWallet.make({ accounts: [alice], permitted: true });
      const signer = yield* over(wallet.provider);
      const raw = Hex.fromUtf8("hello");
      assert.strictEqual(
        yield* signer.signMessage(alice, raw),
        yield* Effect.promise(() => viem.signMessage({ message: { raw } })),
      );
      const refusing = yield* TestWallet.make({
        accounts: [alice],
        permitted: true,
        approve: user("personal_sign").approve,
      });
      const error = yield* Effect.flip((yield* over(refusing.provider)).signMessage(alice, raw));
      assert.strictEqual(error._tag, "SignerRejected");
    }),
  );

  for (const [name, typedData] of Object.entries({ ...fixtures.all, everything: flat })) {
    it.effect(`signs typed data as the account's key does: ${name}`, () =>
      Effect.gen(function* () {
        // on the chain of the node, and it knows mainnet, which most of the fixtures are for
        const wallet = yield* TestWallet.make({
          accounts: [alice],
          permitted: true,
          chains: [ANVIL, 1],
        });
        const signer = yield* over(wallet.provider);
        // anvil hashes the JSON with code of its own: the same signature is the same digest
        assert.strictEqual(
          yield* signer.signTypedData(alice, typedData),
          yield* Effect.promise(() => viem.signTypedData(typedData as never)),
        );
      }),
    );
  }

  it.effect("brings the wallet to the chain typed data is for, before it signs", () =>
    Effect.gen(function* () {
      const asking = user();
      const wallet = yield* TestWallet.make({
        accounts: [alice],
        permitted: true,
        chains: [ANVIL, 1],
        approve: asking.approve,
      });
      const signer = yield* over(wallet.provider);
      // a permit for mainnet, asked of a wallet that is elsewhere
      yield* signer.signTypedData(alice, fixtures.permit);
      assert.deepStrictEqual(asking.prompts, [
        "wallet_switchEthereumChain",
        "eth_signTypedData_v4",
      ]);
      assert.deepStrictEqual(yield* asked(wallet), [
        "eth_chainId",
        "wallet_switchEthereumChain",
        "eth_chainId",
        "eth_signTypedData_v4",
      ]);
      // typed data for no chain leaves the wallet where it is, and asks nothing of its chain
      yield* signer.signTypedData(alice, flat);
      assert.deepStrictEqual((yield* asked(wallet)).slice(4), ["eth_signTypedData_v4"]);

      // a wallet that does not know the chain, and one that may not be moved
      const elsewhere = yield* TestWallet.make({ accounts: [alice], permitted: true });
      const unknown = yield* Effect.flip(
        (yield* over(elsewhere.provider)).signTypedData(alice, fixtures.permit),
      );
      assert.strictEqual(tagged(unknown), "SignerError UnknownChain");
      const strict = yield* over(elsewhere.provider, { onWrongChain: "fail" });
      const mismatch = yield* Effect.flip(strict.signTypedData(alice, fixtures.permit));
      assert.strictEqual(tagged(mismatch), "SignerError ChainMismatch");
      assert.notInclude(yield* asked(elsewhere), "eth_signTypedData_v4");
    }),
  );
});

everyPushTransport("Signer.wallet over a provider that relays to a node", (it) => {
  it.effect("signs a transaction that the node then takes, with the nonce it has", () =>
    Effect.gen(function* () {
      // most wallets have no `eth_signTransaction`, `TestWallet` included: the node signs here
      const signer = yield* over(yield* WalletProvider.make);
      yield* Chain.transfer;
      const signed = yield* signer.signTransaction(
        alice,
        { to: bob, data: "0x", value: 1n },
        { gas: 21_000n },
      );
      const parsed = parseTransaction(signed.raw);
      assert.deepStrictEqual(signed, {
        raw: signed.raw,
        hash: keccak256(signed.raw),
        nonce: 1,
        from: alice,
        chainId: ANVIL,
      });
      assert.strictEqual(parsed.nonce, 1);
      assert.strictEqual(parsed.gas, 21_000n);
      // nothing was sent: the account's nonce has not moved
      assert.strictEqual(yield* Eth.getTransactionCount(alice, "pending"), 1);
      assert.strictEqual(yield* Eth.sendRawTransaction(signed.raw), signed.hash);
      assert.strictEqual((yield* Chain.mined(signed.hash)).from, alice);
    }),
  );

  it.effect("sends a transaction that is mined, and signs a message", () =>
    Effect.gen(function* () {
      const signer = yield* over(yield* WalletProvider.make);
      assert.deepStrictEqual((yield* signer.accounts).slice(0, 2), [alice, bob]);
      const pending = yield* signer.submit({
        calls: [{ to: bob, data: "0x", value: 1n }],
        atomic: false,
        from: alice,
        chainId: ANVIL,
      });
      assert.strictEqual(pending._tag, "Transactions");
      const [hash] = pending._tag === "Transactions" ? pending.hashes : [];
      const receipt = yield* Chain.mined(hash!);
      assert.strictEqual(receipt.from, alice);
      assert.strictEqual(receipt.to, bob);

      const raw = Hex.fromUtf8("hello");
      assert.strictEqual(
        yield* signer.signMessage(alice, raw),
        yield* Effect.promise(() => viem.signMessage({ message: { raw } })),
      );
      // a node has no EIP-5792: the wallet it stands for takes no batch
      assert.strictEqual((yield* signer.capabilities(alice, ANVIL)).atomic, "unsupported");
    }),
  );
});
