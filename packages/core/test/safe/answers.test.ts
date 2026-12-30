/** What the page around says of the Safe, as an app reads it. */
import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Layer, Option, Result, Stream } from "effect";
import { TestClock } from "effect/testing";
import { encodeAbiParameters } from "viem";
import * as Message from "../../src/crypto/Message.ts";
import { Address, Hash, type Tx } from "../../src/index.ts";
import { make } from "../../src/safe/app/messages.ts";
import { FAILURE, SUCCESS } from "../../src/safe/executions.ts";
import { Contract } from "../../src/safe/contract.ts";
import { hash as messageHash } from "../../src/safe/message.ts";
import * as SafeApp from "../../src/safe/SafeApp.ts";
import { alice, bob } from "../signer/wallet/scripted.ts";
import {
  type Around,
  around,
  type Executed,
  history,
  ranIn,
  Refusal,
  type Script,
  SITE,
  turn,
} from "./around.ts";

const safe = Address.makeUnsafe("0x5afe5afe5afe5afe5afe5afe5afe5afe5afe5afe");
const ID = Hash.keccak256Utf8("a transaction of the Safe");
const HASH = Hash.keccak256Utf8("the transaction that executed it");
const wire = Address.checksum;

const info = {
  safeAddress: wire(safe),
  chainId: 1,
  threshold: 2,
  owners: [wire(alice), wire(bob)],
  isReadOnly: true,
  nonce: 7,
  implementation: wire(alice),
  modules: [wire(bob)],
  guard: wire(alice),
  fallbackHandler: wire(bob),
  version: "1.3.0+L2",
};

/** Runs with this page around. */
const inside =
  (page: Around) =>
  <A, E>(program: Effect.Effect<A, E, SafeApp.SafeApp>) =>
    Effect.provide(program, Layer.effect(SafeApp.SafeApp)(make(page)));

const saying = (script: Script) => around(SITE, { getSafeInfo: () => info, ...script });

const pending: Tx.Handle = {
  _tag: "Handle",
  kind: "wallet",
  id: ID,
  chainId: 1,
  from: safe,
};

/** Where a transaction stands, as Safe's service tells of it. */
const details = (
  txStatus: string,
  signed: ReadonlyArray<Address.Address>,
  txHash: string | null = null,
) => ({
  txStatus,
  txHash,
  detailedExecutionInfo: {
    safeTxHash: ID,
    nonce: 7,
    confirmationsRequired: 2,
    confirmations: signed.map((owner) => ({ signer: { value: wire(owner) }, signature: "0x" })),
    signers: [{ value: wire(alice), name: "Alice" }, { value: wire(bob) }],
  },
});

describe("SafeApp.info", () => {
  it.effect("is the Safe, with what it does not have left out", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* inside(saying({}))(SafeApp.info), {
        address: safe,
        chainId: 1,
        version: "1.3.0+L2",
        owners: [alice, bob],
        threshold: 2,
        nonce: 7,
        modules: [bob],
        guard: alice,
        fallbackHandler: bob,
        readOnly: true,
      });
      const bare = { ...info, modules: null, guard: null, fallbackHandler: null, version: null };
      assert.deepStrictEqual(yield* inside(saying({ getSafeInfo: () => bare }))(SafeApp.info), {
        address: safe,
        chainId: 1,
        owners: [alice, bob],
        threshold: 2,
        nonce: 7,
        modules: [],
        readOnly: true,
      });
    }),
  );

  it.effect("says what cannot be read, and holds it", () =>
    Effect.gen(function* () {
      const page = saying({ getSafeInfo: () => ({ ...info, owners: ["alice"] }) });
      const error = yield* Effect.flip(inside(page)(SafeApp.info));
      assert.strictEqual(error.reason._tag, "Unreadable");
      assert.include(error.message, "answered getSafeInfo in a shape that cannot be read");
      assert.strictEqual(error.cause?._tag, "CodecError");
    }),
  );
});

describe("SafeApp.balances", () => {
  it.effect("is what the Safe has, and what it is worth", () =>
    Effect.gen(function* () {
      const item = (tokenInfo: object, balance: string, fiatBalance: string) => ({
        tokenInfo: { address: Address.zero, logoUri: null, ...tokenInfo },
        balance,
        fiatBalance,
        fiatConversion: "1",
      });
      const page = saying({
        getSafeBalances: () => ({
          fiatTotal: "3204.5",
          items: [
            item(
              { type: "NATIVE_TOKEN", name: "Ether", symbol: "ETH", decimals: 18 },
              "1000000000000000000",
              "3000",
            ),
            item(
              {
                type: "ERC20",
                address: wire(bob),
                name: "Example",
                symbol: "EX",
                decimals: 6,
                logoUri: "https://example.com/ex.png",
              },
              "204500000",
              "204.5",
            ),
            item(
              { type: "ERC721", address: wire(alice), name: "Art", symbol: "ART", decimals: null },
              "1",
              "0",
            ),
          ],
        }),
      });
      assert.deepStrictEqual(yield* inside(page)(SafeApp.balances({ currency: "USD" })), [
        { name: "Ether", symbol: "ETH", decimals: 18, amount: 10n ** 18n, worth: "3000" },
        {
          token: bob,
          name: "Example",
          symbol: "EX",
          decimals: 6,
          logo: "https://example.com/ex.png",
          amount: 204_500_000n,
          worth: "204.5",
        },
        { token: alice, name: "Art", symbol: "ART", decimals: 0, amount: 1n, worth: "0" },
      ]);
      yield* inside(page)(SafeApp.balances());
      assert.deepStrictEqual(
        page.sent.filter(({ method }) => method === "getSafeBalances").map(({ params }) => params),
        [{ currency: "usd" }, { currency: "usd" }],
      );
    }),
  );
});

describe("where a transaction stands", () => {
  it.effect("is asked by the hash the owners sign, in either form a submit gives it", () =>
    Effect.gen(function* () {
      const page = saying({ getTxBySafeTxHash: () => details("SUCCESS", [bob, alice], HASH) });
      const transactions: Tx.Transactions = {
        _tag: "Transactions",
        from: safe,
        chainId: 1,
        hashes: [ID],
      };
      for (const submitted of [pending, transactions]) {
        assert.deepStrictEqual(yield* inside(page)(SafeApp.status(submitted)), {
          _tag: "Executed",
          safeTxHash: ID,
          nonce: 7,
          required: 2,
          confirmedBy: [bob, alice],
          notYet: [],
          hash: HASH,
        });
      }
      assert.deepStrictEqual(page.sent.at(-1)!.params, { safeTxHash: ID });
    }),
  );

  it.effect("is not asked of a Safe on another chain than the one that sent it", () =>
    Effect.gen(function* () {
      const page = saying({ getTxBySafeTxHash: () => details("SUCCESS", [bob], HASH) });
      const failed = yield* Effect.flip(inside(page)(SafeApp.status({ ...pending, chainId: 10 })));
      assert.strictEqual(failed.reason._tag, "Outside");
      assert.deepStrictEqual(page.asked(), []);
    }),
  );

  // Safe's service says so of any transaction whose nonce is used, until it has seen it run
  describe("that Safe's service calls cancelled", () => {
    const other = (nonce: number) => Hash.keccak256Utf8(`another transaction, ${nonce}`);
    /**
     * The Safe used seven nonces long ago, then these, one block after the other from `block`. Those of
     * one `run` are in one block.
     */
    const after = (block: number, ...ran: ReadonlyArray<Omit<Executed, "block">>) => [
      ...Array.from({ length: 7 }, (_, nonce) => ({ block: nonce + 1, of: other(nonce) })),
      ...ran.map((one, index) => ({ ...one, block: one.run ? block : block + index })),
    ];
    const others = [{ of: other(7) }, { of: other(8) }, { of: other(9) }];

    /** The records of Safe's service: it has not seen this one run, and the others it has. */
    const records = ({ safeTxHash }: { readonly safeTxHash: Hash.Hash }) => {
      if (safeTxHash === ID) return details("CANCELLED", [bob]);
      const nonce = Array.from({ length: 20 }, (_, n) => n).find((n) => other(n) === safeTxHash)!;
      const { detailedExecutionInfo, ...rest } = details("SUCCESS", [bob], ranIn(safeTxHash));
      return { ...rest, detailedExecutionInfo: { ...detailedExecutionInfo, safeTxHash, nonce } };
    };

    const said = (node: ReturnType<typeof history>, script: Script = {}) =>
      Effect.map(
        inside(saying({ getTxBySafeTxHash: records, rpcCall: node, ...script }))(
          SafeApp.status(pending),
        ),
        (status) => ("hash" in status ? [status._tag, status.hash] : [status._tag]),
      );

    it("is looked for by the events of the contract", () => {
      assert.strictEqual<string>(SUCCESS, Contract.ExecutionSuccess.topic);
      assert.strictEqual<string>(FAILURE, Contract.ExecutionFailure.topic);
    });

    it.effect("is what the logs of the Safe say, when it ran", () =>
      Effect.gen(function* () {
        const executed = ["Executed", ranIn(ID)];
        // a moment ago, and long before others
        assert.deepStrictEqual(yield* said(history(safe, 500, after(500, { of: ID }))), executed);
        for (const isOld of [false, true]) {
          const ran = after(500, { of: ID, isOld }, ...others);
          assert.deepStrictEqual(yield* said(history(safe, 90_000, ran)), executed);
        }
        const failed = after(500, { of: ID, fails: true });
        assert.deepStrictEqual(yield* said(history(safe, 501, failed)), ["Failed", ranIn(ID)]);
        // on a chain that has fewer blocks than it takes to settle
        const young = history(safe, 9, after(8, { of: ID }));
        assert.deepStrictEqual(yield* said(young), executed);
      }),
    );

    it.effect("is found by counting back, over as many reads of the logs as it takes", () =>
      Effect.gen(function* () {
        // the first read is of the 1,000 blocks that end ten before the latest: 88,991 to 89,990
        const ran = after(88_990, { of: ID }, ...others.slice(1));
        const node = history(safe, 90_000, ran);
        assert.deepStrictEqual(yield* said(node), ["Executed", ranIn(ID)]);
        // a node that gives the logs of other contracts too
        const loose: typeof node = (asked) => {
          const answer = node(asked);
          if (!Array.isArray(answer)) return answer;
          return answer.flatMap((log) => [log, { ...log, address: alice, logIndex: "0x64" }]);
        };
        assert.deepStrictEqual(yield* said(loose), ["Executed", ranIn(ID)]);
      }),
    );

    it.effect("was replaced once another one that took its nonce is ten blocks deep", () =>
      Effect.gen(function* () {
        const ran = after(500, ...others);
        assert.deepStrictEqual(yield* said(history(safe, 509, ran)), ["NonceUsed"]);
        assert.deepStrictEqual(yield* said(history(safe, 510, ran)), ["Replaced"]);
        assert.deepStrictEqual(yield* said(history(safe, 9_000_000, ran)), ["Replaced"]);
      }),
    );

    it.effect("is not replaced by what ran inside it, nor by what it ran inside", () =>
      Effect.gen(function* () {
        const run = Hash.keccak256Utf8("the transaction that ran both");
        // the log of the inner one is the first
        const outer = after(500, { of: other(8), run }, { of: ID, run });
        assert.deepStrictEqual(yield* said(history(safe, 520, outer)), ["Executed", run]);
        const inner = after(500, { of: ID, run }, { of: other(6), run }).toSpliced(6, 1);
        assert.deepStrictEqual(yield* said(history(safe, 520, inner)), ["Executed", run]);
        // and one that ran another did replace it
        const instead = after(500, { of: other(8), run }, { of: other(7), run });
        assert.deepStrictEqual(yield* said(history(safe, 520, instead)), ["Replaced"]);
      }),
    );

    it.effect("is not replaced for a node that is behind with its logs, and does not say so", () =>
      Effect.gen(function* () {
        const full = history(safe, 520, after(500, { of: ID }));
        const late: typeof full = (asked) => {
          const answer = full(asked);
          return Array.isArray(answer)
            ? answer.filter((log) => log.blockNumber !== "0x1f4")
            : answer;
        };
        assert.deepStrictEqual(yield* said(late), ["NonceUsed"]);
      }),
    );

    it.effect("is not replaced by what the Safe of the same address did on another chain", () =>
      Effect.gen(function* () {
        const here = history(safe, 520, after(500, { of: ID }));
        const there = history(safe, 9_000, after(500, ...others));
        // the user goes there after so many answers of the node
        for (const answers of [0, 1, 2]) {
          let asked = 0;
          const node: typeof here = (question) => (asked++ < answers ? here : there)(question);
          const getSafeInfo = () => (asked > answers ? { ...info, chainId: 10 } : info);
          assert.deepStrictEqual(yield* said(node, { getSafeInfo }), ["NonceUsed"]);
        }
        // nor when it is another Safe by then
        const getSafeInfo = () => (asked > 0 ? { ...info, safeAddress: wire(alice) } : info);
        let asked = 0;
        const node: typeof here = (question) => {
          asked++;
          return there(question);
        };
        assert.deepStrictEqual(yield* said(node, { getSafeInfo }), ["NonceUsed"]);
      }),
    );

    it.effect("is not replaced by one that Safe's service does not know to have run", () =>
      Effect.gen(function* () {
        const node = history(safe, 520, after(500, ...others));
        const getTxBySafeTxHash = ({ safeTxHash }: { readonly safeTxHash: Hash.Hash }) => ({
          ...records({ safeTxHash }),
          txHash: null,
        });
        assert.deepStrictEqual(yield* said(node, { getTxBySafeTxHash }), ["NonceUsed"]);
      }),
    );

    it.effect("waits still while the node cannot say what took its nonce", () =>
      Effect.gen(function* () {
        const ran = after(500, ...others);
        // it reads the logs of a few blocks at once, and these are too far back
        assert.deepStrictEqual(yield* said(history(safe, 90_000, ran, 5_000)), ["NonceUsed"]);
        // it is behind Safe's service
        assert.deepStrictEqual(yield* said(history(safe, 499, ran)), ["NonceUsed"]);
        // it has lost the logs
        const full = history(safe, 90_000, ran);
        const bare: typeof full = (asked) => (asked.call === "eth_getLogs" ? [] : full(asked));
        assert.deepStrictEqual(yield* said(bare), ["NonceUsed"]);
        const down = () => {
          throw new Refusal("Request failed");
        };
        assert.deepStrictEqual(yield* said(down), ["NonceUsed"]);
      }),
    );

    it.effect("is followed until it is known to have run", () =>
      Effect.gen(function* () {
        const states = [
          details("AWAITING_CONFIRMATIONS", [bob]),
          // the last owner signed and executed it at once: Safe's service has seen neither
          details("CANCELLED", [bob]),
          details("SUCCESS", [bob, alice], HASH),
        ];
        // and the node has the nonce, and no logs yet
        const page = saying({
          getTxBySafeTxHash: () => states.shift(),
          rpcCall: (asked) =>
            asked.call === "eth_getLogs" ? [] : history(safe, 500, after(500, { of: ID }))(asked),
        });
        const followed = yield* SafeApp.changes(pending).pipe(
          Stream.map(({ _tag }) => _tag),
          Stream.runCollect,
          inside(page),
          Effect.forkChild,
        );
        for (let i = 0; i < 3; i++) {
          yield* turn;
          yield* TestClock.adjust("5 seconds");
        }
        assert.deepStrictEqual(yield* Fiber.join(followed), [
          "Confirming",
          "NonceUsed",
          "Executed",
        ]);
      }),
    );
  });

  it.effect("is followed until it is over, each state once", () =>
    Effect.gen(function* () {
      const states = [
        details("AWAITING_CONFIRMATIONS", []),
        details("AWAITING_CONFIRMATIONS", []),
        details("AWAITING_CONFIRMATIONS", [bob]),
        details("AWAITING_EXECUTION", [bob, alice]),
        // it ran, and Safe's service does not say yet in which transaction
        details("SUCCESS", [bob, alice]),
        details("SUCCESS", [bob, alice], HASH),
      ];
      const page = saying({ getTxBySafeTxHash: () => states.shift() });
      const followed = yield* SafeApp.changes(pending).pipe(
        Stream.map((status) => `${status._tag} ${status.confirmedBy.length}`),
        Stream.runCollect,
        inside(page),
        Effect.forkChild,
      );
      yield* turn;
      for (let i = 0; i < 5; i++) {
        yield* TestClock.adjust("5 seconds");
        yield* turn;
      }
      assert.deepStrictEqual(yield* Fiber.join(followed), [
        "Confirming 0",
        "Confirming 1",
        "Confirmed 2",
        "Executed 2",
      ]);
    }),
  );

  it.effect("is followed through an outage of Safe's service, asked less and less often", () =>
    Effect.gen(function* () {
      let service: "up" | "down" = "up";
      let state = details("AWAITING_CONFIRMATIONS", [bob]);
      const page = saying({
        getTxBySafeTxHash: ({ safeTxHash }) => {
          if (service === "down") throw new Refusal("Request failed");
          // the one that took its nonce has a record too
          return safeTxHash === ID ? state : details("SUCCESS", [bob], HASH);
        },
        rpcCall: history(
          safe,
          50,
          Array.from({ length: 8 }, (_, nonce) => ({
            block: nonce,
            of: Hash.keccak256Utf8(`${nonce}`),
          })),
        ),
      });
      const seen: Array<string> = [];
      const following = yield* SafeApp.changes(pending).pipe(
        Stream.runForEach((status) => Effect.sync(() => void seen.push(status._tag))),
        inside(page),
        Effect.forkChild,
      );
      yield* turn;
      service = "down";
      state = details("CANCELLED", [bob]);
      const minutes = Effect.fnUntraced(function* (count: number) {
        for (let i = 0; i < count * 30; i++) {
          yield* TestClock.adjust("2 seconds");
          yield* turn;
        }
      });
      yield* minutes(5);
      const asked = page.sent.length;
      yield* minutes(5);
      // once a minute by then
      assert.strictEqual(page.sent.length, asked + 5);
      assert.isUndefined(following.pollUnsafe());
      assert.deepStrictEqual(seen, ["Confirming"]);
      service = "up";
      yield* minutes(1);
      yield* Fiber.join(following);
      assert.deepStrictEqual(seen, ["Confirming", "Replaced"]);
    }),
  );

  it.effect("is asked less often while the owners take their time, or as the app says", () =>
    Effect.gen(function* () {
      /** The questions of the first quarter of an hour, and of the minute after it. */
      const questions = Effect.fnUntraced(function* (options?: { readonly interval: "5 seconds" }) {
        const page = saying({
          getTxBySafeTxHash: () => details("AWAITING_CONFIRMATIONS", [bob]),
        });
        const following = yield* SafeApp.changes(pending, options).pipe(
          Stream.runDrain,
          inside(page),
          Effect.forkChild,
        );
        const seconds = Effect.fnUntraced(function* (count: number) {
          for (let i = 0; i < count; i += 5) {
            yield* turn;
            yield* TestClock.adjust("5 seconds");
          }
          yield* turn;
          return page.asked().length;
        });
        const quarter = yield* seconds(15 * 60);
        const last = (yield* seconds(60)) - quarter;
        yield* Fiber.interrupt(following);
        return [quarter, last] as const;
      });
      const [quarter, last] = yield* questions();
      assert.isBelow(quarter, 110);
      assert.strictEqual(last, 4);
      assert.deepStrictEqual(yield* questions({ interval: "5 seconds" }), [181, 12]);
    }),
  );

  it.effect("is not followed in no Safe, nor when nothing it hears can be read", () =>
    Effect.gen(function* () {
      const follow = (page: Around) =>
        Effect.flip(inside(page)(Stream.runDrain(SafeApp.changes(pending))));
      assert.strictEqual((yield* follow(around("https://other.example"))).reason._tag, "Outside");
      const odd = saying({ getTxBySafeTxHash: () => ({ txStatus: "LOST" }) });
      assert.strictEqual((yield* follow(odd)).reason._tag, "Unreadable");
    }),
  );
});

describe("a signature that was asked for before", () => {
  it.effect("is none while an owner is missing", () =>
    Effect.gen(function* () {
      const page = saying({});
      const asking = yield* Effect.forkChild(inside(page)(SafeApp.signedMessage("Hello")));
      yield* turn;
      yield* TestClock.adjust("5 seconds");
      assert.deepStrictEqual(yield* Fiber.join(asking), Option.none());
    }),
  );

  it.effect("is found by the version of the Safe, asked of the Safe when the page gives none", () =>
    Effect.gen(function* () {
      const { version: _version, ...unsaid } = info;
      const page = saying({
        getSafeInfo: () => unsaid,
        rpcCall: () => encodeAbiParameters([{ type: "string" }], ["1.1.1"]),
        getOffChainSignature: () => "0x51",
      });
      assert.deepStrictEqual(
        yield* inside(page)(SafeApp.signedMessage("Hello")),
        Option.some("0x51"),
      );
      const digest = Result.getOrThrow(Message.digest("Hello"));
      const known = messageHash({ address: safe, chainId: 1, version: "1.1.1" }, digest);
      assert.strictEqual(page.sent.at(-1)!.params, known);
    }),
  );

  it.effect("fails when the page around does, and for what nobody can sign", () =>
    Effect.gen(function* () {
      const page = saying({
        getOffChainSignature: () => {
          throw new Refusal("Request failed");
        },
      });
      const refused = yield* Effect.flip(inside(page)(SafeApp.signedMessage("Hello")));
      assert.deepStrictEqual(refused.reason, { _tag: "Refused", answer: "Request failed" });
      const nonsense = yield* Effect.flip(
        inside(page)(
          SafeApp.signedTypedData({ domain: {}, types: {}, primaryType: "Order", message: {} }),
        ),
      );
      // nobody was asked: there is no answer
      assert.deepStrictEqual(nonsense.reason, { _tag: "Refused" });
      assert.include(nonsense.message, "This can be signed by nobody");
    }),
  );
});
