import { assert } from "@effect/vitest";
import { Deferred, Effect, Fiber, Layer, Queue } from "effect";
import { Address, Connection, type Hash, type Hex, Wallets } from "../../src/index.ts";
import { Eth, Wallet } from "../../src/rpc.ts";
import { TestWallet } from "../../src/testing.ts";
import * as Probe from "../fixtures/contracts/Probe.ts";
import { anvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import { deploy } from "../harness/deploy.ts";
import { fail, set, through, users } from "./kit.ts";

// Each profile, at the wire: what the wallet answers as it sends it, read by no schema, then
// what ethect reads of it. The `Tx` suite over each profile is in `test/tx/profiles.anvil.test.ts`.

const ANVIL = 31337;
const { ambire, metamask, rainbow, rabby, safe } = TestWallet.profiles;

/** What the wallet answers a request, as it sends it. */
const ask = (wallet: TestWallet.TestWallet, method: string, params: ReadonlyArray<unknown>) =>
  Effect.tryPromise({
    try: () => wallet.provider.request({ method, params }),
    catch: (failure) =>
      failure as { readonly code: number; readonly message: string; readonly data?: unknown },
  });

/** The error a wallet rejects a request with, as it sends it. */
const refusal = (wallet: TestWallet.TestWallet, method: string, params: ReadonlyArray<unknown>) =>
  Effect.flip(ask(wallet, method, params));

/** A `wallet_sendCalls` request as an app writes it, on anvil's chain. */
const sendCalls = (calls: ReadonlyArray<{ to: Address.Address; data: Hex.Hex }>, more = {}) => ({
  version: "2.0.0",
  chainId: "0x7a69",
  atomicRequired: true,
  calls,
  ...more,
});

/** The hash in an id Ambire gives: `Transaction:0x…`. */
const hashIn = (id: unknown) => {
  assert.match(String(id), /^Transaction:0x[0-9a-f]{64}$/);
  return String(id).slice("Transaction:".length) as Hash.Hash;
};

/** A chain an app offers. */
const added = {
  chainId: "0xa",
  chainName: "Test chain",
  rpcUrls: ["https://example.com"],
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
};

/** What a wallet says of several calls, by chain. */
const statuses = (capabilities: unknown) =>
  Object.fromEntries(
    Object.entries(capabilities as Record<string, { atomic: { status: string } }>).map(
      ([chainId, { atomic }]) => [chainId, atomic.status],
    ),
  );

anvil("TestWallet like Ambire", (it) => {
  it.effect("batches for an account asked about by its checksum, and in lowercase for none", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const wallet = yield* TestWallet.make({
        accounts: [alice],
        permitted: true,
        like: ambire,
        chains: [ANVIL, 10],
      });
      // The access check reads any case, then the state is looked up under the checksum.
      const none = {
        atomicBatch: { supported: false },
        auxiliaryFunds: { supported: false },
        paymasterService: { supported: false },
        atomic: { status: "unsupported" },
      };
      assert.deepStrictEqual(yield* ask(wallet, "wallet_getCapabilities", [alice]), {
        "0x7a69": none,
        "0xa": none,
      });
      // Every chain it knows, whatever was asked, each with `atomicBatch` and `atomic`.
      const each = {
        atomicBatch: { supported: true },
        auxiliaryFunds: { supported: true },
        paymasterService: { supported: false },
        atomic: { status: "supported" },
      };
      const checksummed = Address.checksum(alice);
      assert.deepStrictEqual(
        yield* ask(wallet, "wallet_getCapabilities", [checksummed, ["0x7a69"]]),
        { "0x7a69": each, "0xa": each },
      );
      const others = yield* refusal(wallet, "wallet_getCapabilities", [Address.checksum(bob)]);
      assert.strictEqual(others.code, 4100);
    }),
  );

  it.effect("needs a `from`, and answers the id of its transaction, not the app's", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const probe = yield* deploy(Probe);
      const wallet = yield* TestWallet.make({ accounts: [alice], permitted: true, like: ambire });
      const calls = [{ to: probe, data: set(7n) }];
      assert.deepStrictEqual(yield* refusal(wallet, "wallet_sendCalls", [sendCalls(calls)]), {
        code: 4100,
        message: "This app asked to send a transaction from an account that isn't in your wallet.",
      });
      const sent = yield* ask(wallet, "wallet_sendCalls", [
        sendCalls(calls, { id: "mine", from: alice }),
      ]);
      const hash = hashIn((sent as { readonly id: unknown }).id);
      assert.strictEqual((yield* Chain.mined(hash)).from, alice);
    }),
  );

  it.effect("runs a batch on the chain it names, and asks for nothing it does not have", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const probe = yield* deploy(Probe);
      const wallet = yield* TestWallet.make({
        accounts: [alice],
        permitted: true,
        like: ambire,
        chains: [10, ANVIL],
      });
      const calls = [{ to: probe, data: set(7n), capabilities: { unknown: {} } }];
      const more = { from: alice, capabilities: { unknown: {} } };
      const sent = yield* ask(wallet, "wallet_sendCalls", [sendCalls(calls, more)]);
      const { id } = sent as { readonly id: string };
      assert.strictEqual((yield* Chain.mined(hashIn(id))).status, "success");
      // known on that chain, once the app is there
      yield* wallet.setChain(ANVIL);
      const status = yield* ask(wallet, "wallet_getCallsStatus", [id]);
      assert.strictEqual((status as { readonly status: number }).status, 200);
      assert.deepStrictEqual(
        yield* refusal(wallet, "wallet_sendCalls", [sendCalls(calls, { ...more, chainId: "0x1" })]),
        { code: 4901, message: "Transaction failed - unknown network" },
      );
    }),
  );

  it.effect("batches on no chain the app gave it, and names a permission it was asked for", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const wallet = yield* TestWallet.make({
        accounts: [alice],
        permitted: true,
        like: ambire,
        chains: [ANVIL],
      });
      yield* ask(wallet, "wallet_addEthereumChain", [added]);
      const can = yield* ask(wallet, "wallet_getCapabilities", [Address.checksum(alice)]);
      assert.deepStrictEqual(statuses(can), { "0x7a69": "supported", "0xa": "unsupported" });

      assert.deepStrictEqual(yield* ask(wallet, "wallet_getPermissions", []), []);
      yield* ask(wallet, "wallet_requestPermissions", [{ eth_accounts: {} }]);
      assert.deepStrictEqual(yield* ask(wallet, "wallet_getPermissions", []), [
        {
          parentCapability: "eth_accounts",
          caveats: [{ type: "restrictReturnedAccounts", value: [alice] }],
        },
      ]);
    }),
  );

  it.effect("answers a status off the shape of EIP-5792, which ethect reads", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const probe = yield* deploy(Probe);
      const wallet = yield* TestWallet.make({ accounts: [alice], permitted: true, like: ambire });
      yield* Chain.automine(false);
      const { id } = yield* Wallet.sendCalls({
        version: "2.0.0",
        chainId: ANVIL,
        atomicRequired: true,
        from: alice,
        calls: [{ to: probe, data: set(7n) }],
      }).pipe(through(wallet));
      const hash = hashIn(id);
      // pending: the status alone
      assert.deepStrictEqual(yield* ask(wallet, "wallet_getCallsStatus", [id]), { status: 100 });

      yield* Chain.mine();
      const receipt = yield* Chain.mined(hash);
      const status = yield* ask(wallet, "wallet_getCallsStatus", [id]);
      const digits = receipt.gasUsed.toString(16);
      assert.deepStrictEqual(status, {
        version: "2.0.0",
        // an object, and no `chainId` beside it
        id: { type: "Transaction", identifier: hash, bundler: undefined },
        atomic: true,
        status: 200,
        receipts: [
          {
            logs: [],
            status: "0x1",
            chainId: "0x7a69",
            blockHash: receipt.blockHash,
            // whole bytes, as ethers' toBeHex writes them
            gasUsed: `0x${digits.length % 2 === 0 ? digits : `0${digits}`}`,
            // a JSON number
            blockNumber: Number(receipt.blockNumber),
            transactionHash: hash,
          },
        ],
      });

      const read = yield* Wallet.getCallsStatus(id).pipe(through(wallet));
      assert.strictEqual(read.status, 200);
      assert.deepStrictEqual(
        read.receipts.map((one) => [one.transactionHash, one.blockNumber, one.gasUsed]),
        [[hash, receipt.blockNumber, receipt.gasUsed]],
      );
    }),
  );

  it.effect("answers 200 for a batch that reverted: its receipt says 0x0", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const probe = yield* deploy(Probe);
      const wallet = yield* TestWallet.make({ accounts: [alice], permitted: true, like: ambire });
      const calls = [
        { to: probe, data: set(7n) },
        { to: probe, data: fail },
      ];
      const sent = yield* ask(wallet, "wallet_sendCalls", [sendCalls(calls, { from: alice })]);
      const { id } = sent as { readonly id: string };
      // In its block before the status is asked: the account gets its code back first.
      yield* Chain.mined(hashIn(id));
      const status = (yield* ask(wallet, "wallet_getCallsStatus", [id])) as {
        readonly status: number;
        readonly receipts: ReadonlyArray<{ readonly status: string }>;
      };
      assert.strictEqual(status.status, 200);
      assert.deepStrictEqual(
        status.receipts.map((receipt) => receipt.status),
        ["0x0"],
      );
    }),
  );

  it.effect("looks a status up under the chain and the account the app is on now", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const probe = yield* deploy(Probe);
      const wallet = yield* TestWallet.make({
        accounts: [alice, bob],
        permitted: true,
        like: ambire,
        chains: [ANVIL, 10],
      });
      const sent = yield* ask(wallet, "wallet_sendCalls", [
        sendCalls([{ to: probe, data: set(7n) }], { from: alice }),
      ]);
      const { id } = sent as { readonly id: string };
      yield* Chain.mined(hashIn(id));
      const status = (asked: unknown) => ask(wallet, "wallet_getCallsStatus", [asked]);
      const invalid = { code: -32602, message: "invalid identifier passed" };

      yield* wallet.setChain(10);
      assert.deepStrictEqual(yield* Effect.flip(status(id)), invalid);
      yield* wallet.setChain(ANVIL);
      assert.strictEqual(((yield* status(id)) as { readonly status: number }).status, 200);
      yield* wallet.setAccounts([bob, alice]);
      assert.deepStrictEqual(yield* Effect.flip(status(id)), invalid);
      // an id it never gave, in its shape or not
      yield* wallet.setAccounts([alice]);
      assert.deepStrictEqual(
        yield* Effect.flip(status(`Transaction:0x${"0".repeat(64)}`)),
        invalid,
      );
      assert.deepStrictEqual(yield* Effect.flip(status("0x1234")), invalid);
    }),
  );

  it.effect("answers a bare 400 for a batch whose transaction left the pool", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const probe = yield* deploy(Probe);
      const wallet = yield* TestWallet.make({ accounts: [alice], permitted: true, like: ambire });
      yield* Chain.automine(false);
      const sent = yield* ask(wallet, "wallet_sendCalls", [
        sendCalls([{ to: probe, data: set(7n) }], { from: alice }),
      ]);
      const { id } = sent as { readonly id: string };
      yield* Chain.drop(hashIn(id));
      assert.deepStrictEqual(yield* ask(wallet, "wallet_getCallsStatus", [id]), { status: 400 });
      assert.strictEqual(yield* Eth.getCode(alice, "latest"), "0x");
    }),
  );
});

anvil("TestWallet like MetaMask", (it) => {
  it.effect("off its EIP-7702 list: the chain left out, and 5710 for several calls", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const probe = yield* deploy(Probe);
      const wallet = yield* TestWallet.make({ accounts: [alice], permitted: true, like: metamask });
      assert.deepStrictEqual(yield* ask(wallet, "wallet_getCapabilities", [alice]), {});
      const two = [
        { to: probe, data: set(7n) },
        { to: probe, data: set(8n) },
      ];
      // atomic or not
      assert.deepStrictEqual(
        yield* refusal(wallet, "wallet_sendCalls", [sendCalls(two, { atomicRequired: false })]),
        { code: 5710, message: "EIP-7702 not supported on chain: 0x7a69" },
      );
      // one call is a transaction, which it sends
      const { id } = (yield* ask(wallet, "wallet_sendCalls", [
        sendCalls([{ to: probe, data: set(7n) }]),
      ])) as { readonly id: Hash.Hash };
      assert.strictEqual((yield* Chain.mined(id)).status, "success");
      // the chain of the app, before anything else
      const elsewhere = sendCalls(two, { chainId: "0xa" });
      assert.deepStrictEqual(yield* refusal(wallet, "wallet_sendCalls", [elsewhere]), {
        code: -32602,
        message: "Chain ID must match the dApp selected network: Got 0xa, expected 0x7a69",
      });
    }),
  );

  it.effect(
    "on a chain of its list: as EIP-5792 says, and nothing for an account that cannot batch",
    () =>
      Effect.gen(function* () {
        const { alice } = yield* users;
        const probe = yield* deploy(Probe);
        const listed = { ...metamask, eip7702: [ANVIL] };
        const wallet = yield* TestWallet.make({
          accounts: [alice],
          permitted: true,
          like: listed,
          chains: [ANVIL, 10],
        });
        assert.deepStrictEqual(yield* ask(wallet, "wallet_getCapabilities", [alice]), {
          "0x7a69": { atomic: { status: "supported" }, auxiliaryFunds: { supported: true } },
        });
        const two = [
          { to: probe, data: set(7n) },
          { to: probe, data: set(8n) },
        ];
        const { id } = (yield* ask(wallet, "wallet_sendCalls", [sendCalls(two)])) as {
          readonly id: Hash.Hash;
        };
        assert.strictEqual((yield* Chain.mined(id)).status, "success");

        const cannot = yield* TestWallet.make({
          accounts: [alice],
          permitted: true,
          like: listed,
          atomic: "unsupported",
        });
        assert.deepStrictEqual(yield* ask(cannot, "wallet_getCapabilities", [alice]), {});
      }),
  );

  it.effect("has none of the accounts on a chain the app gave it, until it asks again", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const wallet = yield* TestWallet.make({
        accounts: [alice],
        permitted: true,
        like: { ...metamask, eip7702: [ANVIL, 10] },
        chains: [ANVIL],
      });
      const sign = ask(wallet, "personal_sign", ["0x01", alice]);
      yield* ask(wallet, "wallet_addEthereumChain", [added]);
      yield* sign;
      yield* ask(wallet, "wallet_switchEthereumChain", [{ chainId: "0xa" }]);
      const requests = [
        sign,
        ask(wallet, "eth_sendTransaction", [{ from: alice, to: alice }]),
        ask(wallet, "wallet_sendCalls", [
          sendCalls([{ to: alice, data: "0x" }], { chainId: "0xa", from: alice }),
        ]),
      ];
      for (const request of requests) assert.strictEqual((yield* Effect.flip(request)).code, 4100);
      yield* ask(wallet, "wallet_requestPermissions", [{ eth_accounts: {} }]);
      yield* sign;
    }),
  );
});

anvil("TestWallet like MetaMask and Rainbow", (it) => {
  it.effect("answers 4001 when the user refuses the upgrade of their account", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const approve = ({ method }: TestWallet.Request) => Effect.succeed(method !== "upgrade");
      for (const like of [{ ...metamask, eip7702: [ANVIL] }, rainbow]) {
        const wallet = yield* TestWallet.make({
          accounts: [alice],
          permitted: true,
          like,
          atomic: "ready",
          approve,
        });
        const request = sendCalls([{ to: alice, data: "0x" }], { from: alice });
        assert.strictEqual((yield* refusal(wallet, "wallet_sendCalls", [request])).code, 4001);
      }
    }),
  );
});

anvil("TestWallet like Rainbow", (it) => {
  it.effect("needs every field of wallet_sendCalls, `from` among them", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const probe = yield* deploy(Probe);
      const wallet = yield* TestWallet.make({ accounts: [alice], permitted: true, like: rainbow });
      const calls = [{ to: probe, data: set(7n) }];
      assert.deepStrictEqual(yield* refusal(wallet, "wallet_sendCalls", [sendCalls(calls)]), {
        code: -32602,
        message: "Invalid params",
      });
      const sent = yield* ask(wallet, "wallet_sendCalls", [sendCalls(calls, { from: alice })]);
      assert.strictEqual((yield* Chain.mined((sent as { readonly id: Hash.Hash }).id)).from, alice);
      assert.deepStrictEqual(yield* ask(wallet, "wallet_getCapabilities", [alice]), {
        "0x7a69": { atomic: { status: "supported" } },
      });
    }),
  );

  it.effect("answers -32004 for an account it cannot delegate, and with its flag off", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const probe = yield* deploy(Probe);
      const calls = [{ to: probe, data: set(7n) }];
      const undelegated = yield* TestWallet.make({
        accounts: [alice],
        permitted: true,
        like: rainbow,
        atomic: "unsupported",
      });
      const delegation = {
        code: -32004,
        message: "Delegation not available: unsupported_keychain",
      };
      assert.deepStrictEqual(
        yield* refusal(undelegated, "wallet_getCapabilities", [alice]),
        delegation,
      );
      assert.deepStrictEqual(
        yield* refusal(undelegated, "wallet_sendCalls", [sendCalls(calls, { from: alice })]),
        delegation,
      );
      // what ethect reads of -32004: a wallet with no capability
      const read = yield* Wallet.getCapabilities(alice).pipe(through(undelegated), Effect.flip);
      assert.strictEqual(read._tag === "RpcError" && read.reason._tag, "MethodNotSupported");

      const off = yield* TestWallet.make({
        accounts: [alice],
        permitted: true,
        like: rainbow,
        atomic: "none",
      });
      for (const [method, params] of [
        ["wallet_getCapabilities", [alice]],
        ["wallet_sendCalls", [sendCalls(calls, { from: alice })]],
        ["wallet_getCallsStatus", ["0x1234"]],
      ] as const) {
        assert.deepStrictEqual(yield* refusal(off, method, params), {
          code: -32004,
          message: "EIP-5792 methods are not enabled",
        });
      }
    }),
  );
});

anvil("TestWallet like Rainbow: chains and permissions", (it) => {
  it.effect("batches on no chain the app gave it", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const wallet = yield* TestWallet.make({
        accounts: [alice],
        permitted: true,
        like: rainbow,
        chains: [ANVIL],
      });
      yield* ask(wallet, "wallet_addEthereumChain", [added]);
      const can = yield* ask(wallet, "wallet_getCapabilities", [alice]);
      assert.deepStrictEqual(statuses(can), { "0x7a69": "supported", "0xa": "unsupported" });
    }),
  );

  it.effect("reads no permission, and answers an error to one it takes back", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const wallet = yield* TestWallet.make({ accounts: [alice], like: rainbow });
      assert.strictEqual((yield* refusal(wallet, "wallet_getPermissions", [])).code, -32004);
      assert.strictEqual((yield* refusal(wallet, "wallet_unknown", [])).code, -32004);
      const revoke = refusal(wallet, "wallet_revokePermissions", [{ eth_accounts: {} }]);
      assert.strictEqual((yield* revoke).code, -32603);
      assert.deepStrictEqual(yield* ask(wallet, "eth_accounts", []), []);
    }),
  );
});

anvil("TestWallet like Rabby", (it) => {
  it.effect("has no EIP-5792: -32601 for each of its methods, whatever `atomic` says", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const wallet = yield* TestWallet.make({
        accounts: [alice],
        permitted: true,
        like: rabby,
        atomic: "supported",
      });
      for (const method of [
        "wallet_getCapabilities",
        "wallet_sendCalls",
        "wallet_getCallsStatus",
      ]) {
        assert.deepStrictEqual(yield* refusal(wallet, method, []), {
          code: -32601,
          message: `method [${method}] doesn't has corresponding handler`,
        });
      }
      // a token its user took: no answer
      const token = { type: "ERC20", options: { address: alice } };
      const request = { method: "wallet_watchAsset", params: token };
      assert.isUndefined(yield* Effect.promise(() => wallet.provider.request(request)));
      // what is not EIP-5792 is answered as before
      assert.deepStrictEqual(yield* Wallet.accounts().pipe(through(wallet)), [alice]);
    }),
  );

  it.effect("signs and sends for the account it is on, and no other", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const wallet = yield* TestWallet.make({
        accounts: [alice, bob],
        permitted: true,
        like: rabby,
      });
      const other = { code: -32602, message: "from should be same as current address" };
      for (const [method, params] of [
        ["personal_sign", ["0x01", bob]],
        ["eth_signTypedData_v4", [bob, "{}"]],
        ["eth_sendTransaction", [{ from: bob, to: alice }]],
      ] as const) {
        assert.deepStrictEqual(yield* refusal(wallet, method, params), other);
      }
      // in any case, its own account signs
      yield* ask(wallet, "personal_sign", ["0x01", Address.checksum(alice)]);
    }),
  );

  it.effect("holds the 4902 of a chain it does not know in an internal error", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const wallet = yield* TestWallet.make({ accounts: [alice], like: rabby });
      const message =
        'Unrecognized chain ID "0x2105". Try adding the chain using wallet_switchEthereumChain first.';
      assert.deepStrictEqual(
        yield* refusal(wallet, "wallet_switchEthereumChain", [{ chainId: "0x2105" }]),
        { code: -32603, message, data: { originalError: { code: 4902, message } } },
      );
      // a chain it knows is switched to as anywhere
      yield* Wallet.switchEthereumChain({ chainId: ANVIL }).pipe(through(wallet));
    }),
  );
});

anvil("TestWallet like any of them", (it) => {
  it.effect.each([
    { like: ambire, code: -32600 },
    { like: metamask, code: -32603 },
    { like: rabby, code: -32602 },
    { like: rainbow, code: -32600 },
  ])("signs typed data for the chain it is on: $like._tag refuses another", ({ like, code }) =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const wallet = yield* TestWallet.make({ accounts: [alice], permitted: true, like });
      const mail = (chainId: number) =>
        JSON.stringify({
          domain: { chainId },
          primaryType: "Mail",
          types: {
            EIP712Domain: [{ name: "chainId", type: "uint256" }],
            Mail: [{ name: "contents", type: "string" }],
          },
          message: { contents: "Hello" },
        });
      const elsewhere = refusal(wallet, "eth_signTypedData_v4", [alice, mail(8453)]);
      assert.strictEqual((yield* elsewhere).code, code);
      yield* ask(wallet, "eth_signTypedData_v4", [alice, mail(ANVIL)]);
    }),
  );
});

anvil("TestWallet like each of them: a transaction for another chain", (it) => {
  it.effect.each([ambire, metamask, rainbow, safe])("$_tag sends it on its own", (like) =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const wallet = yield* TestWallet.make({ accounts: [alice], permitted: true, like });
      const from = Address.checksum(alice);
      const before = yield* Eth.getBalance(bob);
      yield* ask(wallet, "eth_sendTransaction", [{ from, to: bob, value: "0x1", chainId: "0x1" }]);
      // the hash a Safe gives is no transaction's: what it did is what there is to wait for
      const after = yield* Effect.repeat(Eth.getBalance(bob), { until: (held) => held !== before });
      assert.strictEqual(after - before, 1n);
    }),
  );

  it.effect("Rabby refuses it, and sends one for the chain it is on", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const wallet = yield* TestWallet.make({ accounts: [alice], permitted: true, like: rabby });
      const payment = (chainId: string) => [{ from: alice, to: bob, value: "0x1", chainId }];
      assert.deepStrictEqual(yield* refusal(wallet, "eth_sendTransaction", payment("0x1")), {
        code: -32602,
        message: "chainId should be same as current chainId",
      });
      const hash = (yield* ask(wallet, "eth_sendTransaction", payment("0x7a69"))) as Hash.Hash;
      assert.strictEqual((yield* Chain.mined(hash)).status, "success");
    }),
  );
});

anvil("TestWallet like Safe", (it) => {
  it.effect("answers a hash no node knows, and says the transaction in the status alone", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const probe = yield* deploy(Probe);
      const wallet = yield* TestWallet.make({ accounts: [alice], permitted: true, like: safe });
      const from = Address.checksum(alice);
      const two = [
        { to: probe, data: set(7n) },
        { to: probe, data: set(8n) },
      ];
      const batch = yield* ask(wallet, "wallet_sendCalls", [sendCalls(two, { from, id: "0x01" })]);
      const alone = yield* ask(wallet, "eth_sendTransaction", [{ from, ...two[0] }]);
      const { id } = batch as { readonly id: Hash.Hash };
      for (const [hash, calls] of [
        [id, 2],
        [alone as Hash.Hash, 1],
      ] as const) {
        assert.match(hash, /^0x[0-9a-f]{64}$/);
        assert.isNull(yield* Eth.getTransactionByHash(hash));
        const status = (yield* Effect.repeat(ask(wallet, "wallet_getCallsStatus", [hash]), {
          until: (answer) => (answer as { readonly status: number }).status !== 100,
        })) as {
          readonly id: Hash.Hash;
          readonly status: number;
          readonly chainId: string;
          readonly atomic: boolean;
          readonly receipts: ReadonlyArray<{ readonly transactionHash: Hash.Hash }>;
        };
        assert.deepInclude(status, { id: hash, status: 200, chainId: "0x7a69", atomic: true });
        // one receipt per call, all of the one transaction
        assert.strictEqual(status.receipts.length, calls);
        const [{ transactionHash }] = status.receipts as [{ transactionHash: Hash.Hash }];
        assert.isTrue(status.receipts.every((each) => each.transactionHash === transactionHash));
        assert.strictEqual((yield* Chain.mined(transactionHash)).status, "success");
      }
      assert.notStrictEqual(id, alone);
    }),
  );

  it.effect("compares its address as text, and gives its failures no code of their own", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const wallet = yield* TestWallet.make({ accounts: [alice], permitted: true, like: safe });
      const supported = { atomicBatch: { supported: true }, atomic: { status: "supported" } };
      const asked = (address: string) => ask(wallet, "wallet_getCapabilities", [address]);
      assert.deepStrictEqual(yield* asked(Address.checksum(alice)), { "0x7a69": supported });
      assert.deepStrictEqual(yield* asked(alice), {});
      const refused = (method: string, param: unknown) => refusal(wallet, method, [param]);
      assert.deepStrictEqual(yield* refused("wallet_sendCalls", sendCalls([], { from: alice })), {
        code: -32000,
        message: "Invalid from address",
      });
      const elsewhere = sendCalls([], { from: Address.checksum(alice), chainId: "0xa" });
      assert.deepStrictEqual(yield* refused("wallet_sendCalls", elsewhere), {
        code: -32000,
        message: "Safe is not on chain 31337",
      });
      assert.deepStrictEqual(yield* refused("wallet_getCallsStatus", "0x1234"), {
        code: -32000,
        message: "Transaction not found",
      });
    }),
  );

  it.effect("has an account that is a contract, for as long as the wallet is", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const isContract = (account: Address.Address) =>
        Effect.map(Eth.getCode(account, "latest"), (code) => code !== "0x");
      yield* Effect.scoped(
        Effect.gen(function* () {
          const wallet = yield* TestWallet.make({ accounts: [alice], like: safe });
          assert.isTrue(yield* isContract(alice));
          assert.isFalse(yield* isContract(bob));
          yield* wallet.setAccounts([bob]);
          yield* ask(wallet, "eth_accounts", []);
          assert.isTrue(yield* isContract(bob));
        }),
      );
      assert.isFalse(yield* isContract(alice));
      assert.isFalse(yield* isContract(bob));
    }),
  );
});

anvil("TestWallet: the permissions of each wallet", (it) => {
  const named = [{ parentCapability: "eth_accounts" }];
  const eth_accounts = [{ eth_accounts: {} }];

  it.effect("Rabby names the method, and asks nothing of a page it knows", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const prompts: Array<string> = [];
      const approve = ({ method }: { readonly method: string }) =>
        Effect.sync(() => prompts.push(method) > 0);
      const wallet = yield* TestWallet.make({
        accounts: [alice],
        permitted: true,
        like: rabby,
        approve,
      });
      assert.deepStrictEqual(yield* ask(wallet, "wallet_getPermissions", []), named);
      assert.deepStrictEqual(yield* ask(wallet, "wallet_requestPermissions", eth_accounts), named);
      assert.deepStrictEqual(prompts, []);
      yield* ask(wallet, "wallet_revokePermissions", eth_accounts);
      assert.deepStrictEqual(yield* ask(wallet, "wallet_getPermissions", []), []);
      assert.deepStrictEqual(yield* ask(wallet, "wallet_requestPermissions", eth_accounts), named);
      assert.deepStrictEqual(prompts, ["wallet_requestPermissions"]);
    }),
  );

  it.effect("Ambire lists those a page asked for, and asks nothing of a page it knows", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const wallet = yield* TestWallet.make({
        accounts: [alice],
        permitted: true,
        like: ambire,
        approve: () => Effect.succeed(false),
      });
      assert.deepStrictEqual(yield* ask(wallet, "wallet_getPermissions", []), []);
      const given = yield* ask(wallet, "wallet_requestPermissions", eth_accounts);
      assert.deepStrictEqual(yield* ask(wallet, "wallet_getPermissions", []), given);
      yield* ask(wallet, "wallet_revokePermissions", eth_accounts);
      assert.deepStrictEqual(yield* ask(wallet, "wallet_getPermissions", []), []);
      assert.deepStrictEqual(yield* ask(wallet, "eth_accounts", []), []);
    }),
  );

  it.effect("Safe has none of the three, and no list of tokens", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const wallet = yield* TestWallet.make({ accounts: [alice], permitted: true, like: safe });
      for (const method of [
        "wallet_getPermissions",
        "wallet_requestPermissions",
        "wallet_revokePermissions",
        "wallet_watchAsset",
      ]) {
        assert.strictEqual((yield* refusal(wallet, method, eth_accounts)).code, -32000);
      }
      assert.lengthOf((yield* ask(wallet, "eth_accounts", [])) as Array<unknown>, 1);
    }),
  );

  it.effect("Rainbow has one of the three, and answers an error once it did it", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const wallet = yield* TestWallet.make({ accounts: [alice], like: rainbow });
      for (const method of ["wallet_getPermissions", "wallet_requestPermissions"]) {
        assert.strictEqual((yield* refusal(wallet, method, eth_accounts)).code, -32004);
      }
      const revoked = yield* refusal(wallet, "wallet_revokePermissions", eth_accounts);
      assert.deepStrictEqual(revoked, { code: -32603, message: "next" });
      assert.deepStrictEqual(yield* ask(wallet, "eth_accounts", []), []);
    }),
  );
});

anvil("TestWallet: a page that connects twice", (it) => {
  /** Two requests to connect, the second while the window of the first is open: how each ends. */
  const twice = Effect.fnUntraced(function* (like: TestWallet.Profile, yes: boolean) {
    const { alice } = yield* users;
    const windows = yield* Queue.make<Deferred.Deferred<boolean>>();
    let opened = 0;
    const wallet = yield* TestWallet.make({
      accounts: [alice],
      like,
      approve: () =>
        Effect.gen(function* () {
          opened++;
          const answer = yield* Deferred.make<boolean>();
          yield* Queue.offer(windows, answer);
          return yield* Deferred.await(answer);
        }),
    });
    const connect = Effect.match(ask(wallet, "eth_requestAccounts", []), {
      onSuccess: () => "connected",
      onFailure: ({ code }) => code,
    });
    const first = yield* Effect.forkChild(connect);
    const window = yield* Queue.take(windows);
    const second = yield* Effect.forkChild(connect);
    yield* Effect.repeat(Effect.andThen(Effect.yieldNow, wallet.requests), {
      until: (requests) => requests.length > 1,
    });
    // one window, whatever the wallet
    assert.strictEqual(opened, 1);
    yield* Deferred.succeed(window, yes);
    const answers = [yield* Fiber.join(first)];
    // a wallet that asks again: this time, yes
    if (like._tag === "Rainbow") yield* Deferred.succeed(yield* Queue.take(windows), true);
    answers.push(yield* Fiber.join(second));
    return { answers, opened };
  });

  it.effect("MetaMask and Rabby refuse the second, each with its code", () =>
    Effect.gen(function* () {
      for (const [like, code] of [
        [metamask, -32002],
        [rabby, -32001],
      ] as const) {
        assert.deepStrictEqual(yield* twice(like, true), {
          answers: ["connected", code],
          opened: 1,
        });
        assert.deepStrictEqual(yield* twice(like, false), { answers: [4001, code], opened: 1 });
      }
    }),
  );

  it.effect("Ambire gives both the answer of the one window", () =>
    Effect.gen(function* () {
      const both = { answers: ["connected", "connected"], opened: 1 };
      assert.deepStrictEqual(yield* twice(ambire, true), both);
      assert.deepStrictEqual(yield* twice(ambire, false), { answers: [4001, 4001], opened: 1 });
    }),
  );

  it.effect("Rainbow asks its user again once the first is answered", () =>
    Effect.gen(function* () {
      const both = { answers: ["connected", "connected"], opened: 2 };
      assert.deepStrictEqual(yield* twice(rainbow, true), both);
      assert.deepStrictEqual(yield* twice(rainbow, false), {
        answers: [4001, "connected"],
        opened: 2,
      });
    }),
  );

  it.effect("is told by ethect of the window that is open, with Rabby's code too", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      for (const like of [metamask, rabby]) {
        const { wallet, requests } = yield* TestWallet.make({
          accounts: [alice],
          like,
          approve: () => Effect.never,
        });
        yield* Effect.gen(function* () {
          yield* Effect.forkChild(Effect.exit(Connection.connect(wallet)));
          yield* Effect.repeat(Effect.andThen(Effect.yieldNow, requests), {
            until: (asked) => asked.length > 0,
          });
          const error = yield* Effect.flip(Connection.connect(wallet));
          assert.strictEqual(error._tag === "SignerError" && error.reason._tag, "RequestPending");
        }).pipe(Effect.provide(Layer.provideMerge(Connection.layer(), Wallets.of([wallet]))));
      }
    }),
  );
});

anvil("TestWallet: silent methods", (it) => {
  it.effect("takes them and answers none until unlocked, and everything else meanwhile", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const wallet = yield* TestWallet.make({
        accounts: [alice],
        permitted: true,
        like: ambire,
        silent: ["wallet_getCapabilities"],
      });
      const asked = [Address.checksum(alice)];
      const held = yield* Effect.forkChild(ask(wallet, "wallet_getCapabilities", asked));
      // taken: the request is in, and nothing answers it
      yield* Effect.repeat(Effect.andThen(Effect.yieldNow, wallet.requests), {
        until: (requests) => requests.length > 0,
      });
      // answered after it: the held one is still waiting for its password
      assert.deepStrictEqual(yield* Wallet.accounts().pipe(through(wallet)), [alice]);
      assert.isUndefined(held.pollUnsafe());
      assert.deepStrictEqual(
        (yield* wallet.requests).map((request) => request.method),
        ["wallet_getCapabilities", "eth_accounts"],
      );

      yield* wallet.unlock;
      const answer = { atomicBatch: { supported: true }, auxiliaryFunds: { supported: true } };
      assert.deepInclude(((yield* Fiber.join(held)) as Record<string, object>)["0x7a69"], answer);
      // and every request from then on
      const now = (yield* ask(wallet, "wallet_getCapabilities", asked)) as Record<string, object>;
      assert.deepInclude(now["0x7a69"], answer);
    }),
  );
});
