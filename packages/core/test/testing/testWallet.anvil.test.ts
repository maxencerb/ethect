import { assert } from "@effect/vitest";
import { DateTime, Deferred, Effect, Exit, Fiber, Layer, Queue, Scope, Stream } from "effect";
import { decodeFunctionResult, encodeFunctionData } from "viem";
import {
  Address,
  Connection,
  Eip1193,
  type Hash,
  Hex,
  Transport,
  Wallets,
} from "../../src/index.ts";
import { Anvil, Eth, Txpool, Wallet, type WalletCapabilities } from "../../src/rpc.ts";
import { Siwe } from "../../src/siwe.ts";
import { TestSigner, TestWallet } from "../../src/testing.ts";
import * as Probe from "../fixtures/contracts/Probe.ts";
import { anvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import { deploy } from "../harness/deploy.ts";

const ANVIL = 31337;

/** The first two accounts of the node. */
const users = Effect.map(Eth.accounts(), ([alice, bob]) => ({ alice: alice!, bob: bob! }));

/** Runs a program as an app does: every request goes to the wallet. */
const through = (wallet: TestWallet.TestWallet) => Effect.provide(Eip1193.layer(wallet.provider));

/** The code a wallet refuses a request with. */
const refusal = <A, E extends { readonly _tag: string }, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.map(Effect.flip(effect), (error) => ("code" in error ? error.code : error._tag));

/** A user who says no to the methods given, and yes to the rest. Every prompt is kept. */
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

const set = (value: bigint) =>
  encodeFunctionData({ abi: Probe.abi, functionName: "set", args: [value] });
const fail = encodeFunctionData({ abi: Probe.abi, functionName: "fail" });
const pay = encodeFunctionData({ abi: Probe.abi, functionName: "pay" });

/** The value the probe holds. */
const valueOf = (probe: Address.Address) =>
  Effect.map(
    Eth.call({ to: probe, data: encodeFunctionData({ abi: Probe.abi, functionName: "value" }) }),
    (data) => decodeFunctionResult({ abi: Probe.abi, functionName: "value", data }),
  );

/** A batch for the wallet to send as one: version 2.0.0, on anvil's chain, all or nothing. */
const batch = (
  from: Address.Address,
  calls: ReadonlyArray<{ to: Address.Address; data?: Hex.Hex; value?: bigint }>,
  more: { readonly id?: string; readonly capabilities?: WalletCapabilities.Request } = {},
) =>
  Wallet.sendCalls({
    version: "2.0.0",
    chainId: ANVIL,
    atomicRequired: true,
    from,
    calls,
    ...more,
  });

/** The status of a batch, asked for until it is no longer pending. */
const settled = (id: string) =>
  Effect.repeat(Wallet.getCallsStatus(id), { until: ({ status }) => status !== 100 });

/** Waits for a listener of the wallet's event: a stream registers its own when it starts to run. */
const listening = (wallet: TestWallet.TestWallet, event: string) =>
  Effect.repeat(Effect.andThen(Effect.yieldNow, wallet.listenerCount(event)), {
    until: (count) => count > 0,
  });

anvil("TestWallet: accounts and chain", (it) => {
  it.effect("gives its accounts when the user agrees, and 4001 when they do not", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const wallet = yield* TestWallet.make({ accounts: [alice, bob] });
      assert.deepStrictEqual(yield* Wallet.requestAccounts().pipe(through(wallet)), [alice, bob]);

      const asking = user();
      const refusing = user("eth_requestAccounts");
      const stranger = { accounts: [alice], permitted: false };
      const closed = yield* TestWallet.make({ ...stranger, approve: refusing.approve });
      assert.strictEqual(yield* refusal(Wallet.requestAccounts()).pipe(through(closed)), 4001);
      assert.strictEqual(yield* Wallet.chainId().pipe(through(closed)), ANVIL);
      assert.deepStrictEqual(refusing.prompts, ["eth_requestAccounts"]);

      // A page that was given the accounts has them again: the user is asked once.
      const open = yield* TestWallet.make({ ...stranger, approve: asking.approve });
      yield* Wallet.requestAccounts().pipe(through(open));
      assert.deepStrictEqual(yield* Wallet.requestAccounts().pipe(through(open)), [alice]);
      assert.deepStrictEqual(asking.prompts, ["eth_requestAccounts"]);
    }),
  );

  it.effect("switches to a chain it knows, and answers 4902 for another", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const wallet = yield* TestWallet.make({ accounts: [alice], chains: [ANVIL, 10] });
      const changes = yield* Eip1193.chainChanged(wallet.provider).pipe(
        Stream.take(1),
        Stream.runCollect,
        Effect.forkChild,
      );
      yield* listening(wallet, "chainChanged");

      assert.strictEqual(
        yield* refusal(Wallet.switchEthereumChain({ chainId: 1 })).pipe(through(wallet)),
        4902,
      );
      yield* Wallet.switchEthereumChain({ chainId: 10 }).pipe(through(wallet));
      assert.strictEqual(yield* Wallet.chainId().pipe(through(wallet)), 10);
      assert.deepStrictEqual(yield* Fiber.join(changes), [10]);
    }),
  );

  it.effect("starts on the first chain it is given, and knows the node's only when told", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const elsewhere = yield* TestWallet.make({ accounts: [alice], chains: [1] });
      assert.strictEqual(yield* Wallet.chainId().pipe(through(elsewhere)), 1);
      assert.strictEqual(
        yield* refusal(Wallet.switchEthereumChain({ chainId: ANVIL })).pipe(through(elsewhere)),
        4902,
      );
      // told nothing, it knows the node's chain: a user who went elsewhere can be brought back
      const wallet = yield* TestWallet.make({ accounts: [alice] });
      yield* wallet.setChain(1);
      yield* Wallet.switchEthereumChain({ chainId: ANVIL }).pipe(through(wallet));
      assert.strictEqual(yield* Wallet.chainId().pipe(through(wallet)), ANVIL);
    }),
  );

  it.effect("asks before it shows a token, and answers true", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const usdc = { type: "ERC20", options: { address: bob, symbol: "USDC", decimals: 6 } };
      const watching = Wallet.watchAsset(usdc);
      const wallet = yield* TestWallet.make({ accounts: [alice] });
      assert.isTrue(yield* watching.pipe(through(wallet)));
      const refusing = user("wallet_watchAsset");
      const closed = yield* TestWallet.make({ accounts: [alice], approve: refusing.approve });
      assert.strictEqual(yield* refusal(watching).pipe(through(closed)), 4001);
      assert.deepStrictEqual(refusing.prompts, ["wallet_watchAsset"]);
    }),
  );

  it.effect("sends and reads nothing on a chain its node is not on, and says why", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const all = user();
      const wallet = yield* TestWallet.make({
        accounts: [alice],
        chains: [10, ANVIL],
        approve: all.approve,
      });
      const paying = Wallet.sendTransaction({ to: bob, value: 1n }).pipe(through(wallet));
      const batching = Wallet.sendCalls({
        version: "2.0.0",
        chainId: 10,
        atomicRequired: true,
        calls: [{ to: bob, value: 1n }],
      }).pipe(through(wallet));
      const reading = Eth.getBalance(bob, "latest").pipe(through(wallet));
      for (const effect of [paying, batching, reading]) {
        const error = yield* Effect.flip<unknown, { readonly message: string }, never>(effect);
        assert.propertyVal(error, "code", 4901);
        assert.include(
          error.message,
          "The test wallet is on chain 10 and its only node is on chain 31337: TestWallet.onChains gives it a node on each",
        );
      }
      assert.deepStrictEqual(all.prompts, []);
      assert.strictEqual(yield* Eth.getTransactionCount(alice, "pending"), 0);
      // a message is signed on any chain, and what it sends goes out once it is back
      yield* Wallet.personalSign("0x1234", alice).pipe(through(wallet));
      yield* wallet.setChain(ANVIL);
      yield* paying;
      assert.strictEqual(yield* Eth.getTransactionCount(alice, "pending"), 1);
    }),
  );

  it.effect("lacks the same methods of a wallet on every chain, and asks no node", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const wallet = yield* TestWallet.make({ accounts: [alice], chains: [ANVIL, 10] });
      const connecting = refusal(Wallet.connect({ version: "1", capabilities: {} }));
      for (const chainId of [ANVIL, 10]) {
        yield* wallet.setChain(chainId);
        const showing = refusal(Wallet.showCallsStatus("0x1"));
        assert.strictEqual(yield* connecting.pipe(through(wallet)), 4200);
        assert.strictEqual(yield* showing.pipe(through(wallet)), 4200);
      }
    }),
  );

  it.effect("waits for a user who takes their time, one window at a time", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const windows = yield* Queue.unbounded<string>();
      const answers = yield* Queue.unbounded<boolean>();
      const wallet = yield* TestWallet.make({
        accounts: [alice],
        atomic: "ready",
        signIn: true,
        approve: ({ method }) => Effect.andThen(Queue.offer(windows, method), Queue.take(answers)),
      });
      const paying = batch(alice, [{ to: bob, data: "0x", value: 1n }]).pipe(through(wallet));

      // the upgrade is a window of its own, and the calls wait for the second
      const sending = yield* Effect.forkChild(paying);
      assert.strictEqual(yield* Queue.take(windows), "upgrade");
      yield* Queue.offer(answers, true);
      assert.strictEqual(yield* Queue.take(windows), "wallet_sendCalls");
      assert.strictEqual(yield* Eth.getTransactionCount(alice, "pending"), 0);
      yield* Queue.offer(answers, true);
      yield* Fiber.join(sending);
      assert.strictEqual(yield* Eth.getTransactionCount(alice, "pending"), 1);

      // a no is a no. The account is upgraded: one window
      yield* Queue.offer(answers, false);
      assert.strictEqual(yield* refusal(paying), 4001);
      assert.strictEqual(yield* Queue.take(windows), "wallet_sendCalls");

      // what opens no window waits for nobody
      yield* Wallet.accounts().pipe(through(wallet));
      const elsewhere = Wallet.switchEthereumChain({ chainId: 10 }).pipe(through(wallet));
      assert.strictEqual(yield* refusal(elsewhere), 4902);
      yield* Queue.offer(answers, true);
      yield* Wallet.connect({ version: "1" }).pipe(through(wallet));
      yield* Wallet.requestAccounts().pipe(through(wallet));
      assert.deepStrictEqual(yield* Queue.takeAll(windows), ["wallet_connect"]);
    }),
  );

  it.effect("asks before it switches, and before it adds a chain", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const refusing = user("wallet_switchEthereumChain", "wallet_addEthereumChain");
      const closed = yield* TestWallet.make({
        accounts: [alice],
        chains: [ANVIL, 10],
        approve: refusing.approve,
      });
      const switching = Wallet.switchEthereumChain({ chainId: 10 });
      assert.strictEqual(yield* refusal(switching).pipe(through(closed)), 4001);
      assert.strictEqual(yield* Wallet.chainId().pipe(through(closed)), ANVIL);
      const adding = Wallet.addEthereumChain({ chainId: 1 });
      assert.strictEqual(yield* refusal(adding).pipe(through(closed)), 4001);
      assert.strictEqual(
        yield* refusal(Wallet.switchEthereumChain({ chainId: 1 })).pipe(through(closed)),
        4902,
      );

      const wallet = yield* TestWallet.make({ accounts: [alice] });
      yield* adding.pipe(through(wallet));
      // adding a chain does not switch to it
      assert.strictEqual(yield* Wallet.chainId().pipe(through(wallet)), ANVIL);
      yield* Wallet.switchEthereumChain({ chainId: 1 }).pipe(through(wallet));
      assert.strictEqual(yield* Wallet.chainId().pipe(through(wallet)), 1);
    }),
  );

  it.effect("opens no window for the chain it is on, and one to go to a chain it has", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const all = user();
      const wallet = yield* TestWallet.make({
        accounts: [alice],
        chains: [ANVIL, 10],
        approve: all.approve,
      });
      const moves: Array<string> = [];
      wallet.provider.on("chainChanged", (id) => void moves.push(String(id)));
      yield* Effect.gen(function* () {
        yield* Wallet.switchEthereumChain({ chainId: ANVIL });
        yield* Wallet.addEthereumChain({ chainId: ANVIL });
        assert.deepStrictEqual([all.prompts, moves], [[], []]);
        // it has nothing to add: its user is asked to go there
        yield* Wallet.addEthereumChain({ chainId: 10 });
        assert.deepStrictEqual(all.prompts, ["wallet_addEthereumChain"]);
        assert.strictEqual(yield* Wallet.chainId(), 10);
        yield* Wallet.switchEthereumChain({ chainId: 10 });
        assert.deepStrictEqual(moves, ["0xa"]);
        assert.lengthOf(all.prompts, 1);
      }).pipe(through(wallet));
    }),
  );
});

anvil("TestWallet: permissions", (it) => {
  const eth_accounts = {};
  const accountsOnly = (value: ReadonlyArray<Address.Address>) => [
    { parentCapability: "eth_accounts", caveats: [{ type: "restrictReturnedAccounts", value }] },
  ];

  it.effect("are given back by the page, which then reads no account and signs nothing", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const wallet = yield* TestWallet.make({ accounts: [alice] });
      const told: Array<unknown> = [];
      wallet.provider.on("accountsChanged", (accounts) => void told.push(accounts));
      yield* Effect.gen(function* () {
        assert.deepStrictEqual(yield* Wallet.getPermissions(), accountsOnly([alice]));
        // another permission is not that one
        yield* Wallet.revokePermissions({ "endowment:permitted-chains": {} });
        assert.deepStrictEqual(yield* Wallet.accounts(), [alice]);

        yield* Wallet.revokePermissions({ eth_accounts });
        yield* Wallet.revokePermissions({ eth_accounts });
        assert.deepStrictEqual(told, [[]]);
        assert.deepStrictEqual(yield* Wallet.accounts(), []);
        assert.deepStrictEqual(yield* Wallet.getPermissions(), []);
        assert.strictEqual(yield* refusal(Wallet.personalSign("0x00", alice)), 4100);
        const transfer = Wallet.sendTransaction({ from: alice, to: bob, value: 1n });
        assert.strictEqual(yield* refusal(transfer), 4100);
        // the user changes account in the wallet: the page has no business with it
        yield* wallet.setAccounts([alice]);
        assert.deepStrictEqual(told, [[]]);

        assert.deepStrictEqual(yield* Wallet.requestAccounts(), [alice]);
        assert.deepStrictEqual(yield* Wallet.accounts(), [alice]);
      }).pipe(through(wallet));
    }),
  );

  it.effect("are asked of the user, each time", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const asking = user();
      const wallet = yield* TestWallet.make({ accounts: [alice], approve: asking.approve });
      const request = Wallet.requestPermissions({ eth_accounts }).pipe(through(wallet));
      assert.deepStrictEqual(yield* request, accountsOnly([alice]));
      assert.deepStrictEqual(yield* request, accountsOnly([alice]));
      assert.strictEqual(asking.prompts.length, 2);
      // one more permission takes none away
      const chains = Wallet.requestPermissions({ "endowment:permitted-chains": {} });
      yield* chains.pipe(through(wallet));
      assert.deepStrictEqual(yield* Wallet.accounts().pipe(through(wallet)), [alice]);
      const refusing = user("wallet_requestPermissions");
      const closed = yield* TestWallet.make({ accounts: [alice], approve: refusing.approve });
      const refused = refusal(Wallet.requestPermissions({ eth_accounts })).pipe(through(closed));
      assert.strictEqual(yield* refused, 4001);
    }),
  );
});

anvil("TestWallet: signing and sending", (it) => {
  it.effect("sends a transaction the user approves", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const asked = user();
      const wallet = yield* TestWallet.make({ accounts: [alice], approve: asked.approve });
      const hash = yield* Wallet.sendTransaction({ to: bob, value: 1n }).pipe(through(wallet));
      // no `from`: the wallet's first account sends
      assert.strictEqual((yield* Chain.mined(hash)).from, alice);
      assert.deepStrictEqual(asked.prompts, ["eth_sendTransaction"]);
    }),
  );

  it.effect("sends nothing when the user refuses, or for an account it does not hold", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const refusing = user("eth_sendTransaction");
      const wallet = yield* TestWallet.make({ accounts: [alice], approve: refusing.approve });
      yield* Chain.automine(false);
      const transfer = (from: Address.Address) =>
        refusal(Wallet.sendTransaction({ from, to: bob, value: 1n })).pipe(through(wallet));
      assert.strictEqual(yield* transfer(alice), 4001);
      assert.strictEqual(yield* transfer(bob), 4100);
      // the user is not asked about an account that is not theirs
      assert.deepStrictEqual(refusing.prompts, ["eth_sendTransaction"]);
      assert.strictEqual((yield* Txpool.status()).pending, 0);
    }),
  );

  it.effect("sends for the chain it is on, and refuses a transaction for another", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const asked = user();
      const wallet = yield* TestWallet.make({
        accounts: [alice],
        chains: [ANVIL, 10],
        approve: asked.approve,
      });
      const pay = (chainId: number) =>
        Wallet.sendTransaction({ from: alice, to: bob, value: 1n, chainId });
      const refused = yield* Effect.flip(pay(10)).pipe(through(wallet));
      assert.strictEqual(refused._tag === "RpcError" && refused.code, -32602);
      assert.deepStrictEqual(asked.prompts, []);
      const hash = yield* pay(ANVIL).pipe(through(wallet));
      assert.strictEqual((yield* Chain.mined(hash)).from, alice);
      // it moved, to a chain it has no node on
      yield* wallet.setChain(10);
      assert.strictEqual(yield* refusal(pay(ANVIL)).pipe(through(wallet)), -32602);
      const nodeless = yield* Effect.flip(pay(10)).pipe(through(wallet));
      assert.include(nodeless.message, "TestWallet.onChains");
    }),
  );

  it.effect("signs a message and typed data as the node does, when the user agrees", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const message = Hex.fromUtf8("hello");
      const typedData = JSON.stringify({
        types: {
          EIP712Domain: [{ name: "name", type: "string" }],
          Mail: [{ name: "contents", type: "string" }],
        },
        primaryType: "Mail",
        domain: { name: "ethect" },
        message: { contents: "hello" },
      });
      const wallet = yield* TestWallet.make({ accounts: [alice] });
      assert.strictEqual(
        yield* Wallet.personalSign(message, alice).pipe(through(wallet)),
        yield* Wallet.personalSign(message, alice),
      );
      assert.strictEqual(
        yield* Wallet.signTypedDataV4(alice, typedData).pipe(through(wallet)),
        yield* Wallet.signTypedDataV4(alice, typedData),
      );
      assert.strictEqual(
        yield* refusal(Wallet.personalSign(message, bob)).pipe(through(wallet)),
        4100,
      );

      const refusing = user("personal_sign", "eth_signTypedData_v4");
      const closed = yield* TestWallet.make({ accounts: [alice], approve: refusing.approve });
      assert.strictEqual(
        yield* refusal(Wallet.personalSign(message, alice)).pipe(through(closed)),
        4001,
      );
      assert.strictEqual(
        yield* refusal(Wallet.signTypedDataV4(alice, typedData)).pipe(through(closed)),
        4001,
      );
    }),
  );

  it.effect("connects and signs in with one prompt, when it is one that does", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const someone = user();
      const wallet = yield* TestWallet.make({
        accounts: [alice, bob],
        approve: someone.approve,
        signIn: true,
      });
      const fields = {
        domain: "app.example.com",
        uri: "https://app.example.com",
        nonce: "32891756",
        statement: "Sign in to Example.",
      };
      const times = {
        issuedAt: "2026-01-31T12:00:00.000Z",
        expirationTime: "2026-01-31T12:10:00.000Z",
      };
      const signInWithEthereum = { version: "1", chainId: "0xa", ...fields, ...times };
      const { accounts } = yield* Wallet.connect({
        version: "1",
        capabilities: { signInWithEthereum },
      }).pipe(through(wallet));
      const { text } = yield* Siwe.make({
        ...fields,
        address: alice,
        chainId: 10,
        issuedAt: DateTime.makeUnsafe(times.issuedAt),
        expirationTime: DateTime.makeUnsafe(times.expirationTime),
      });
      const signature = yield* Wallet.personalSign(Hex.fromUtf8(text), alice);
      assert.deepStrictEqual(accounts, [
        { address: alice, capabilities: { signInWithEthereum: { message: text, signature } } },
        { address: bob, capabilities: {} },
      ]);
      // the page has the accounts: it is given them again without a prompt
      assert.deepStrictEqual(yield* Wallet.requestAccounts().pipe(through(wallet)), [alice, bob]);
      assert.deepStrictEqual(someone.prompts, ["wallet_connect"]);
    }),
  );

  it.effect("connects with `wallet_connect` alone, refuses it with 4001, or does not have it", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const connect = Wallet.connect({ version: "1" });
      const wallet = yield* TestWallet.make({ accounts: [alice], signIn: true });
      assert.deepStrictEqual(yield* connect.pipe(through(wallet)), {
        accounts: [{ address: alice, capabilities: {} }],
      });

      // a page that gave its permission back has it again, and is asked nothing more
      yield* Wallet.revokePermissions({ eth_accounts: {} }).pipe(through(wallet));
      assert.deepStrictEqual(yield* Wallet.accounts().pipe(through(wallet)), []);
      yield* connect.pipe(through(wallet));
      assert.deepStrictEqual(yield* Wallet.accounts().pipe(through(wallet)), [alice]);

      const refusing = user("wallet_connect");
      const closed = yield* TestWallet.make({
        accounts: [alice],
        approve: refusing.approve,
        permitted: false,
        signIn: true,
      });
      assert.strictEqual(yield* refusal(connect).pipe(through(closed)), 4001);
      yield* Wallet.requestAccounts().pipe(through(closed));
      assert.deepStrictEqual(refusing.prompts, ["wallet_connect", "eth_requestAccounts"]);

      // a sign-in that makes no message is refused before the prompt. No page here says the domain
      const nameless = { signInWithEthereum: { nonce: "32891756", chainId: "0x1" } };
      const asked = Wallet.connect({ version: "1", capabilities: nameless });
      assert.strictEqual(yield* refusal(asked).pipe(through(closed)), -32602);
      assert.strictEqual(refusing.prompts.length, 2);

      const other = yield* TestWallet.make({ accounts: [alice] });
      assert.strictEqual(yield* refusal(connect).pipe(through(other)), 4200);
    }),
  );

  it.effect("leaves every other method to the node, and remembers every request", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const wallet = yield* TestWallet.make({ accounts: [alice] });
      yield* Chain.mine(2);
      assert.strictEqual(yield* Eth.blockNumber().pipe(through(wallet)), 2n);
      assert.strictEqual(yield* Eth.getBalance(alice, "latest").pipe(through(wallet)), 10n ** 22n);
      // the node's refusal comes back as it gave it
      const over = yield* Effect.flip(Eth.sendRawTransaction("0x02")).pipe(through(wallet));
      assert.deepStrictEqual(over, yield* Effect.flip(Eth.sendRawTransaction("0x02")));
      // a method of wallets is not for a node to answer
      assert.strictEqual(yield* refusal(Wallet.showCallsStatus("0x1")).pipe(through(wallet)), 4200);
      // it pushes nothing, and says so: a subscription is not left to a node it could not hear
      const heads = Stream.runHead(Eth.subscribe.newHeads());
      assert.strictEqual(yield* refusal(heads).pipe(through(wallet)), 4200);
      assert.deepStrictEqual(yield* wallet.requests, [
        { method: "eth_blockNumber", params: [] },
        { method: "eth_getBalance", params: [Address.checksum(alice), "latest"] },
        { method: "eth_sendRawTransaction", params: ["0x02"] },
        { method: "wallet_showCallsStatus", params: ["0x1"] },
        { method: "eth_subscribe", params: ["newHeads"] },
      ]);
    }),
  );
});

anvil("TestWallet: permissions", (it) => {
  it.effect("lets the app read its accounts until it gives the permission back", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const { prompts, approve } = user();
      const wallet = yield* TestWallet.make({ accounts: [alice], approve });
      const told: Array<unknown> = [];
      wallet.provider.on("accountsChanged", (accounts: unknown) => told.push(accounts));
      const permission = (value: ReadonlyArray<Address.Address>) => [
        {
          parentCapability: "eth_accounts",
          caveats: [{ type: "restrictReturnedAccounts", value }],
        },
      ];
      yield* Effect.gen(function* () {
        assert.deepStrictEqual(yield* Wallet.getPermissions(), permission([alice]));
        yield* Wallet.revokePermissions({ eth_accounts: {} });
        assert.deepStrictEqual(told, [[]]);
        assert.deepStrictEqual(yield* Wallet.getPermissions(), []);
        assert.deepStrictEqual(yield* Wallet.accounts(), []);
        assert.strictEqual(yield* refusal(Wallet.personalSign("0x01", alice)), 4100);
        // an app that may not read the accounts is not told of another one
        yield* wallet.setAccounts([bob]);
        assert.deepStrictEqual(told, [[]]);
        assert.deepStrictEqual(prompts, []);

        assert.deepStrictEqual(
          yield* Wallet.requestPermissions({ eth_accounts: {} }),
          permission([bob]),
        );
        assert.deepStrictEqual(yield* Wallet.accounts(), [bob]);
        yield* Wallet.revokePermissions({ eth_accounts: {} });
        assert.deepStrictEqual(yield* Wallet.requestAccounts(), [bob]);
        assert.deepStrictEqual(yield* Wallet.accounts(), [bob]);
        assert.deepStrictEqual(prompts, ["wallet_requestPermissions", "eth_requestAccounts"]);
      }).pipe(through(wallet));
    }),
  );
});

anvil("TestWallet: batches", (it) => {
  it.effect("says what it does with several calls, for the chains it is asked about", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const capabilities = (atomic: NonNullable<TestWallet.Options["atomic"]>) =>
        Effect.flatMap(TestWallet.make({ accounts: [alice], atomic, chains: [ANVIL, 10] }), (w) =>
          Wallet.getCapabilities(alice).pipe(through(w)),
        );
      for (const status of ["supported", "ready", "unsupported"] as const) {
        const atomic = { atomic: { status } };
        assert.deepStrictEqual(yield* capabilities(status), { [ANVIL]: atomic, 10: atomic });
      }
      assert.strictEqual(yield* refusal(capabilities("none")), -32601);

      const wallet = yield* TestWallet.make({ accounts: [alice], chains: [ANVIL, 10] });
      assert.deepStrictEqual(yield* Wallet.getCapabilities(alice, [10, 1]).pipe(through(wallet)), {
        10: { atomic: { status: "supported" } },
      });
      assert.strictEqual(yield* refusal(Wallet.getCapabilities(bob)).pipe(through(wallet)), 4100);
    }),
  );

  it.effect("runs the calls as one transaction, and gives the account its code back", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const probe = yield* deploy(Probe);
      const asked = user();
      const wallet = yield* TestWallet.make({ accounts: [alice], approve: asked.approve });
      yield* Chain.automine(false);
      const calls = [
        { to: probe, data: set(7n) },
        { to: probe, data: pay, value: 5n },
      ];
      const { id } = yield* batch(alice, calls).pipe(through(wallet));
      assert.deepStrictEqual(asked.prompts, ["wallet_sendCalls"]);

      const pending = yield* Wallet.getCallsStatus(id).pipe(through(wallet));
      assert.deepStrictEqual(pending, {
        version: "2.0.0",
        id,
        chainId: ANVIL,
        status: 100,
        atomic: true,
        receipts: [],
      });
      assert.strictEqual((yield* Txpool.status()).pending, 1);
      // the account has code for as long as its batch waits for a block
      assert.notStrictEqual(yield* Eth.getCode(alice, "latest"), "0x");

      yield* Chain.mine();
      const status = yield* Wallet.getCallsStatus(id).pipe(through(wallet));
      assert.strictEqual(status.status, 200);
      const [receipt] = status.receipts;
      assert.strictEqual(status.receipts.length, 1);
      assert.strictEqual(receipt!.status, "success");
      assert.deepStrictEqual(
        receipt!.logs.map((log) => log.address),
        [probe],
      );
      assert.strictEqual((yield* Chain.mined(receipt!.transactionHash)).from, alice);
      assert.strictEqual(yield* valueOf(probe), 7n);
      assert.strictEqual(yield* Eth.getBalance(probe, "latest"), 5n);
      assert.strictEqual(yield* Eth.getCode(alice, "latest"), "0x");
    }),
  );

  it.effect("changes nothing on chain when a call of the batch reverts", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const probe = yield* deploy(Probe);
      const wallet = yield* TestWallet.make({ accounts: [alice] });
      const calls = [
        { to: probe, data: set(7n) },
        { to: probe, data: fail },
      ];
      const { id } = yield* batch(alice, calls).pipe(through(wallet));
      // The id of a batch is the hash of its transaction. It is in its block before its status
      // is asked: the wallet puts the code of the account back when it is asked about a batch
      // that is over, and a block that lands while it answers would leave the code for the
      // next request.
      yield* Chain.mined(id as Hash.Hash);
      const status = yield* settled(id).pipe(through(wallet));
      assert.strictEqual(status.status, 500);
      assert.strictEqual(status.receipts[0]!.status, "reverted");
      assert.strictEqual(yield* valueOf(probe), 0n);
      assert.strictEqual(yield* Eth.getCode(alice, "latest"), "0x");
    }),
  );

  it.effect("asks an account that is ready to upgrade, once", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const probe = yield* deploy(Probe);
      const calls = [{ to: probe, data: set(7n) }];
      const refusing = user("upgrade");
      const closed = yield* TestWallet.make({
        accounts: [alice],
        atomic: "ready",
        approve: refusing.approve,
      });
      assert.strictEqual(yield* refusal(batch(alice, calls)).pipe(through(closed)), 5750);
      assert.deepStrictEqual(refusing.prompts, ["upgrade"]);

      const asked = user();
      const wallet = yield* TestWallet.make({
        accounts: [alice],
        atomic: "ready",
        approve: asked.approve,
      });
      const first = yield* batch(alice, calls).pipe(through(wallet));
      assert.strictEqual((yield* settled(first.id).pipe(through(wallet))).status, 200);
      assert.deepStrictEqual(yield* Wallet.getCapabilities(alice, [ANVIL]).pipe(through(wallet)), {
        [ANVIL]: { atomic: { status: "supported" } },
      });
      yield* batch(alice, calls).pipe(through(wallet));
      assert.deepStrictEqual(asked.prompts, ["upgrade", "wallet_sendCalls", "wallet_sendCalls"]);
    }),
  );

  it.effect("refuses a batch it cannot run as one, each time with the code of the reason", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const probe = yield* deploy(Probe);
      const calls = [{ to: probe, data: set(7n) }];
      const sending = (options: Omit<TestWallet.Options, "accounts">) =>
        Effect.flatMap(TestWallet.make({ accounts: [alice], ...options }), (wallet) =>
          refusal(batch(alice, calls)).pipe(through(wallet)),
        );
      assert.strictEqual(yield* sending({ atomic: "unsupported" }), 5760);
      assert.strictEqual(yield* sending({ atomic: "none" }), -32601);
      assert.strictEqual(yield* sending({ approve: user("wallet_sendCalls").approve }), 4001);
      assert.strictEqual(yield* sending({ chains: [1] }), 5710);

      const wallet = yield* TestWallet.make({ accounts: [alice] });
      const refused = <A, E extends { readonly _tag: string }>(
        effect: Effect.Effect<A, E, Transport.Transport>,
      ) => refusal(effect).pipe(through(wallet));
      assert.strictEqual(yield* refused(batch(bob, calls)), 4100);
      const paymaster = { paymasterService: { url: "https://paymaster.example" } };
      assert.strictEqual(yield* refused(batch(alice, calls, { capabilities: paymaster })), 5700);
      // a batch deploys nothing: each of its calls has a target
      assert.strictEqual(
        yield* refused(
          Wallet.sendCalls({
            version: "2.0.0",
            chainId: ANVIL,
            atomicRequired: true,
            calls: [{ data: Probe.creation }],
          }),
        ),
        -32602,
      );
      assert.strictEqual(yield* refused(Wallet.getCallsStatus("0xunknown")), 5730);
      assert.strictEqual(yield* valueOf(probe), 0n);
    }),
  );

  it.effect("takes a capability it lacks when it is optional, and an id only once", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const probe = yield* deploy(Probe);
      const wallet = yield* TestWallet.make({ accounts: [alice] });
      const calls = [{ to: probe, data: set(7n) }];
      const capabilities = { paymasterService: { optional: true } };
      const sent = yield* batch(alice, calls, { id: "mine", capabilities }).pipe(through(wallet));
      assert.strictEqual(sent.id, "mine");
      assert.strictEqual((yield* settled("mine").pipe(through(wallet))).status, 200);
      assert.strictEqual(
        yield* refusal(batch(alice, calls, { id: "mine" })).pipe(through(wallet)),
        5720,
      );
    }),
  );

  it.effect("says a batch whose transaction left the pool is given up", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const probe = yield* deploy(Probe);
      const wallet = yield* TestWallet.make({ accounts: [alice] });
      yield* Chain.automine(false);
      const { id } = yield* batch(alice, [{ to: probe, data: set(7n) }]).pipe(through(wallet));
      const [transaction] = Object.values((yield* Txpool.content()).pending[alice] ?? {});
      yield* Chain.drop(transaction!.hash);
      assert.strictEqual((yield* Wallet.getCallsStatus(id).pipe(through(wallet))).status, 400);
      assert.strictEqual(yield* Eth.getCode(alice, "latest"), "0x");
    }),
  );

  it.effect("puts every account's code back when its scope closes", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const probe = yield* deploy(Probe);
      yield* Chain.automine(false);
      yield* Effect.scoped(
        Effect.gen(function* () {
          const wallet = yield* TestWallet.make({ accounts: [alice, bob] });
          const calls = [{ to: probe, data: set(7n) }];
          yield* batch(alice, calls).pipe(through(wallet));
          yield* batch(alice, calls).pipe(through(wallet));
          yield* batch(bob, calls).pipe(through(wallet));
          assert.notStrictEqual(yield* Eth.getCode(alice, "latest"), "0x");
          assert.notStrictEqual(yield* Eth.getCode(bob, "latest"), "0x");
        }),
      );
      assert.strictEqual(yield* Eth.getCode(alice, "latest"), "0x");
      assert.strictEqual(yield* Eth.getCode(bob, "latest"), "0x");
    }),
  );
});

anvil("TestWallet: what the user does", (it) => {
  it.effect("tells its listeners when the accounts or the chain change", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const wallet = yield* TestWallet.make({ accounts: [alice] });
      const first = <A, E>(stream: Stream.Stream<A, E>) =>
        stream.pipe(Stream.take(1), Stream.runCollect, Effect.forkChild);
      const accounts = yield* first(Eip1193.accountsChanged(wallet.provider));
      const chains = yield* first(Eip1193.chainChanged(wallet.provider));
      const gone = yield* first(Eip1193.disconnect(wallet.provider));
      yield* Effect.forEach(["accountsChanged", "chainChanged", "disconnect"], (event) =>
        listening(wallet, event),
      );

      yield* wallet.setAccounts([bob]);
      assert.deepStrictEqual(yield* Fiber.join(accounts), [[bob]]);
      assert.deepStrictEqual(yield* Wallet.accounts().pipe(through(wallet)), [bob]);

      yield* wallet.setChain(1);
      assert.deepStrictEqual(yield* Fiber.join(chains), [1]);
      assert.strictEqual(yield* Wallet.chainId().pipe(through(wallet)), 1);

      yield* wallet.disconnect;
      assert.strictEqual((yield* Fiber.join(gone))[0]!.code, 4900);
      // a stream that ended has taken its listener back
      assert.strictEqual(yield* wallet.listenerCount("chainChanged"), 0);
    }),
  );

  it.effect("answers nothing once disconnected, until the user picks a chain", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const wallet = yield* TestWallet.make({ accounts: [alice] });
      const connected = yield* Eip1193.connect(wallet.provider).pipe(
        Stream.take(1),
        Stream.runCollect,
        Effect.forkChild,
      );
      yield* listening(wallet, "connect");

      yield* wallet.disconnect;
      assert.strictEqual(yield* refusal(Wallet.accounts()).pipe(through(wallet)), 4900);
      assert.strictEqual(yield* refusal(Eth.blockNumber()).pipe(through(wallet)), 4900);

      yield* wallet.setChain(ANVIL);
      assert.deepStrictEqual(yield* Fiber.join(connected), [ANVIL]);
      assert.deepStrictEqual(yield* Wallet.accounts().pipe(through(wallet)), [alice]);
    }),
  );

  it.effect("is a wallet for a list of wallets", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const { provider, wallet } = yield* TestWallet.make({ accounts: [alice] });
      assert.strictEqual(wallet.id, "test.wallet");
      assert.strictEqual(yield* wallet.provider, provider);
    }),
  );
});

/** What a wallet remembers, as a page keeps it over a reload: text. */
const kept = (wallet: TestWallet.TestWallet) =>
  Effect.map(wallet.memory, (memory) => JSON.parse(JSON.stringify(memory)) as TestWallet.Memory);

anvil("TestWallet: a user who takes their time", (it) => {
  it.effect("a request waits for the answer, and what needs none is answered meanwhile", () =>
    Effect.gen(function* () {
      const [alice, bob] = TestSigner.accounts;
      const prompt = yield* Deferred.make<TestWallet.Request>();
      const answer = yield* Deferred.make<boolean>();
      const wallet = yield* TestWallet.make({
        accounts: [alice],
        approve: (request) =>
          Effect.andThen(Deferred.succeed(prompt, request), Deferred.await(answer)),
      });
      const sending = yield* Wallet.sendTransaction({ to: bob, value: 1n }).pipe(
        through(wallet),
        Effect.forkChild,
      );
      assert.strictEqual((yield* Deferred.await(prompt)).method, "eth_sendTransaction");
      assert.deepStrictEqual(yield* Wallet.accounts().pipe(through(wallet)), [alice]);
      assert.strictEqual(yield* Eth.getTransactionCount(alice, "pending"), 0);
      yield* Deferred.succeed(answer, true);
      assert.strictEqual((yield* Chain.mined(yield* Fiber.join(sending))).from, alice);
    }),
  );

  it.effect("connecting twice opens one window, and the second request is refused", () =>
    Effect.gen(function* () {
      const connect = Effect.asVoid(Wallet.requestAccounts());
      const permit = Effect.asVoid(Wallet.requestPermissions({ eth_accounts: {} }));
      const signIn = Effect.asVoid(Wallet.connect({ version: "1" }));
      for (const [first, second] of [
        [connect, connect],
        [connect, permit],
        [permit, connect],
        [permit, permit],
        [connect, signIn],
        [signIn, connect],
      ] as const) {
        const answers = [yield* Deferred.make<boolean>(), yield* Deferred.make<boolean>()] as const;
        const asked = yield* Queue.make<string>();
        let windows = 0;
        const wallet = yield* TestWallet.make({
          accounts: [TestSigner.accounts[0]],
          permitted: false,
          signIn: true,
          approve: ({ method }) =>
            Effect.andThen(Queue.offer(asked, method), Deferred.await(answers[windows++]!)),
        });
        const waiting = yield* Effect.forkChild(refusal(first).pipe(through(wallet)));
        yield* Queue.take(asked);
        assert.strictEqual(yield* refusal(second).pipe(through(wallet)), -32002);
        assert.strictEqual(windows, 1);
        // what does not connect the page is answered meanwhile
        assert.deepStrictEqual(yield* Wallet.accounts().pipe(through(wallet)), []);
        yield* Deferred.succeed(answers[0], false);
        assert.strictEqual(yield* Fiber.join(waiting), 4001);
        // the window is closed: the page may ask again
        yield* Deferred.succeed(answers[1], true);
        yield* second.pipe(through(wallet));
        assert.strictEqual(windows, 2);
        assert.lengthOf(yield* Wallet.accounts().pipe(through(wallet)), 1);
      }
    }),
  );

  it.effect("an app that connects twice at once is told of the window that is open", () =>
    Effect.gen(function* () {
      const answer = yield* Deferred.make<boolean>();
      const wallet = yield* TestWallet.make({
        accounts: [TestSigner.accounts[0]],
        permitted: false,
        approve: () => Deferred.await(answer),
      });
      yield* Effect.gen(function* () {
        const first = yield* Effect.forkChild(Effect.exit(Connection.connect(wallet.wallet)));
        yield* Effect.repeat(Effect.andThen(Effect.yieldNow, wallet.requests), {
          until: (requests) => requests.length > 0,
        });
        const error = yield* Effect.flip(Connection.connect(wallet.wallet));
        assert.strictEqual(error._tag === "SignerError" && error.reason._tag, "RequestPending");
        yield* Deferred.succeed(answer, true);
        yield* Fiber.join(first);
      }).pipe(Effect.provide(Layer.provideMerge(Connection.layer(), Wallets.of([wallet.wallet]))));
    }),
  );

  it.effect("a connection gives the account the user picked while it was asked", () =>
    Effect.gen(function* () {
      const [alice, bob] = TestSigner.accounts;
      const wallet: TestWallet.TestWallet = yield* TestWallet.make({
        accounts: [alice],
        permitted: false,
        approve: () => Effect.as(wallet.setAccounts([bob, alice]), true),
      });
      const given = yield* Wallet.requestAccounts().pipe(through(wallet));
      assert.deepStrictEqual(given, [bob, alice]);
    }),
  );
});

/** A wallet whose user has not answered yet, and how they do. */
const undecided = Effect.fnUntraced(function* (options: Partial<TestWallet.Options> = {}) {
  const asked = yield* Queue.make<string>();
  const answer = yield* Deferred.make<boolean>();
  const wallet = yield* TestWallet.make({
    accounts: [TestSigner.accounts[0]],
    approve: ({ method }) => Effect.andThen(Queue.offer(asked, method), Deferred.await(answer)),
    ...options,
  });
  return { wallet, prompt: Queue.take(asked), agree: Deferred.succeed(answer, true) };
});

anvil("TestWallet: what changes while its prompt is open", (it) => {
  const [alice, bob] = TestSigner.accounts;
  const transfer = [{ to: bob, value: 1n }];
  const nonce = Eth.getTransactionCount(alice, "pending");

  it.effect("disconnected, or without the account: it sends nothing, and says which", () =>
    Effect.gen(function* () {
      for (const [change, code] of [
        ["disconnect", 4900],
        ["accounts", 4100],
      ] as const) {
        for (const request of [
          Effect.asVoid(Wallet.sendTransaction({ from: alice, ...transfer[0]! })),
          Effect.asVoid(Wallet.personalSign(Hex.fromUtf8("hello"), alice)),
          Effect.asVoid(batch(alice, transfer)),
        ]) {
          const { wallet, prompt, agree } = yield* undecided();
          const waiting = yield* Effect.forkChild(refusal(request).pipe(through(wallet)));
          yield* prompt;
          yield* change === "disconnect" ? wallet.disconnect : wallet.setAccounts([bob]);
          yield* agree;
          assert.strictEqual(yield* Fiber.join(waiting), code);
        }
      }
      assert.strictEqual(yield* nonce, 0);
      assert.strictEqual(yield* Eth.getCode(alice, "latest"), "0x");
    }),
  );

  it.effect("on another chain: refused when the page moved it, sent when its user did", () =>
    Effect.gen(function* () {
      const moved: Array<string> = [];
      const { wallet, prompt, agree } = yield* undecided({ chains: [ANVIL, 10] });
      // the page asks for a batch, then to change the chain, which the user agrees to
      const page = yield* TestWallet.make({
        accounts: [alice],
        chains: [ANVIL, 10],
        approve: ({ method }) =>
          Effect.andThen(
            Effect.sync(() => moved.push(method)),
            method === "wallet_sendCalls" ? Effect.never : Effect.succeed(true),
          ),
      });
      const refused = yield* Effect.forkChild(refusal(batch(alice, transfer)).pipe(through(page)));
      yield* Effect.repeat(Effect.yieldNow, { until: () => moved.length > 0 });
      yield* Wallet.switchEthereumChain({ chainId: ANVIL }).pipe(through(page));
      assert.isUndefined(refused.pollUnsafe());
      yield* Wallet.switchEthereumChain({ chainId: 10 }).pipe(through(page));
      assert.strictEqual(yield* Fiber.join(refused), 4001);

      const sending = yield* Effect.forkChild(batch(alice, transfer).pipe(through(wallet)));
      yield* prompt;
      yield* wallet.setChain(10);
      yield* agree;
      const { id } = yield* Fiber.join(sending);
      const status = yield* settled(id).pipe(through(wallet));
      assert.strictEqual(status.chainId, ANVIL);
      assert.strictEqual(yield* nonce, 1);
    }),
  );

  it.effect("an id is taken as soon as the user is asked, and free again when they refuse", () =>
    Effect.gen(function* () {
      const { wallet, prompt, agree } = yield* undecided();
      const mine = batch(alice, transfer, { id: "mine" });
      const first = yield* Effect.forkChild(mine.pipe(through(wallet)));
      yield* prompt;
      assert.strictEqual(yield* refusal(mine).pipe(through(wallet)), 5720);
      yield* agree;
      assert.strictEqual((yield* Fiber.join(first)).id, "mine");
      assert.strictEqual(yield* nonce, 1);

      const answers = [false, true];
      const twice = yield* TestWallet.make({
        accounts: [alice],
        approve: () => Effect.sync(() => answers.shift()!),
      });
      assert.strictEqual(yield* refusal(mine).pipe(through(twice)), 4001);
      assert.strictEqual((yield* mine.pipe(through(twice))).id, "mine");
    }),
  );

  it.effect("closed: what waits is refused, what comes after too, and nothing is sent", () =>
    Effect.gen(function* () {
      const scope = yield* Scope.make();
      const { wallet, prompt, agree } = yield* undecided({ silent: ["eth_accounts"] }).pipe(
        Scope.provide(scope),
      );
      const waiting = yield* Effect.forkChild(
        Effect.all(
          [
            refusal(Wallet.sendTransaction({ from: alice, ...transfer[0]! })),
            refusal(batch(alice, transfer)),
            // never answered, for want of a password
            refusal(Wallet.accounts()),
          ],
          { concurrency: "unbounded" },
        ).pipe(through(wallet)),
      );
      yield* Effect.andThen(prompt, prompt);
      yield* Scope.close(scope, Exit.void);
      yield* agree;
      assert.deepStrictEqual(yield* Fiber.join(waiting), [4900, 4900, 4900]);
      assert.strictEqual(yield* refusal(Wallet.chainId()).pipe(through(wallet)), 4900);
      // its user can type the password: nothing is left to answer
      yield* wallet.unlock;
      assert.strictEqual(yield* nonce, 0);
      assert.strictEqual(yield* Eth.getCode(alice, "latest"), "0x");
    }),
  );

  it.effect("an `approve` that is interrupted is a window closed with no answer: a no", () =>
    Effect.gen(function* () {
      const wallet = yield* TestWallet.make({
        accounts: [alice],
        approve: ({ method }) =>
          method === "personal_sign" ? Effect.interrupt : Effect.succeed(true),
      });
      const signed = Wallet.personalSign(Hex.fromUtf8("hello"), alice);
      assert.strictEqual(yield* refusal(signed).pipe(through(wallet)), 4001);
      // the wallet is still connected
      assert.strictEqual(yield* Wallet.chainId().pipe(through(wallet)), ANVIL);
    }),
  );

  it.effect("an `approve` that fails is named in the refusal", () =>
    Effect.gen(function* () {
      const wallet = yield* TestWallet.make({
        accounts: [alice],
        approve: () => Effect.die(new Error("no window")),
      });
      const error = yield* Wallet.personalSign(Hex.fromUtf8("hello"), alice).pipe(
        through(wallet),
        Effect.flip,
      );
      assert.propertyVal(error, "code", -32603);
      assert.include(error.message, "`approve` of the test wallet failed: Error: no window");
    }),
  );
});

anvil("TestWallet: a page it does not know", (it) => {
  it.effect("cannot have the node sign or send for it", () =>
    Effect.gen(function* () {
      const [alice, bob] = TestSigner.accounts;
      const refusing = user("eth_requestAccounts");
      const wallet = yield* TestWallet.make({
        accounts: [alice],
        permitted: false,
        approve: refusing.approve,
      });
      const transaction = { from: alice, to: bob, value: "0x1" };
      const typedData = { types: {}, primaryType: "Mail", domain: {}, message: {} };
      for (const [method, ...params] of [
        ["eth_sendTransactionSync", transaction],
        ["eth_sendUnsignedTransaction", transaction],
        ["eth_signTransaction", transaction],
        ["eth_sign", alice, "0x68656c6c6f"],
        ["eth_signTypedData", alice, typedData],
        ["eth_signTypedData_v3", alice, typedData],
      ] as const) {
        const answer = wallet.provider.request({ method, params });
        const code = yield* Effect.promise(() =>
          answer.then(
            () => "answered",
            (error: { readonly code: number }) => error.code,
          ),
        );
        assert.strictEqual(code, 4200, method);
      }
      assert.strictEqual(yield* Eth.getTransactionCount(alice, "pending"), 0);
      // what drives the node itself is no request of a wallet
      yield* Anvil.mine().pipe(through(wallet));
      assert.strictEqual(yield* Eth.blockNumber(), 1n);
    }),
  );

  it.effect("shares no account until the user connects it", () =>
    Effect.gen(function* () {
      const [alice, bob] = TestSigner.accounts;
      const wallet = yield* TestWallet.make({ accounts: [alice], permitted: false });
      const heard: Array<unknown> = [];
      wallet.provider.on("accountsChanged", (accounts) => heard.push(accounts));
      const asking = through(wallet);

      assert.deepStrictEqual(yield* Wallet.accounts().pipe(asking), []);
      // where it is, it says to everyone
      assert.strictEqual(yield* Wallet.chainId().pipe(asking), ANVIL);
      const transfer = Wallet.sendTransaction({ to: bob, value: 1n });
      assert.strictEqual(yield* refusal(transfer).pipe(asking), 4100);
      const signing = Wallet.personalSign(Hex.fromUtf8("hello"), alice);
      assert.strictEqual(yield* refusal(signing).pipe(asking), 4100);
      assert.strictEqual(yield* refusal(Wallet.getCapabilities(alice)).pipe(asking), 4100);
      // nor does it say that the user picked another
      yield* wallet.setAccounts([bob, alice]);
      assert.deepStrictEqual(heard, []);

      assert.deepStrictEqual(yield* Wallet.requestAccounts().pipe(asking), [bob, alice]);
      assert.deepStrictEqual(yield* Wallet.accounts().pipe(asking), [bob, alice]);
      yield* wallet.setAccounts([alice]);
      assert.deepStrictEqual(heard, [[alice]]);
    }),
  );

  it.effect("still shares none when the user refused", () =>
    Effect.gen(function* () {
      const [alice] = TestSigner.accounts;
      const wallet = yield* TestWallet.make({
        accounts: [alice],
        permitted: false,
        approve: () => Effect.succeed(false),
      });
      assert.strictEqual(yield* refusal(Wallet.requestAccounts()).pipe(through(wallet)), 4001);
      assert.deepStrictEqual(yield* Wallet.accounts().pipe(through(wallet)), []);
    }),
  );
});

anvil("TestWallet: memory", (it) => {
  it.effect("keeps the connection, the account and the chain", () =>
    Effect.gen(function* () {
      const [alice, bob] = TestSigner.accounts;
      const options = { accounts: [alice, bob], permitted: false };
      const before = yield* TestWallet.make(options);
      // nobody connected it: the next page does not know it either
      const stranger = yield* TestWallet.make({ ...options, memory: yield* kept(before) });
      assert.deepStrictEqual(yield* Wallet.accounts().pipe(through(stranger)), []);
      assert.strictEqual(yield* Wallet.chainId().pipe(through(stranger)), ANVIL);

      yield* Wallet.requestAccounts().pipe(through(before));
      yield* before.setAccounts([bob, alice]);
      yield* Wallet.addEthereumChain({ chainId: 10 }).pipe(through(before));
      yield* before.setChain(1);
      const after = yield* TestWallet.make({ ...options, memory: yield* kept(before) });
      assert.deepStrictEqual(yield* Wallet.accounts().pipe(through(after)), [bob, alice]);
      assert.strictEqual(yield* Wallet.chainId().pipe(through(after)), 1);
      yield* Wallet.switchEthereumChain({ chainId: 10 }).pipe(through(after));
      yield* Wallet.switchEthereumChain({ chainId: ANVIL }).pipe(through(after));

      // nothing was kept yet: as if it had been left out
      const first = yield* TestWallet.make({ ...options, memory: null });
      assert.deepStrictEqual(yield* Wallet.accounts().pipe(through(first)), []);
    }),
  );

  it.effect("keeps a batch that waits for its block, and gives the account its code back", () =>
    Effect.gen(function* () {
      const [alice] = TestSigner.accounts;
      const probe = yield* deploy(Probe);
      yield* Chain.automine(false);
      const options = { accounts: [alice], atomic: "ready" as const };
      const before = yield* TestWallet.make(options);
      const calls = [{ to: probe, data: set(7n) }];
      const { id } = yield* batch(alice, calls, { id: "mine" }).pipe(through(before));

      const asked = user();
      const after = yield* TestWallet.make({
        ...options,
        approve: asked.approve,
        memory: yield* kept(before),
      });
      assert.strictEqual((yield* Wallet.getCallsStatus(id).pipe(through(after))).status, 100);
      assert.notStrictEqual(yield* Eth.getCode(alice, "latest"), "0x");
      yield* Chain.mine();
      const status = yield* Wallet.getCallsStatus(id).pipe(through(after));
      assert.strictEqual(status.status, 200);
      assert.strictEqual(yield* valueOf(probe), 7n);
      assert.strictEqual(yield* Eth.getCode(alice, "latest"), "0x");
      // it knows that id is taken, and does not ask for the upgrade again
      const again = batch(alice, calls, { id: "mine" });
      assert.strictEqual(yield* refusal(again).pipe(through(after)), 5720);
      yield* batch(alice, calls).pipe(through(after));
      assert.deepStrictEqual(asked.prompts, ["wallet_sendCalls"]);
    }),
  );

  it.effect("a page left as the code of a batch is put: the account has its own back", () =>
    Effect.gen(function* () {
      const [alice, bob] = TestSigner.accounts;
      const transport = yield* Transport.Transport;
      const placing = yield* Deferred.make<void>();
      let gone = false;
      // the node takes the code, and the page is gone before the answer
      const leaving = Transport.Transport.of({
        request: (method, params) =>
          method === "anvil_setCode" && !gone
            ? transport
                .request(method, params)
                .pipe(
                  Effect.andThen(Deferred.succeed(placing, undefined)),
                  Effect.andThen(Effect.never),
                )
            : transport.request(method, params),
      });
      const before = yield* TestWallet.make({ accounts: [alice] }).pipe(
        Effect.provideService(Transport.Transport, leaving),
      );
      const calls = [{ to: bob, value: 1n }];
      yield* Effect.forkChild(batch(alice, calls).pipe(through(before)));
      yield* Deferred.await(placing);
      gone = true;
      const memory = yield* kept(before);
      assert.deepStrictEqual(memory.placed, [{ account: alice, own: "0x", pending: [] }]);
      assert.notStrictEqual(yield* Eth.getCode(alice, "latest"), "0x");

      const after = yield* TestWallet.make({ accounts: [alice], memory });
      yield* Wallet.accounts().pipe(through(after));
      assert.strictEqual(yield* Eth.getCode(alice, "latest"), "0x");
    }),
  );

  it.effect("the code a wallet that is gone left on an account is not its own", () =>
    Effect.gen(function* () {
      const [alice, bob] = TestSigner.accounts;
      yield* Chain.automine(false);
      const calls = [{ to: bob, value: 1n }];
      // its tab was closed, and nothing of it was kept
      yield* batch(alice, calls).pipe(through(yield* TestWallet.make({ accounts: [alice] })));
      const next = yield* TestWallet.make({ accounts: [alice] });
      const { id } = yield* batch(alice, calls).pipe(through(next));
      yield* Chain.mine();
      assert.strictEqual((yield* settled(id).pipe(through(next))).status, 200);
      assert.strictEqual(yield* Eth.getCode(alice, "latest"), "0x");
    }),
  );

  it.effect("a node that was started again has none of its batches, and is left as it is", () =>
    Effect.gen(function* () {
      const [alice] = TestSigner.accounts;
      const own = "0x6001" as const;
      const pending = [`0x${"ab".repeat(32)}` as Hash.Hash];
      const { memory: remembered } = yield* TestWallet.make({ accounts: [alice] });
      const memory = { ...(yield* remembered), placed: [{ account: alice, own, pending }] };
      const wallet = yield* TestWallet.make({ accounts: [alice], memory });
      yield* Wallet.accounts().pipe(through(wallet));
      assert.strictEqual(yield* Eth.getCode(alice, "latest"), "0x");
      assert.deepStrictEqual((yield* wallet.memory).placed, []);
    }),
  );

  it.effect("keeps the batches of an Ambire, which looks them up its own way", () =>
    Effect.gen(function* () {
      const [alice] = TestSigner.accounts;
      const probe = yield* deploy(Probe);
      const options = { accounts: [alice], like: TestWallet.profiles.ambire };
      const before = yield* TestWallet.make(options);
      const { id } = yield* batch(alice, [{ to: probe, data: set(7n) }]).pipe(through(before));
      yield* Chain.mined(id.slice("Transaction:".length) as Hash.Hash);
      const after = yield* TestWallet.make({ ...options, memory: yield* kept(before) });
      const status = yield* Effect.promise(() =>
        after.provider.request({ method: "wallet_getCallsStatus", params: [id] }),
      );
      assert.propertyVal(status, "status", 200);
    }),
  );
});

anvil("TestSigner.accounts", (it) => {
  it.effect("are the accounts of a fresh anvil, in its order", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* Eth.accounts(), TestSigner.accounts);
    }),
  );
});
