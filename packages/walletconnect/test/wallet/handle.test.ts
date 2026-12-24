/** What a request asks, done with the signer of the program, and what the app is told of it. */
import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer, Stream } from "effect";
import { TestClock } from "effect/testing";
import { RpcError } from "@ethect/core/RpcError";
import * as Signer from "@ethect/core/Signer";
import { TransportError } from "@ethect/core/TransportError";
import * as Tx from "@ethect/core/Tx";
import { optimism } from "@ethect/core/chains";
import { Wallet } from "../../src/wallet.ts";
import * as Dapp from "../harness/dapp.ts";
import * as Phone from "../harness/phone.ts";
import { hash, receipt, scripted } from "../harness/signing.ts";

const { alice, bob } = Phone;

/** A wallet that answers all that is asked, with a signer a test writes. */
const answering = (script: Parameters<typeof scripted>[0], offer: Partial<Wallet.Offer> = {}) =>
  Effect.gen(function* () {
    const reached = yield* Phone.reached(
      offer,
      Dapp.wishing([1, 8453], [...Wallet.methods, "wallet_watchAsset"]),
    );
    const { layer, submitted } = scripted(script);
    yield* Stream.runForEach(reached.wallet.requests, Wallet.answer).pipe(
      Effect.provide(Layer.merge(layer, Layer.succeed(Wallet.Wallet)(reached.wallet))),
      Effect.forkScoped,
    );
    const ask = (method: string, params: unknown, chain = 1) =>
      Effect.flatten(reached.app.ask(method, params, { chainId: `eip155:${chain}` }));
    return { ...reached, ask, submitted };
  });

const sent = (...hashes: ReadonlyArray<string>) =>
  Effect.succeed<Tx.Pending>({
    _tag: "Transactions",
    hashes: hashes.map(hash),
    from: alice,
    chainId: 1,
  });

const handle: Tx.Handle = { _tag: "Handle", kind: "erc4337", id: "0x01", from: alice, chainId: 1 };

describe("what an app asks", () => {
  it.effect("of the session is answered from it", () =>
    Effect.gen(function* () {
      const { ask } = yield* answering({}, { accounts: [bob, alice] });
      const both = [
        "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
        "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045",
      ];
      assert.deepStrictEqual(yield* ask("eth_accounts", []), both);
      assert.deepStrictEqual(yield* ask("eth_requestAccounts", undefined), both);
      assert.strictEqual(yield* ask("eth_chainId", [], 8453), "0x2105");
    }),
  );

  it.effect("is signed with the account it names", () =>
    Effect.gen(function* () {
      const signed: Array<unknown> = [];
      const { ask, submitted } = yield* answering(
        {
          signMessage: (account, message) =>
            Effect.sync(() => (signed.push([account, message]), "0x51" as const)),
          signTransaction: (account, call, fields) =>
            Effect.sync(() => {
              signed.push([account, call, fields]);
              return { raw: "0x02", hash: hash("1"), nonce: 0, from: account, chainId: 1 };
            }),
        },
        { accounts: [alice, bob] },
      );
      assert.strictEqual(yield* ask("personal_sign", ["0x00", bob]), "0x51");
      const typed = { types: { A: [] }, primaryType: "A", domain: {}, message: {} };
      assert.strictEqual(yield* ask("eth_signTypedData_v4", [bob, typed]), "0x5162");
      const transaction = { from: bob, to: alice, gas: "0x1" };
      assert.strictEqual(yield* ask("eth_signTransaction", [transaction]), "0x02");
      const call = { to: alice, data: "0x", value: 0n };
      assert.deepStrictEqual(signed, [
        [bob, "0x00"],
        [bob, call, { gas: 1n }],
      ]);
      assert.deepStrictEqual(submitted, []);
    }),
  );

  it.effect("is sent on the chain it names, and the app has the hash", () =>
    Effect.gen(function* () {
      const { ask, submitted } = yield* answering({ submit: () => sent("1") });
      const transaction = { from: alice, to: bob, value: "0x5", nonce: "0x2" };
      assert.strictEqual(yield* ask("eth_sendTransaction", [transaction], 8453), hash("1"));
      assert.deepStrictEqual(submitted, [
        {
          calls: [{ to: bob, data: "0x", value: 5n }],
          atomic: true,
          from: alice,
          chainId: 8453,
          fields: { nonce: 2 },
        },
      ]);
    }),
  );

  it.effect("of a method this wallet does not know is refused", () =>
    Effect.gen(function* () {
      const { ask } = yield* answering({}, { methods: [...Wallet.methods, "wallet_watchAsset"] });
      assert.strictEqual((yield* Effect.flip(ask("wallet_watchAsset", {}))).code, 4200);
    }),
  );

  it.effect("on a chain the wallet has no node for says so", () =>
    Effect.gen(function* () {
      const reached = yield* Phone.reached({ chains: [optimism] }, Dapp.wishing([10]));
      const asking = yield* reached.app.ask("personal_sign", ["0x00"], { chainId: "eip155:10" });
      const request = yield* Phone.next(reached.wallet.requests);
      yield* Wallet.answer(request).pipe(
        Effect.provide(scripted({}).layer),
        Effect.provideService(Wallet.Wallet, reached.wallet),
      );
      assert.strictEqual((yield* Effect.flip(asking)).code, 4901);
    }),
  );
});

describe("a signer that gives a handle", () => {
  it.effect("is waited for: the app is told the hash of the transaction", () =>
    Effect.gen(function* () {
      for (const [_tag, status] of [
        ["included", "0x1"],
        // one that failed has a hash as well, and a receipt that says so
        ["reverted", "0x0"],
      ] as const) {
        const { ask } = yield* answering({
          submit: () => Effect.succeed(handle),
          status: () => Effect.succeed({ _tag, hashes: [hash("7")] }),
          node: (_method, [asked]) => receipt(asked, status),
        });
        assert.strictEqual(yield* ask("eth_sendTransaction", [{ to: bob }]), hash("7"));
      }
    }),
  );

  it.effect("whose call failed in a transaction that did not is said to have failed", () =>
    Effect.gen(function* () {
      const { ask } = yield* answering({
        submit: () => Effect.succeed(handle),
        status: () => Effect.succeed({ _tag: "reverted", hashes: [hash("7")] }),
        node: (_method, [asked]) => receipt(asked),
      });
      const { code, message } = yield* Effect.flip(ask("eth_sendTransaction", [{ to: bob }]));
      assert.strictEqual(code, 3);
      assert.include(message, hash("7"));
    }),
  );

  it.effect("and cannot say what came of it is no refusal", () =>
    Effect.gen(function* () {
      const { ask } = yield* answering({
        submit: () => Effect.succeed(handle),
        status: () => Effect.succeed({ _tag: "dropped" }),
      });
      const { code, message } = yield* Effect.flip(ask("eth_sendTransaction", [{ to: bob }]));
      assert.strictEqual(code, -32603);
      assert.include(message, "The wallet sent this");
    }),
  );
});

describe("a signer that does not do it", () => {
  const cases: ReadonlyArray<
    readonly [
      what: string,
      error: Effect.Error<ReturnType<Signer.Sender["Service"]["submit"]>>,
      code: number,
      isSure: boolean,
    ]
  > = [
    ["the person refused", new Signer.Rejected({ message: "No" }), 4001, true],
    [
      "it cannot",
      new Tx.Unsupported({ reason: "signing", message: "It signs no such thing" }),
      4200,
      true,
    ],
    [
      "it has no such capability",
      new Tx.Unsupported({ reason: "capability", message: "It has none" }),
      5700,
      true,
    ],
    ["the call reverts", new Signer.Estimate.Reverted({ call: 0, data: "0x08c379a0" }), 3, true],
    [
      "the node refuses",
      new RpcError({ code: -32000, message: "insufficient funds", reason: { _tag: "Unknown" } }),
      -32000,
      true,
    ],
    [
      "it has not this account",
      new Signer.Error({ reason: "Unauthorized", message: "Not mine" }),
      4100,
      true,
    ],
    [
      "it is on another chain",
      new Signer.Error({ reason: "ChainMismatch", message: "Elsewhere" }),
      4901,
      true,
    ],
    // and from here on nobody knows whether it is out
    [
      "it was cut off",
      new Signer.Error({ reason: "Disconnected", message: "Gone." }),
      -32603,
      false,
    ],
    ["it says nothing clear", new Signer.Error({ reason: "Unknown", message: "?" }), -32603, false],
    [
      "the node is away",
      new TransportError({
        reason: { _tag: "ConnectionFailed" } as never,
        message: "https://rpc.example.com/v2/marker did not answer",
      }),
      -32603,
      false,
    ],
  ];
  for (const [what, error, code, isSure] of cases) {
    it.effect(`since ${what}: ${code}${isSure ? "" : ", and it may be out"}`, () =>
      Effect.gen(function* () {
        const { ask } = yield* answering({ submit: () => Effect.fail(error) });
        for (const [method, params] of [
          ["eth_sendTransaction", [{ to: bob }]],
          ["wallet_sendCalls", [{ calls: [{ to: bob }] }]],
        ] as const) {
          const refusal = yield* Effect.flip(ask(method, params));
          assert.strictEqual(refusal.code, code);
          assert.strictEqual(refusal.message.includes("It may have been sent"), !isSure);
          assert.notInclude(refusal.message, "marker");
          assert.strictEqual(refusal.data, code === 3 ? "0x08c379a0" : undefined);
        }
      }),
    );
  }

  it.effect("while it only signs says nothing of a transaction", () =>
    Effect.gen(function* () {
      const { ask } = yield* answering({
        signMessage: () =>
          Effect.fail(
            new Signer.Error({
              reason: "Unknown",
              message: "no answer from https://rpc.example.com/marker",
            }),
          ),
      });
      const { code, message } = yield* Effect.flip(ask("personal_sign", ["0x00"]));
      assert.strictEqual(code, -32603);
      assert.strictEqual(message, "no answer from (address)");
    }),
  );
});

describe("several calls", () => {
  const calls = [{ to: bob }, { to: bob, value: "0x1" }];
  const node =
    (mined: Record<string, string>) =>
    (method: string, [asked]: readonly [string]): unknown => {
      const status = mined[asked];
      return method === "eth_getTransactionReceipt" && status !== undefined
        ? receipt(asked, status)
        : null;
    };

  it.effect("go as one when the signer can, and are followed by their id", () =>
    Effect.gen(function* () {
      let state: Tx.Handle.Status = { _tag: "pending" };
      const { ask, submitted } = yield* answering({
        atomic: "ready",
        submit: () => Effect.succeed(handle),
        status: () => Effect.succeed(state),
        node: node({ [hash("7")]: "0x1" }),
      });
      const answer = yield* ask("wallet_sendCalls", [
        { id: "mine", atomicRequired: false, calls, capabilities: { x: { optional: true } } },
      ]);
      // the hashes are not known yet
      assert.deepStrictEqual(answer, { id: "mine" });
      assert.isTrue(submitted[0]!.atomic);
      assert.strictEqual(submitted[0]!.id, "mine");
      assert.deepStrictEqual(submitted[0]!.capabilities, { x: { optional: true } });
      const status = ask("wallet_getCallsStatus", ["mine"]);
      assert.deepStrictEqual(yield* status, {
        version: "2.0.0",
        id: "mine",
        chainId: "0x1",
        status: 100,
        atomic: true,
        receipts: [],
      });
      state = { _tag: "included", hashes: [hash("7")] };
      const done: any = yield* status;
      assert.strictEqual(done.status, 200);
      assert.deepStrictEqual(done.receipts, [
        {
          logs: [
            {
              address: "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045",
              data: "0x",
              topics: [hash("a")],
            },
          ],
          status: "0x1",
          blockHash: hash("b"),
          blockNumber: "0x10",
          gasUsed: "0x5208",
          transactionHash: hash("7"),
        },
      ]);
      state = { _tag: "reverted", hashes: [hash("7")] };
      assert.propertyVal(yield* status, "status", 500);
      state = { _tag: "dropped" };
      assert.propertyVal(yield* status, "status", 400);
    }),
  );

  it.effect("go one by one when the signer cannot and the app lets it", () =>
    Effect.gen(function* () {
      const mined: Record<string, string> = {};
      const { ask, submitted } = yield* answering({
        submit: () => sent("1", "2"),
        // the node of the chain it was sent on, and no other, knows of it
        node: (method, params, chainId) => (chainId === 1 ? node(mined)(method, params) : null),
      });
      const answer: any = yield* ask("wallet_sendCalls", [{ atomicRequired: false, calls }]);
      assert.isFalse(submitted[0]!.atomic);
      assert.match(answer.id, /^0x[0-9a-f]{64}$/);
      assert.deepStrictEqual(answer.capabilities, {
        caip345: { caip2: "eip155:1", transactionHashes: [hash("1"), hash("2")] },
      });
      const status = Effect.map(
        // asked from the other chain: the batch is where it was sent
        ask("wallet_getCallsStatus", [answer.id], 8453),
        (answer: any) => [answer.status, answer.receipts.length, answer.atomic],
      );
      mined[hash("1")] = "0x1";
      assert.deepStrictEqual(yield* status, [100, 0, false]);
      mined[hash("2")] = "0x0";
      assert.deepStrictEqual(yield* status, [600, 2, false]);
      mined[hash("2")] = "0x1";
      assert.deepStrictEqual(yield* status, [200, 2, false]);
      Object.assign(mined, { [hash("1")]: "0x0", [hash("2")]: "0x0" });
      assert.deepStrictEqual(yield* status, [500, 2, false]);
    }),
  );

  it.effect("are all or nothing when the app requires it", () =>
    Effect.gen(function* () {
      const { ask, submitted } = yield* answering({
        submit: ({ atomic }) =>
          atomic
            ? Effect.fail(new Tx.Unsupported({ reason: "atomic", message: "One at a time" }))
            : sent("1", "2"),
      });
      const refusal = yield* Effect.flip(ask("wallet_sendCalls", [{ calls }]));
      assert.strictEqual(refusal.code, 5760);
      assert.lengthOf(submitted, 1);
    }),
  );

  it.effect("of which some went out are no refusal, and never a success", () =>
    Effect.gen(function* () {
      const { ask } = yield* answering({
        submit: () =>
          Effect.fail(
            new Tx.Partial({
              sent: { _tag: "Transactions", hashes: [hash("1")], from: alice, chainId: 1 },
              failedAt: 1,
              message: "The second was refused",
            }),
          ),
        node: node({ [hash("1")]: "0x1" }),
      });
      // with no hash: an app that asks a node itself would take the first call for all of them
      const answer: any = yield* ask("wallet_sendCalls", [{ atomicRequired: false, calls }]);
      assert.deepStrictEqual(Object.keys(answer), ["id"]);
      assert.propertyVal(yield* ask("wallet_getCallsStatus", [answer.id]), "status", 600);
    }),
  );

  it.effect("are sent once under an id, and known to their session alone", () =>
    Effect.gen(function* () {
      const { ask, relay, session, store, wallet } = yield* answering({ submit: () => sent("1") });
      const batch = [{ id: "mine", calls: [{ to: bob }] }];
      yield* ask("wallet_sendCalls", batch);
      assert.strictEqual((yield* Effect.flip(ask("wallet_sendCalls", batch))).code, 5720);
      assert.strictEqual((yield* Effect.flip(ask("wallet_getCallsStatus", ["no"]))).code, 5730);
      assert.isDefined(yield* wallet.batches.get(session, "mine"));
      assert.isUndefined(yield* wallet.batches.get({ ...session, topic: "00" }, "mine"));
      // still there at the next start, and gone with the session
      yield* Effect.scoped(
        Effect.gen(function* () {
          const again = yield* Phone.open(relay, store);
          const [same] = yield* again.sessions;
          yield* TestClock.adjust("1 second");
          assert.isDefined(yield* again.batches.get(same!, "mine"));
        }),
      );
      yield* session.disconnect;
      yield* TestClock.adjust("1 second");
      assert.deepStrictEqual(
        (yield* store.keys).filter((key) => key.includes("/batch/")),
        [],
      );
    }),
  );
});

describe("what a wallet can do", () => {
  it.effect("is said of the chains of the session", () =>
    Effect.gen(function* () {
      const { ask } = yield* answering({
        capabilities: (_account, chainId) =>
          Effect.succeed({
            atomic: chainId === 1 ? "supported" : "unsupported",
            unattended: true,
            all: { paymasterService: { supported: true } },
          }),
      });
      const one = { atomic: { status: "supported" }, paymasterService: { supported: true } };
      const other = { atomic: { status: "unsupported" }, paymasterService: { supported: true } };
      assert.deepStrictEqual(yield* ask("wallet_getCapabilities", [alice]), {
        "0x1": one,
        "0x2105": other,
      });
      assert.deepStrictEqual(yield* ask("wallet_getCapabilities", [alice, ["0x2105", "0xa"]]), {
        "0x2105": other,
      });
      assert.strictEqual((yield* Effect.flip(ask("wallet_getCapabilities", [bob]))).code, 4100);
    }),
  );
});
