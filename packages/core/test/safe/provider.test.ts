/** The Safe around the page as an EIP-1193 provider: what it asks for each method, and what it answers. */
import { assert, describe, it } from "@effect/vitest";
import { Effect, Exit, Fiber, Result, Scope } from "effect";
import { TestClock } from "effect/testing";
import { encodeAbiParameters } from "viem";
import * as Message from "../../src/crypto/Message.ts";
import * as TypedData from "../../src/crypto/TypedData.ts";
import { Address, Hash, Hex, type Signer } from "../../src/index.ts";
import { make } from "../../src/safe/app/messages.ts";
import * as Provider from "../../src/safe/app/provider.ts";
import { SafeApp } from "../../src/safe/app/service.ts";
import { hash as messageHash } from "../../src/safe/message.ts";
import type { Safe } from "../../src/safe.ts";
import * as RpcError from "../../src/errors/RpcError.ts";
import * as Refusals from "../../src/signer/refusals.ts";
import * as MockChain from "../harness/mockChain.ts";
import { dateSet, ways } from "../harness/dateSet.ts";
import { bob } from "../signer/wallet/scripted.ts";
import { around, type Executed, history, Refusal, type Script, SITE, turn } from "./around.ts";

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

/** Lets minutes pass, and what waits for them be done. */
const minutes = Effect.fnUntraced(function* (count: number) {
  for (let i = 0; i < count * 30; i++) {
    yield* turn;
    yield* TestClock.adjust("2 seconds");
  }
  yield* turn;
});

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
const YES = `0x1626ba7e${"00".repeat(28)}`;
const chain = {
  eth_getCode: "0x6001",
  eth_getTransactionReceipt: receipt,
  eth_getBlockByNumber: MockChain.blockOf(receipt),
  eth_call: YES,
};
/** A Safe that is past the nonce of the transaction, which its owners did not run. */
const others: ReadonlyArray<Executed> = Array.from({ length: 5 }, (_, nonce) => ({
  block: nonce,
  of: Hash.keccak256Utf8(`another transaction, ${nonce}`),
}));
/** Has the node know these executions of the Safe beside what it answers. */
const knowing =
  (executions: ReadonlyArray<Executed>, answers: Readonly<Record<string, unknown>> = chain) =>
  (asked: { readonly call: string; readonly params: ReadonlyArray<any> }) =>
    ["eth_blockNumber", "eth_getLogs"].includes(asked.call) ||
    asked.params[0]?.data === "0xaffed0e0"
      ? history(safe.address, 100, executions)(asked)
      : // each execution is in a transaction of its own
        asked.call === "eth_getTransactionReceipt" && answers === chain
        ? { ...receipt, transactionHash: asked.params[0] }
        : node(answers)(asked);
const deployed = knowing(others);

const named = { safeAddress: account, chainId: 1, version: "1.4.1" };

/** The provider, over a page that answers as the script says. A request gives what it rejects with. */
const opened = Effect.fnUntraced(function* (script: Script = {}) {
  const { getTxBySafeTxHash } = script;
  const page = around(SITE, {
    getSafeInfo: () => named,
    rpcCall: deployed,
    ...script,
    // the one that took the nonce of the transaction has a record too
    ...(getTxBySafeTxHash && {
      getTxBySafeTxHash: (params) =>
        params.safeTxHash === ID ? getTxBySafeTxHash(params) : details("SUCCESS", HASH),
    }),
  });
  const app = yield* make(page);
  yield* turn;
  const provider = yield* Effect.provideService(Provider.make(safe), SafeApp, app);
  const request = (method: string, ...params: ReadonlyArray<unknown>) =>
    Effect.tryPromise({
      try: () => provider.request({ method, params }),
      catch: (error) => error as Error & { readonly code: number; readonly data?: unknown },
    });
  /** What the page around was asked, by method, with the params. Of the records, that of ID. */
  const asked = (method: string) =>
    page.sent
      .filter((question) => question.method === method)
      .map(({ params }) => params)
      .filter(
        (params) => method !== "getTxBySafeTxHash" || Object.is((params as any).safeTxHash, ID),
      );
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
          chainId: "0x1",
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
        // the Safe is on one chain, and a transaction for another is not sent there
        const elsewhere = yield* Effect.flip(
          request("eth_sendTransaction", { to, chainId: "0xa" }),
        );
        assert.strictEqual(elsewhere.code, -32602);
        assert.strictEqual(
          elsewhere.message,
          "The Safe is on chain 1, and the transaction is for chain 10",
        );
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

  describe("shows one prompt at a time", () => {
    type Asked = readonly [method: string, ...params: ReadonlyArray<unknown>];
    const prompt: Asked = ["eth_sendTransaction", { to }];
    const message: Asked = ["personal_sign", Hex.fromUtf8("Hello"), account];
    const calls: Asked = ["wallet_sendCalls", batch()];

    it.effect("and refuses the next one before it is posted", () =>
      Effect.gen(function* () {
        const { page, request } = yield* opened();
        for (const [open, method] of [
          [prompt, "sendTransactions"],
          [message, "signMessage"],
        ] as const) {
          const first = yield* Effect.forkChild(Effect.flip(request(...open)));
          yield* turn;
          const asked = page.asked().length;
          for (const second of [prompt, message, calls]) {
            const busy = yield* Effect.flip(request(...second));
            assert.strictEqual(busy.code, -32002);
            assert.include(busy.message, "already asking for a signature: finish or close it");
            // the words by which a signer knows that nothing was asked
            assert.isTrue(Refusals.isPending(RpcError.fromWire(busy)));
          }
          assert.strictEqual(page.asked().length, asked);
          // the answer frees it: what is refused is what the owner refused
          page.refuse(method, REJECTED);
          assert.strictEqual((yield* Fiber.join(first)).code, 4001);
        }
        const last = yield* Effect.forkChild(request(...prompt));
        yield* turn;
        page.answer("sendTransactions", { safeTxHash: ID });
        assert.strictEqual(yield* Fiber.join(last), ID);
      }),
    );

    it.effect("for a minute from when it was asked for, however slow the page around is", () =>
      Effect.gen(function* () {
        const page = around(SITE, { getSafeInfo: () => named });
        const app = yield* make(page);
        yield* turn;
        const provider = yield* Effect.provideService(Provider.make(safe), SafeApp, app);
        const request = () =>
          Effect.promise(() =>
            provider.request({ method: "eth_sendTransaction", params: [{ to }] }).then(
              () => undefined,
              (error: Error & { readonly code: number }) => error,
            ),
          );
        const first = yield* Effect.forkChild(request());
        yield* turn;
        // is the Safe deployed? It takes 9 seconds to say so
        yield* TestClock.adjust("9 seconds");
        page.answer("rpcCall", "0x6001");
        yield* turn;
        assert.strictEqual(page.sent.at(-1)!.method, "sendTransactions");
        yield* TestClock.adjust("51 seconds");
        yield* Effect.forkChild(request());
        yield* turn;
        assert.strictEqual(page.asked().filter((it) => it === "sendTransactions").length, 2);
        assert.include((yield* Fiber.join(first))!.message, "does not say whether it was signed");
      }),
    );

    it.effect("for a minute: a window may close with no answer", () =>
      Effect.gen(function* () {
        const { page, request } = yield* opened();
        const first = yield* Effect.forkChild(Effect.flip(request(...message)));
        yield* turn;
        yield* TestClock.adjust("59999 millis");
        assert.strictEqual((yield* Effect.flip(request(...prompt))).code, -32002);
        yield* TestClock.adjust("1 millis");
        const second = yield* Effect.forkChild(Effect.flip(request(...prompt)));
        yield* turn;
        // the page answers for the last request alone: nothing will be heard of the first
        const lost = yield* Fiber.join(first);
        assert.strictEqual(lost.code, -32603);
        assert.include(lost.message, "does not say whether it was signed");
        // "rejected" may be said of the window that was open before, and the owner signs this one
        page.refuse("sendTransactions", REJECTED);
        const unsure = yield* Fiber.join(second);
        assert.strictEqual(unsure.code, -32603);
        assert.include(unsure.message, "this one may have been signed");
        // from here on there is one window again
        const third = yield* Effect.forkChild(Effect.flip(request(...prompt)));
        yield* turn;
        page.refuse("sendTransactions", REJECTED);
        assert.strictEqual((yield* Fiber.join(third)).code, 4001);
      }),
    );
  });

  it.effect("goes on when the clock of the machine is set back", () =>
    Effect.gen(function* () {
      const { page, request } = yield* opened({
        getTxBySafeTxHash: () => details("AWAITING_CONFIRMATIONS"),
      });
      yield* TestClock.setTime(10 * 3_600_000);
      yield* request("wallet_getCallsStatus", ID);
      const first = yield* Effect.forkChild(Effect.flip(request("eth_sendTransaction", { to })));
      yield* turn;
      yield* TestClock.setTime(0);
      const status = yield* Effect.forkChild(request("wallet_getCallsStatus", ID));
      yield* turn;
      yield* TestClock.adjust("1 minute");
      yield* turn;
      assert.isDefined(status.pollUnsafe());
      yield* Effect.forkChild(request("eth_sendTransaction", { to }));
      yield* turn;
      assert.strictEqual(page.asked().filter((it) => it === "sendTransactions").length, 2);
      yield* Fiber.join(first);
    }),
  );

  // Safe{Wallet} keeps the page open when its user goes to a Safe it has shown a moment ago
  it.effect("asks nothing of the owners of another Safe than the one the page was opened in", () =>
    Effect.gen(function* () {
      let shown: object = named;
      const { asked, page, request } = yield* opened({
        getSafeInfo: () => shown,
        sendTransactions: () => ({ safeTxHash: ID }),
      });
      for (const other of [
        { ...named, safeAddress: to },
        { ...named, chainId: 10 },
      ]) {
        shown = other;
        for (const [method, ...params] of [
          ["wallet_sendCalls", batch()],
          ["eth_sendTransaction", { to }],
          ["personal_sign", Hex.fromUtf8("Hello"), account],
          ["eth_signTypedData_v4", account, JSON.stringify(order)],
        ] as const) {
          const error = yield* Effect.flip(request(method, ...params));
          assert.strictEqual(error.code, 4100);
          assert.include(error.message, "Load the page again");
          assert.deepStrictEqual(error.data, { sent: false });
        }
      }
      // its node was asked whether the Safe has code, and no owner was
      assert.deepStrictEqual(new Set(page.asked()), new Set(["rpcCall"]));
      // the user is back
      shown = named;
      assert.strictEqual(yield* request("eth_sendTransaction", { to }), ID);
      assert.strictEqual(asked("sendTransactions").length, 1);
    }),
  );

  it.effect("asks which Safe is around last, right before a prompt", () =>
    Effect.gen(function* () {
      let shown = named;
      const page = around(SITE, {
        getSafeInfo: () => shown,
        sendTransactions: () => ({ safeTxHash: ID }),
      });
      const app = yield* make(page);
      yield* turn;
      const provider = yield* Effect.provideService(Provider.make(safe), SafeApp, app);
      const paying = yield* Effect.forkChild(
        Effect.flip(
          Effect.tryPromise({
            try: () => provider.request({ method: "wallet_sendCalls", params: [batch()] }),
            catch: (error) => error as { readonly code: number },
          }),
        ),
      );
      yield* turn;
      // the node of Safe{Wallet} takes its time to say that the Safe has code, and its user goes away
      shown = { ...named, safeAddress: to };
      page.answer("rpcCall", "0x6001");
      assert.strictEqual((yield* Fiber.join(paying)).code, 4100);
      assert.deepStrictEqual(page.asked(), ["rpcCall"]);
    }),
  );

  // a signer reads there that a payment was not sent: without it, it may be in a block
  it.effect("says that nothing was sent when it cannot tell which Safe is around", () =>
    Effect.gen(function* () {
      let shown: object | undefined = named;
      const { request } = yield* opened({
        getSafeInfo: () => {
          if (shown === undefined) throw new Refusal("Request failed");
          return shown;
        },
      });
      shown = undefined;
      const refused = yield* Effect.flip(request("wallet_sendCalls", batch()));
      assert.deepStrictEqual([refused.code, refused.data], [-32603, { sent: false }]);

      // in no Safe at all
      const app = yield* make(around(), { timeout: "2 seconds" });
      yield* TestClock.adjust("2 seconds");
      const provider = yield* Effect.provideService(Provider.make(safe), SafeApp, app);
      const outside = yield* Effect.flip(
        Effect.tryPromise({
          try: () => provider.request({ method: "wallet_sendCalls", params: [batch()] }),
          catch: (error) => error as { readonly code: number; readonly data?: unknown },
        }),
      );
      assert.deepStrictEqual([outside.code, outside.data], [4900, { sent: false }]);
    }),
  );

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
        // a signer reads there that a payment was not sent
        assert.deepStrictEqual(error.data, { sent: false });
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

    // Safe's service calls a transaction cancelled until it has seen it run
    it.effect("by the node, when Safe{Wallet} says that it was cancelled", () =>
      Effect.gen(function* () {
        const ran = [...others.slice(0, 3), { block: 90, of: ID }];
        for (const [executions, status] of [
          [others, 400],
          [others.slice(0, 3), 100],
          [ran, 200],
          [ran.map((one) => ({ ...one, fails: true })), 500],
        ] as const) {
          const { request } = yield* opened({
            getTxBySafeTxHash: () => details("CANCELLED"),
            rpcCall: knowing(executions),
          });
          assert.deepInclude((yield* request("wallet_getCallsStatus", ID)) as object, { status });
        }
      }),
    );

    it.effect("as reverted when the node says so, whatever Safe's service saw", () =>
      Effect.gen(function* () {
        const { request } = yield* opened({
          rpcCall: node({ ...chain, eth_getTransactionReceipt: { ...receipt, status: "0x0" } }),
          getTxBySafeTxHash: () => details("SUCCESS", HASH),
        });
        const answer = yield* request("wallet_getCallsStatus", ID);
        assert.deepInclude(answer as object, { status: 500 });
        const { receipts } = answer as { readonly receipts: ReadonlyArray<object> };
        assert.deepInclude(receipts[0], { status: "0x0" });
      }),
    );

    it.effect("as pending while its node has no receipt, or gives that of another one", () =>
      Effect.gen(function* () {
        const another = { ...receipt, transactionHash: Hash.keccak256Utf8("another transaction") };
        for (const given of [null, another]) {
          const { request } = yield* opened({
            rpcCall: node({ eth_getTransactionReceipt: given }),
            getTxBySafeTxHash: () => details("SUCCESS", HASH),
          });
          assert.deepStrictEqual(yield* request("wallet_getCallsStatus", ID), {
            ...known,
            status: 100,
            receipts: [],
          });
        }
      }),
    );

    it.effect("as pending while its node builds the block of that receipt", () =>
      Effect.gen(function* () {
        const { request } = yield* opened({
          rpcCall: node({ ...chain, eth_getBlockByNumber: null }),
          getTxBySafeTxHash: () => details("SUCCESS", HASH),
        });
        assert.deepInclude((yield* request("wallet_getCallsStatus", ID)) as object, {
          status: 100,
          receipts: [],
        });
      }),
    );

    it.effect("by the id the app chose: who gave up before the owner answered has no other", () =>
      Effect.gen(function* () {
        const { asked, page, request } = yield* opened({
          getTxBySafeTxHash: () => details("SUCCESS", HASH),
        });
        const status = (id: string) => request("wallet_getCallsStatus", id);
        const prompted = (id: string) =>
          Effect.tap(
            Effect.forkChild(Effect.exit(request("wallet_sendCalls", batch({ id })))),
            () => turn,
          );
        const signed = Hash.keccak256Utf8("a batch the owner signs");
        const refused = Hash.keccak256Utf8("a batch the owner refuses");

        const first = yield* prompted(signed);
        const open = { ...known, id: signed, status: 100, receipts: [] };
        assert.deepStrictEqual(yield* status(signed), open);
        page.answer("sendTransactions", { safeTxHash: ID });
        yield* Fiber.join(first);
        assert.deepInclude((yield* status(signed)) as object, { id: signed, status: 200 });
        assert.deepStrictEqual(asked("getTxBySafeTxHash"), [{ safeTxHash: ID }]);

        const second = yield* prompted(refused);
        page.refuse("sendTransactions", REJECTED);
        yield* Fiber.join(second);
        assert.strictEqual((yield* Effect.flip(status(refused))).code, 5730);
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

    it.effect("less and less often while the owners take their time", () =>
      Effect.gen(function* () {
        const { asked, request } = yield* opened({
          getTxBySafeTxHash: () => details("AWAITING_CONFIRMATIONS"),
        });
        // as a wait does, on a chain with a block every 2 seconds
        yield* request("wallet_getCallsStatus", ID).pipe(
          Effect.andThen(Effect.sleep("2 seconds")),
          Effect.forever,
          Effect.forkChild,
        );
        yield* minutes(1);
        const first = asked("getTxBySafeTxHash").length;
        assert.isAtLeast(first, 28);
        yield* minutes(14);
        // every 15 seconds in the end: 450 would be every 2
        const quarter = asked("getTxBySafeTxHash").length;
        assert.isBelow(quarter, 130);
        yield* minutes(1);
        assert.strictEqual(asked("getTxBySafeTxHash").length, quarter + 4);
      }),
    );

    it.effect("after asking a service that fails again, for ten minutes", () =>
      Effect.gen(function* () {
        let up = true;
        const { asked, request } = yield* opened({
          getTxBySafeTxHash: () => {
            if (!up) throw new Refusal("Request failed");
            return details("CANCELLED");
          },
        });
        // it has answered about this one
        assert.deepInclude((yield* request("wallet_getCallsStatus", ID)) as object, {
          status: 400,
        });
        up = false;
        const waited = yield* Effect.forkChild(request("wallet_getCallsStatus", ID));
        yield* minutes(5);
        assert.isUndefined(waited.pollUnsafe());
        up = true;
        yield* minutes(1);
        assert.deepInclude((yield* Fiber.join(waited)) as object, { status: 400 });

        up = false;
        const before = asked("getTxBySafeTxHash").length;
        const failed = yield* Effect.forkChild(Effect.flip(request("wallet_getCallsStatus", ID)));
        yield* minutes(9);
        assert.isUndefined(failed.pollUnsafe());
        yield* minutes(2);
        assert.strictEqual((yield* Fiber.join(failed)).code, -32603);
        // 0.5 s after the first one, then after twice as long, up to a minute
        assert.isBelow(asked("getTxBySafeTxHash").length - before, 20);
      }),
    );

    it.effect("for ten minutes too for what it has just given to its owners", () =>
      Effect.gen(function* () {
        const { page, request } = yield* opened({
          getTxBySafeTxHash: () => {
            throw new Refusal("Request failed");
          },
        });
        const sent = yield* Effect.forkChild(request("wallet_sendCalls", batch()));
        yield* turn;
        page.answer("sendTransactions", { safeTxHash: ID });
        assert.deepStrictEqual(yield* Fiber.join(sent), { id: ID });
        const failed = yield* Effect.forkChild(Effect.flip(request("wallet_getCallsStatus", ID)));
        yield* minutes(9);
        assert.isUndefined(failed.pollUnsafe());
        yield* minutes(2);
        assert.include((yield* Fiber.join(failed)).message, "Look in the queue of the Safe");
      }),
    );

    it.effect("for one minute when it never said anything of the id to this page", () =>
      Effect.gen(function* () {
        // the id of the page before, whose prompt went with it. Safe{Wallet} answers "Request failed"
        let up = false;
        const { request } = yield* opened({
          getTxBySafeTxHash: () => {
            if (!up) throw new Refusal("Request failed");
            return details("AWAITING_CONFIRMATIONS");
          },
        });
        const asking = Effect.forkChild(Effect.exit(request("wallet_getCallsStatus", ID)));
        for (let times = 0; times < 2; times++) {
          const failed = yield* asking;
          yield* TestClock.adjust("59 seconds");
          yield* turn;
          assert.isUndefined(failed.pollUnsafe());
          yield* minutes(1);
          const error = yield* Effect.flip(Effect.flatten(Fiber.join(failed)));
          assert.strictEqual(error.code, -32603);
          assert.include(error.message, "it does not know it, or the service of Safe is away");
          assert.include(error.message, "Look in the queue of the Safe");
        }
        // it was the service: once it has answered, an outage has ten minutes
        up = true;
        const answered = yield* asking;
        yield* minutes(1);
        assert.isTrue(Exit.isSuccess(yield* Fiber.join(answered)));
        up = false;
        const waited = yield* asking;
        yield* minutes(9);
        assert.isUndefined(waited.pollUnsafe());
      }),
    );

    for (const [to, skew] of ways) {
      it.effect(`for ten minutes too when the date of the machine is set ${to}`, () =>
        Effect.gen(function* () {
          const date = yield* dateSet;
          let up = true;
          const { request } = yield* opened({
            getTxBySafeTxHash: () => {
              if (!up) throw new Refusal("Request failed");
              return details("AWAITING_CONFIRMATIONS");
            },
          }).pipe(date.provide);
          yield* request("wallet_getCallsStatus", ID);
          up = false;
          const failed = yield* Effect.forkChild(Effect.flip(request("wallet_getCallsStatus", ID)));
          yield* minutes(1);
          yield* date.by(skew);
          yield* minutes(8);
          assert.isUndefined(failed.pollUnsafe(), "after 9 minutes");
          yield* minutes(2);
          assert.isDefined(failed.pollUnsafe(), "after 11 minutes");
          assert.strictEqual((yield* Fiber.join(failed)).code, -32603);
        }),
      );
    }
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

    it.effect("as the version of the Safe has it, asked of the Safe when the page gives none", () =>
      Effect.gen(function* () {
        const digest = Result.getOrThrow(Message.digest(text));
        const old = messageHash({ ...safe, version: "1.1.1" }, digest);
        const signing = Effect.fnUntraced(function* (VERSION: unknown) {
          const page = around(SITE, {
            getSafeInfo: () => ({ safeAddress: account, chainId: 1 }),
            rpcCall: node({ ...chain, eth_call: VERSION }),
            signMessage: () => ({ messageHash: old, signature: SIGNATURE }),
          });
          const app = yield* make(page);
          yield* turn;
          const { version: _version, ...unsaid } = safe;
          const provider = yield* Effect.provideService(Provider.make(unsaid), SafeApp, app);
          const [method, ...params] = personalSign;
          const signature = Effect.tryPromise({
            try: () => provider.request({ method, params }),
            catch: (error) => error as { readonly code: number },
          });
          return { page, signature };
        });
        const { signature } = yield* signing(encodeAbiParameters([{ type: "string" }], ["1.1.1"]));
        assert.strictEqual(yield* signature, SIGNATURE);
        // when nobody says it, the owner is not asked for what could not be checked
        const { page, signature: none } = yield* signing("0x");
        assert.strictEqual((yield* Effect.flip(none)).code, -32603);
        assert.notInclude(page.asked(), "signMessage");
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

    it.effect("a text with the mark that starts one, as it is", () =>
      Effect.gen(function* () {
        const marked = "\ufeffHello";
        const { asked, request } = yield* opened({
          signMessage: ({ message }) => ({
            messageHash: signedAs(Message.digest(message)),
            signature: SIGNATURE,
          }),
        });
        const signature = yield* request("personal_sign", Hex.fromUtf8(marked), account);
        assert.strictEqual(signature, SIGNATURE);
        assert.deepStrictEqual(asked("signMessage"), [{ message: marked }]);
      }),
    );

    it.effect("on chain, with an empty signature once it is executed", () =>
      Effect.gen(function* () {
        let state: object | undefined = details("AWAITING_CONFIRMATIONS");
        const { asked, request } = yield* opened({
          signMessage: () => ({ safeTxHash: ID }),
          getTxBySafeTxHash: () => {
            if (state === undefined) throw new Refusal("Request failed");
            return state;
          },
        });
        const signing = yield* Effect.forkChild(request(...personalSign));
        yield* turn;
        yield* TestClock.adjust("1 hour");
        // an outage of Safe's service
        state = undefined;
        yield* minutes(15);
        assert.isUndefined(signing.pollUnsafe());
        state = details("SUCCESS", HASH);
        yield* minutes(1);
        assert.strictEqual(yield* Fiber.join(signing), "0x");
        // the Safe was asked about this message, with that signature
        const [call] = asked("rpcCall").slice(-1) as ReadonlyArray<any>;
        assert.strictEqual(call.call, "eth_call");
        assert.strictEqual(call.params[0].to, account);
        const digest = Result.getOrThrow(Message.digest(text)).slice(2);
        assert.isTrue(call.params[0].data.startsWith(`0x1626ba7e${digest}`));

        state = details("CANCELLED");
        const error = yield* Effect.flip(request(...personalSign));
        assert.strictEqual(error.code, -32003);
      }),
    );

    it.effect("on chain, and refuses a transaction the Safe says signs something else", () =>
      Effect.gen(function* () {
        let said = `0x${"00".repeat(32)}`;
        const { request } = yield* opened({
          signMessage: () => ({ safeTxHash: ID }),
          getTxBySafeTxHash: () => details("SUCCESS", HASH),
          rpcCall: (params) => node({ ...chain, eth_call: said })(params),
        });
        const wrong = yield* Effect.forkChild(Effect.flip(request(...personalSign)));
        yield* minutes(2);
        const error = yield* Fiber.join(wrong);
        assert.strictEqual(error.code, -32603);
        assert.include(error.message, "does not say that it signed this message");
        // a node that is behind Safe's service has a minute
        const late = yield* Effect.forkChild(request(...personalSign));
        yield* turn;
        yield* TestClock.adjust("30 seconds");
        yield* turn;
        assert.isUndefined(late.pollUnsafe());
        said = YES;
        yield* minutes(1);
        assert.strictEqual(yield* Fiber.join(late), "0x");
      }),
    );
  });

  it.effect("is disconnected once the page around does not answer for ten minutes", () =>
    Effect.gen(function* () {
      let isThere = true;
      const { request } = yield* opened({
        getTxBySafeTxHash: () =>
          isThere ? details("AWAITING_CONFIRMATIONS") : new Promise(() => {}),
      });
      yield* request("wallet_getCallsStatus", ID);
      isThere = false;
      const waited = yield* Effect.forkChild(Effect.flip(request("wallet_getCallsStatus", ID)));
      yield* minutes(9);
      assert.isUndefined(waited.pollUnsafe());
      yield* minutes(3);
      assert.strictEqual((yield* Fiber.join(waited)).code, 4900);
    }),
  );

  it.effect("rejects what was asked, and what is asked after, once it is closed", () =>
    Effect.gen(function* () {
      const scope = yield* Scope.make();
      const { page, request } = yield* Scope.provide(opened(), scope);
      const open = yield* Effect.forkChild(Effect.flip(request("eth_sendTransaction", { to })));
      yield* turn;
      assert.include(page.asked(), "sendTransactions");
      yield* Scope.close(scope, Exit.void);
      const after = yield* Effect.flip(request("eth_sendTransaction", { to }));
      for (const error of [yield* Fiber.join(open), after]) {
        assert.strictEqual(error.code, 4900);
        assert.instanceOf(error, Error);
      }
    }),
  );
});

const order: Signer.TypedData = {
  domain: { name: "Example", version: "1", chainId: 1, verifyingContract: bob },
  types: { Order: [{ name: "amount", type: "uint256" }] },
  primaryType: "Order",
  message: { amount: "12" },
};
