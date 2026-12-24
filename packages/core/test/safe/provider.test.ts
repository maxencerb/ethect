/** The Safe around the page as an EIP-1193 provider: what it asks for each method, and what it answers. */
import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Result } from "effect";
import { TestClock } from "effect/testing";
import * as Message from "../../src/crypto/Message.ts";
import * as TypedData from "../../src/crypto/TypedData.ts";
import { Address, Hash, Hex, type Signer } from "../../src/index.ts";
import { make } from "../../src/safe/app/messages.ts";
import * as Provider from "../../src/safe/app/provider.ts";
import { SafeApp } from "../../src/safe/app/service.ts";
import { hash as messageHash } from "../../src/safe/message.ts";
import type { Safe } from "../../src/safe.ts";
import { bob } from "../signer/wallet/scripted.ts";
import { around, Refusal, type Script, SITE, turn } from "./around.ts";

const safe: Safe.Info = {
  address: Address.makeUnsafe("0x5afe5afe5afe5afe5afe5afe5afe5afe5afe5afe"),
  chainId: 1,
  version: "1.4.1",
  owners: [bob],
  threshold: 1,
  nonce: 0,
  modules: [],
};
const account = Address.checksum(safe.address);
const to = Address.checksum(bob);
const ID = Hash.keccak256Utf8("a transaction of the Safe");
const HASH = Hash.keccak256Utf8("the transaction that executed it");
const SIGNATURE = `0x${"51".repeat(65)}` as const;
const REJECTED = "Transaction was rejected";

const receipt = {
  transactionHash: HASH,
  transactionIndex: "0x0",
  blockHash: Hash.keccak256Utf8("a block"),
  blockNumber: "0x10",
  from: to,
  to: account,
  cumulativeGasUsed: "0x5208",
  gasUsed: "0x5208",
  effectiveGasPrice: "0x1",
  contractAddress: null,
  logs: [],
  logsBloom: `0x${"00".repeat(256)}`,
  type: "0x2",
  status: "0x1",
};

/** The hash the owners sign for a digest. */
const signedAs = (digest: Result.Result<Hash.Hash, unknown>) =>
  messageHash(safe, Result.getOrThrow(digest));

/** What the service of the page around tells of a transaction. */
const details = (txStatus: string, txHash: string | null = null) => ({
  txStatus,
  txHash,
  detailedExecutionInfo: {
    safeTxHash: ID,
    nonce: 3,
    confirmationsRequired: 1,
    confirmations: [{ signer: { value: to } }],
    signers: [{ value: to }],
  },
});

/** The node of the page around. */
const node =
  (answers: Readonly<Record<string, unknown>>) =>
  ({ call }: { readonly call: string }) => {
    if (!(call in answers)) throw new Refusal("Request failed");
    return answers[call];
  };
const deployed = node({ eth_getCode: "0x6001", eth_getTransactionReceipt: receipt });

/** The provider, over a page that answers as the script says. A request gives what it rejects with. */
const opened = Effect.fnUntraced(function* (script: Script = {}) {
  const page = around(SITE, { getSafeInfo: () => ({}), rpcCall: deployed, ...script });
  const app = yield* make(page);
  yield* turn;
  const provider = yield* Effect.provideService(Provider.make(safe), SafeApp, app);
  const request = (method: string, ...params: ReadonlyArray<unknown>) =>
    Effect.tryPromise({
      try: () => provider.request({ method, params }),
      catch: (error) => error as Error & { readonly code: number },
    });
  /** What the page around was asked, by method, with the params. */
  const asked = (method: string) =>
    page.sent.filter((question) => question.method === method).map(({ params }) => params);
  return { asked, page, provider, request };
});

const batch = (more: object = {}) => ({
  version: "2.0.0",
  chainId: "0x1",
  from: account,
  atomicRequired: true,
  calls: [{ to, value: "0x5", data: "0x1234" }, { to }],
  ...more,
});

describe("the provider of a Safe", () => {
  it.effect("says what the Safe is, and asks nothing for it", () =>
    Effect.gen(function* () {
      const { page, provider, request } = yield* opened();
      assert.deepStrictEqual(yield* request("eth_accounts"), [account]);
      assert.deepStrictEqual(yield* request("eth_requestAccounts"), [account]);
      assert.strictEqual(yield* request("eth_chainId"), "0x1");
      const atomic = { "0x1": { atomic: { status: "supported" } } };
      assert.deepStrictEqual(yield* request("wallet_getCapabilities", account), atomic);
      assert.deepStrictEqual(yield* request("wallet_getCapabilities", account, ["0x1"]), atomic);
      assert.deepStrictEqual(yield* request("wallet_getCapabilities", account, ["0xa"]), {});
      assert.isNull(yield* request("wallet_switchEthereumChain", { chainId: "0x1" }));
      const elsewhere = yield* Effect.flip(
        request("wallet_switchEthereumChain", { chainId: "0xa" }),
      );
      assert.strictEqual(elsewhere.code, 4200);
      assert.include(elsewhere.message, "this one is on 1. Open a Safe of chain 10");
      const unknown = yield* Effect.flip(request("wallet_watchAsset", {}));
      assert.strictEqual(unknown.code, 4200);
      assert.instanceOf(unknown, Error);
      assert.deepStrictEqual(page.asked(), []);
      // the Safe and its chain never change under a page
      assert.isUndefined(provider.on("accountsChanged", () => assert.fail()));
      assert.isUndefined(provider.removeListener("accountsChanged", () => assert.fail()));
    }),
  );

  describe("sends", () => {
    const sending = { sendTransactions: () => ({ safeTxHash: ID }) };

    it.effect("a batch, whose id is the hash the owners sign", () =>
      Effect.gen(function* () {
        const { asked, page, request } = yield* opened(sending);
        assert.deepStrictEqual(yield* request("wallet_sendCalls", batch()), { id: ID });
        assert.deepStrictEqual(asked("sendTransactions"), [
          {
            txs: [
              { to: bob, value: "5", data: "0x1234" },
              { to: bob, value: "0", data: "0x" },
            ],
          },
        ]);
        assert.deepStrictEqual(asked("rpcCall"), [
          { call: "eth_getCode", params: [account, "latest"] },
        ]);
        // the Safe has its code for good: it is read once
        yield* request("wallet_sendCalls", batch());
        assert.deepStrictEqual(page.asked(), ["rpcCall", "sendTransactions", "sendTransactions"]);
      }),
    );

    it.effect("one transaction, without the gas the app asks for", () =>
      Effect.gen(function* () {
        const { asked, request } = yield* opened(sending);
        const sent = yield* request("eth_sendTransaction", {
          from: safe.address,
          to,
          value: "0x5",
          gas: "0x5208",
        });
        assert.strictEqual(sent, ID);
        assert.deepStrictEqual(asked("sendTransactions"), [
          { txs: [{ to: bob, value: "5", data: "0x" }] },
        ]);
      }),
    );

    it.effect("nothing it has no place for", () =>
      Effect.gen(function* () {
        const { page, request } = yield* opened(sending);
        const refused = (method: string, params: unknown) =>
          Effect.map(Effect.flip(request(method, params)), ({ code }) => code);
        const send = (more: object) => refused("wallet_sendCalls", batch(more));
        assert.strictEqual(yield* send({ chainId: "0xa" }), 5710);
        assert.strictEqual(yield* send({ from: to }), 4100);
        assert.strictEqual(yield* send({ calls: [{ to }, { data: "0x00" }] }), -32602);
        assert.strictEqual(yield* send({ calls: "none" }), -32602);
        assert.strictEqual(yield* send({ capabilities: { paymasterService: {} } }), 5700);
        const sponsored = [{ to, capabilities: { paymasterService: {} } }];
        assert.strictEqual(yield* send({ calls: sponsored }), 5700);
        assert.strictEqual(yield* refused("eth_sendTransaction", { from: to, to }), 4100);
        assert.strictEqual(yield* refused("eth_sendTransaction", { data: "0x00" }), -32602);
        assert.deepStrictEqual(page.asked(), []);
        // one the app can do without is left out
        yield* request(
          "wallet_sendCalls",
          batch({ capabilities: { paymasterService: { optional: true } } }),
        );
        assert.include(page.asked(), "sendTransactions");
      }),
    );

    it.effect("for as long as the owner takes, and says who refused", () =>
      Effect.gen(function* () {
        const { page, request } = yield* opened();
        const sent = yield* Effect.forkChild(request("wallet_sendCalls", batch()));
        yield* turn;
        yield* TestClock.adjust("3 days");
        page.answer("sendTransactions", { safeTxHash: ID });
        assert.deepStrictEqual(yield* Fiber.join(sent), { id: ID });

        for (const [error, code] of [
          [REJECTED, 4001],
          ["Request failed", -32603],
        ] as const) {
          const refused = yield* Effect.forkChild(
            Effect.flip(request("wallet_sendCalls", batch())),
          );
          yield* turn;
          page.refuse("sendTransactions", error);
          const failure = yield* Fiber.join(refused);
          assert.strictEqual(failure.code, code);
          assert.include(failure.message, error);
        }
        const odd = yield* Effect.forkChild(Effect.flip(request("wallet_sendCalls", batch())));
        yield* turn;
        page.answer("sendTransactions", { hash: ID });
        assert.strictEqual((yield* Fiber.join(odd)).code, -32603);
      }),
    );
  });

  it.effect("refuses to have a Safe that is not deployed sign", () =>
    Effect.gen(function* () {
      const { page, request } = yield* opened({ rpcCall: node({ eth_getCode: "0x" }) });
      for (const [method, ...params] of [
        ["wallet_sendCalls", batch()],
        ["eth_sendTransaction", { to }],
        ["personal_sign", Hex.fromUtf8("Hello"), account],
        ["eth_signTypedData_v4", account, JSON.stringify(order)],
      ] as const) {
        const error = yield* Effect.flip(request(method, ...params));
        assert.strictEqual(error.code, -32003);
        assert.include(error.message, "activate it in Safe{Wallet} first");
      }
      // it is asked each time: the owner may activate it meanwhile
      assert.deepStrictEqual(page.asked(), ["rpcCall", "rpcCall", "rpcCall", "rpcCall"]);
    }),
  );

  it.effect("lets the owner see for themself when the node of the page fails", () =>
    Effect.gen(function* () {
      const { request } = yield* opened({
        rpcCall: node({}),
        sendTransactions: () => ({ safeTxHash: ID }),
      });
      assert.strictEqual(yield* request("eth_sendTransaction", { to }), ID);
    }),
  );

  describe("says what became of a batch", () => {
    const known = { version: "2.0.0", id: ID, chainId: "0x1", atomic: true };

    it.effect("by the state of the transaction", () =>
      Effect.gen(function* () {
        const reverted = { ...receipt, status: "0x0" };
        for (const [txStatus, txHash, expected] of [
          ["AWAITING_CONFIRMATIONS", null, { status: 100, receipts: [] }],
          ["AWAITING_EXECUTION", null, { status: 100, receipts: [] }],
          // the service knows it ran, and not in which transaction yet
          ["SUCCESS", null, { status: 100, receipts: [] }],
          ["SUCCESS", HASH, { status: 200, receipts: [receipt] }],
          // the calls failed in a transaction that did not
          ["FAILED", HASH, { status: 500, receipts: [reverted] }],
          ["CANCELLED", null, { status: 400, receipts: [] }],
        ] as const) {
          const { asked, request } = yield* opened({
            getTxBySafeTxHash: () => details(txStatus, txHash),
          });
          const status = (yield* request("wallet_getCallsStatus", ID)) as {
            readonly receipts: ReadonlyArray<object>;
          };
          const { receipts, ...rest } = status;
          assert.deepStrictEqual<object>(rest, { ...known, status: expected.status });
          assert.strictEqual(receipts.length, expected.receipts.length);
          for (const [index, one] of expected.receipts.entries()) {
            const { blockHash, status: ran, transactionHash } = one;
            assert.deepInclude(receipts[index], { blockHash, status: ran, transactionHash });
          }
          assert.deepStrictEqual(asked("getTxBySafeTxHash"), [{ safeTxHash: ID }]);
        }
      }),
    );

    it.effect("as pending while its node has no receipt", () =>
      Effect.gen(function* () {
        const { request } = yield* opened({
          rpcCall: node({ eth_getTransactionReceipt: null }),
          getTxBySafeTxHash: () => details("SUCCESS", HASH),
        });
        assert.deepStrictEqual(yield* request("wallet_getCallsStatus", ID), {
          ...known,
          status: 100,
          receipts: [],
        });
      }),
    );

    it.effect("and knows no id that is no hash", () =>
      Effect.gen(function* () {
        const { page, request } = yield* opened();
        const error = yield* Effect.flip(request("wallet_getCallsStatus", "0x1234"));
        assert.strictEqual(error.code, 5730);
        assert.deepStrictEqual(page.asked(), []);
      }),
    );

    it.effect("at most every 2 seconds, and never what was true before", () =>
      Effect.gen(function* () {
        let state = details("AWAITING_EXECUTION");
        const { asked, request } = yield* opened({ getTxBySafeTxHash: () => state });
        const status = Effect.map(
          request("wallet_getCallsStatus", ID),
          (answer) => (answer as { readonly status: number }).status,
        );
        assert.strictEqual(yield* status, 100);
        const next = yield* Effect.forkChild(status);
        yield* turn;
        yield* TestClock.adjust("1999 millis");
        assert.strictEqual(asked("getTxBySafeTxHash").length, 1);
        state = details("CANCELLED");
        yield* TestClock.adjust("1 millis");
        assert.strictEqual(yield* Fiber.join(next), 400);
        // after a pause it is asked at once
        yield* TestClock.adjust("2 seconds");
        assert.strictEqual(yield* status, 400);
        assert.strictEqual(asked("getTxBySafeTxHash").length, 3);
      }),
    );

    it.effect("after asking a service that fails again, for 7.5 seconds", () =>
      Effect.gen(function* () {
        let failures = 4;
        const { asked, request } = yield* opened({
          getTxBySafeTxHash: () => {
            if (failures-- > 0) throw new Refusal("Request failed");
            return details("CANCELLED");
          },
        });
        const waited = yield* Effect.forkChild(request("wallet_getCallsStatus", ID));
        for (const pause of [0, 500, 1_000, 2_000, 4_000]) {
          yield* turn;
          yield* TestClock.adjust(pause);
        }
        assert.deepInclude((yield* Fiber.join(waited)) as object, { status: 400 });
        assert.strictEqual(asked("getTxBySafeTxHash").length, 5);

        failures = 5;
        const failed = yield* Effect.forkChild(Effect.flip(request("wallet_getCallsStatus", ID)));
        for (const pause of [0, 500, 1_000, 2_000, 4_000]) {
          yield* turn;
          yield* TestClock.adjust(pause);
        }
        assert.strictEqual((yield* Fiber.join(failed)).code, -32603);
      }),
    );
  });

  describe("signs", () => {
    const text = "Sign in to Example\n\nNonce: 1 é";
    const message = signedAs(Message.digest(text));
    const personalSign = ["personal_sign", Hex.fromUtf8(text), safe.address] as const;

    it.effect("a text, and typed data", () =>
      Effect.gen(function* () {
        const typed = signedAs(TypedData.digest(order));
        const { asked, request } = yield* opened({
          signMessage: () => ({ messageHash: message, signature: SIGNATURE }),
          signTypedMessage: () => ({ messageHash: typed, signature: SIGNATURE }),
        });
        assert.strictEqual(yield* request(...personalSign), SIGNATURE);
        assert.deepStrictEqual(asked("signMessage"), [{ message: text }]);
        const wire = JSON.stringify(order);
        assert.strictEqual(yield* request("eth_signTypedData_v4", account, wire), SIGNATURE);
        assert.deepStrictEqual(asked("signTypedMessage"), [{ typedData: JSON.parse(wire) }]);
      }),
    );

    it.effect("nothing Safe{Wallet} would read as something else", () =>
      Effect.gen(function* () {
        const { page, request } = yield* opened();
        const refused = (...params: ReadonlyArray<unknown>) =>
          Effect.flip(request("personal_sign", ...params));
        assert.include((yield* refused("0xff00ff", account)).message, "these bytes are none");
        // a text that is the hex of a text: Safe{Wallet} signs what it is the hex of
        const hex = yield* refused(Hex.fromUtf8(Hex.fromUtf8("Hello")), account);
        assert.strictEqual(hex.code, -32602);
        assert.include(hex.message, "would sign the text that 0x48656c6c6f is the hex of");
        assert.strictEqual((yield* refused(Hex.fromUtf8("Hello"), to)).code, 4100);
        const typed = yield* Effect.flip(request("eth_signTypedData_v4", account, "{"));
        assert.strictEqual(typed.code, -32602);
        assert.deepStrictEqual(page.asked(), []);
      }),
    );

    it.effect("hex that is the bytes of no text, as the text it is", () =>
      Effect.gen(function* () {
        for (const text of [`0x${"ff".repeat(32)}`, "0x123", "0xzz"]) {
          const { asked, request } = yield* opened({
            signMessage: () => ({
              messageHash: signedAs(Message.digest(text)),
              signature: SIGNATURE,
            }),
          });
          const signature = yield* request("personal_sign", Hex.fromUtf8(text), account);
          assert.strictEqual(signature, SIGNATURE);
          assert.deepStrictEqual(asked("signMessage"), [{ message: text }]);
        }
      }),
    );

    it.effect("and refuses a signature that is of another message", () =>
      Effect.gen(function* () {
        const { request } = yield* opened({
          signMessage: () => ({ messageHash: ID, signature: SIGNATURE }),
        });
        const error = yield* Effect.flip(request(...personalSign));
        assert.strictEqual(error.code, -32603);
        assert.include(error.message, "another message");
      }),
    );

    it.effect("once every owner has, when the page answers before", () =>
      Effect.gen(function* () {
        const { asked, page, request } = yield* opened({
          signMessage: () => ({ messageHash: message }),
        });
        const signing = yield* Effect.forkChild(request(...personalSign));
        yield* turn;
        // no answer while an owner is missing: 5 seconds for it, then 5 more before the next one
        yield* TestClock.adjust("5 seconds");
        yield* turn;
        assert.deepStrictEqual(asked("getOffChainSignature"), [message]);
        yield* TestClock.adjust("5 seconds");
        assert.deepStrictEqual(asked("getOffChainSignature"), [message, message]);
        page.answer("getOffChainSignature", SIGNATURE);
        assert.strictEqual(yield* Fiber.join(signing), SIGNATURE);
      }),
    );

    it.effect("on chain, with an empty signature once it is executed", () =>
      Effect.gen(function* () {
        let state = details("AWAITING_CONFIRMATIONS");
        const { request } = yield* opened({
          signMessage: () => ({ safeTxHash: ID }),
          getTxBySafeTxHash: () => state,
        });
        const signing = yield* Effect.forkChild(request(...personalSign));
        yield* turn;
        yield* TestClock.adjust("1 day");
        assert.isUndefined(signing.pollUnsafe());
        state = details("SUCCESS", HASH);
        yield* TestClock.adjust("5 seconds");
        assert.strictEqual(yield* Fiber.join(signing), "0x");

        state = details("CANCELLED");
        const error = yield* Effect.flip(request(...personalSign));
        assert.strictEqual(error.code, -32003);
      }),
    );
  });

  it.effect("is disconnected once the page around does not answer", () =>
    Effect.gen(function* () {
      const { request } = yield* opened({ rpcCall: () => receipt, getTxBySafeTxHash: undefined! });
      const waited = yield* Effect.forkChild(Effect.flip(request("wallet_getCallsStatus", ID)));
      // five questions of 10 seconds each, and the pauses between them
      for (let i = 0; i < 12; i++) {
        yield* turn;
        yield* TestClock.adjust("5 seconds");
      }
      assert.strictEqual((yield* Fiber.join(waited)).code, 4900);
    }),
  );
});

const order: Signer.TypedData = {
  domain: { name: "Example", version: "1", chainId: 1, verifyingContract: bob },
  types: { Order: [{ name: "amount", type: "uint256" }] },
  primaryType: "Order",
  message: { amount: "12" },
};
