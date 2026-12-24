/**
 * One payment is made once, and nobody is told it was not made while it may be: with bundlers and
 * nodes that lose their answers, that are behind, and that say what is wrong.
 */
import { assert } from "@effect/vitest";
import { Context, Effect, Layer, Logger } from "effect";
import { anvil as anvilChain } from "../../src/chains.ts";
import { uint192 } from "../../src/abi/types/integers.ts";
import * as Fn from "../../src/contract/Fn.ts";
import { Bundler, EntryPoint, SmartAccount, UserOperation } from "../../src/erc4337.ts";
import { type Address, Hash, RpcError, Signer, Transport, Tx } from "../../src/index.ts";
import type { _ } from "../../src/internal/names.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { TestBundler } from "../../src/testing.ts";
import { fromLayer } from "../../src/transport/connector.ts";
import { Token } from "../contract/definitions.ts";
import { anvil } from "../harness/anvil.ts";
import {
  between,
  betweenNode,
  bob,
  funded,
  giving,
  hurried,
  key,
  Mine,
  Owned,
  recorded,
  setup,
  silence,
} from "./kit.ts";

/** A bundler that keeps the operations until a test has it send them. */
const Manual = TestBundler.layer({ manual: true });

const answered = (code: number, message: string): Effect.Effect<never, Transport.Error> =>
  Effect.fail(RpcError.fromWire({ code, message }));

/** An account that is there, with ten tokens of which it pays four: once. */
const ready = (token: Address.Address) =>
  Effect.gen(function* () {
    const me = yield* funded;
    yield* Tx.send(giving(token, me, 0n));
    return { me, pay: Token(token).transfer(bob, 4n) };
  });

/** What a signer says of what it gave. */
const statusOf = Effect.fnUntraced(function* (pending: Tx.Pending) {
  assert(pending._tag === "Handle");
  const { status } = yield* Signer.Sender;
  return (yield* status(pending))._tag;
});

const increment = Fn.nonpayable<[key: _]>()("incrementNonce", { inputs: [uint192] });

/** Has an account use its nonce with no operation: the entry point logs nothing of it. */
const incrementNonce = Effect.fnUntraced(function* (me: Address.Address) {
  yield* Anvil.impersonateAccount(me);
  yield* Eth.sendTransactionSync({
    from: me,
    to: EntryPoint.v06.address,
    data: yield* Fn.encode(increment(0n)),
  });
});

/** What the program logs as a warning. */
const warnings = () => {
  const said: Array<string> = [];
  const logger = Logger.make(({ logLevel, message }) => {
    if (logLevel === "Warn") said.push(String(message));
  });
  return { said, layer: Logger.layer([logger]) };
};

anvil("A payment is made once", (it) => {
  it.effect("when the bundler that took it is lost, and the next one was not given it", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const bundler = Effect.map(Layer.build(TestBundler.layer()), (context) =>
        Context.get(context, Bundler.Bundler),
      );
      const [one, two] = [yield* bundler, yield* bundler];
      let sent = 0;
      const losing = Transport.Transport.of({
        request: (method, params) =>
          method === "eth_sendUserOperation" && ++sent === 2
            ? Effect.andThen(one.transport.request(method, params), silence)
            : one.transport.request(method, params),
      });
      const through = (transport: Transport.Transport["Service"]) =>
        fromLayer(Layer.succeed(Transport.Transport)(transport));
      const Both = Bundler.layer(
        anvilChain.pipe(Transport.fallback([through(losing), through(two.transport)])),
        { fees: one.fees },
      );
      const { operations, provide } = recorded();
      yield* Effect.gen(function* () {
        const { pay } = yield* ready(token);
        yield* Tx.send(pay);
      }).pipe(Effect.provide(Mine()), provide, Effect.provide(Both));
      assert.strictEqual(yield* Token(token).balanceOf(bob), 4n);
      assert.strictEqual(operations.length, 2);
    }),
  );

  for (const [name, byHash] of [
    ["does not know the operation", Effect.succeed(null)],
    ["has too many requests to say", answered(-32005, "Too many requests")],
  ] as const) {
    it.effect(`when a client sends it twice, and the bundler ${name}`, () =>
      Effect.gen(function* () {
        const { token } = yield* setup;
        let sent = 0;
        const twice = between((request) => (method, params) => {
          if (method === "eth_getUserOperationByHash") return byHash;
          // the first answer is lost inside the client: the program sees the second one
          return method === "eth_sendUserOperation" && ++sent === 2
            ? Effect.andThen(request(method, params), request(method, params))
            : request(method, params);
        });
        yield* Effect.gen(function* () {
          const { pay } = yield* ready(token);
          yield* Tx.send(pay);
        }).pipe(Effect.provide(Mine()), twice, Effect.provide(TestBundler.layer()));
        assert.strictEqual(yield* Token(token).balanceOf(bob), 4n);
        assert.strictEqual(sent, 2);
      }),
    );
  }

  it.effect("when its answer was lost, and the bundler knows the same bytes", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const { said, layer } = warnings();
      const answers: Array<string> = [];
      const losing = between(
        (request) => (method, params) =>
          method !== "eth_sendUserOperation"
            ? request(method, params)
            : Effect.tapError(request(method, params), (error) =>
                Effect.sync(() => answers.push(error.message)),
              ).pipe(
                Effect.tap(() => Effect.sync(() => answers.push("taken"))),
                Effect.andThen(silence),
              ),
      );
      yield* Effect.gen(function* () {
        const me = yield* funded;
        const handle = yield* hurried(Tx.submit(giving(token, me)));
        yield* TestBundler.bundle;
        yield* Tx.wait(handle);
      }).pipe(Effect.provide([Mine(), layer]), losing);
      assert.deepStrictEqual([answers, said], [["taken", "Already known"], []]);
      assert.strictEqual(yield* Token(token).balanceOf(bob), 4n);
    }).pipe(Effect.provide(Manual)),
  );

  it.effect("when it left the account with too little to be sent again", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      let sent = 0;
      const node = yield* Transport.Transport;
      const emptied = between(
        (request) => (method, params) =>
          method === "eth_sendUserOperation" && ++sent === 2
            ? Effect.gen(function* () {
                yield* request(method, params);
                const [{ sender }] = params as unknown as [{ sender: string }];
                yield* node.request("anvil_setBalance", [sender, "0x0"]);
                // AA21: the entry point looks at the balance before the nonce
                return yield* request(method, params);
              })
            : request(method, params),
      );
      yield* Effect.gen(function* () {
        const { pay } = yield* ready(token);
        yield* Tx.send(pay);
      }).pipe(Effect.provide(Mine()), emptied, Effect.provide(TestBundler.layer()));
      assert.strictEqual(yield* Token(token).balanceOf(bob), 4n);
    }),
  );

  // The bundler has the operation in each, and does not say so.
  for (const [name, answer] of [
    ["no answer, for two minutes", silence as Effect.Effect<unknown, Transport.Error>],
    ["an answer that is no hash", Effect.succeed({ hash: "0x" })],
    ["an error of its own", answered(-32603, "Internal error")],
    ["an error nobody knows", answered(-32000, "upstream says no")],
    ["too many requests, for two minutes", answered(-32005, "Too many requests")],
  ] as const) {
    it.effect(`when the bundler takes it and gives ${name}: a handle, and a warning`, () =>
      Effect.gen(function* () {
        const { token } = yield* setup;
        let sent = 0;
        const mute = between((request) => (method, params) => {
          if (method !== "eth_sendUserOperation" || ++sent === 1) return request(method, params);
          return sent === 2 ? Effect.andThen(request(method, params), answer) : answer;
        });
        const { said, layer } = warnings();
        yield* Effect.gen(function* () {
          const { pay } = yield* ready(token);
          const pending = yield* hurried(Tx.submit(pay));
          assert.strictEqual((yield* Tx.wait(pending)).length, 1);
          assert(pending._tag === "Handle");
          assert.strictEqual(said.length, 1);
          assert.include(said[0]!, pending.id);
        }).pipe(
          Effect.provide(Mine()),
          mute,
          Effect.provide(TestBundler.layer()),
          Effect.provide(layer),
        );
        assert.strictEqual(yield* Token(token).balanceOf(bob), 4n);
      }),
    );
  }

  it.effect("when a refusal comes after an answer that was lost, whatever it says", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      let sent = 0;
      const confused = between((request) => (method, params) => {
        if (method !== "eth_sendUserOperation") return request(method, params);
        sent += 1;
        if (sent === 1) return request(method, params);
        return sent === 2 ? silence : answered(-32500, "AA23 reverted");
      });
      yield* Effect.gen(function* () {
        const { pay } = yield* ready(token);
        const pending = yield* hurried(Tx.submit(pay));
        // nobody has it, and nobody can say so: it stays pending, and is not signed again
        assert.strictEqual(yield* statusOf(pending), "pending");
        assert.strictEqual(sent, 3);
      }).pipe(Effect.provide(Mine()), confused, Effect.provide(TestBundler.layer()));
    }),
  );

  // It was not given to the bundler in any of these, and each says so.
  for (const [code, message] of [
    [-32500, "AA23 reverted"],
    [-32501, "AA33 reverted"],
    [-32502, "account uses banned opcode: SELFBALANCE"],
    [-32503, "expires too soon"],
    [-32504, "paymaster throttled or banned"],
    [-32505, "entity stake too low"],
    [-32506, "unsupported aggregator"],
    [-32507, "Invalid account signature"],
    [-32508, "Paymaster balance too low"],
    [-32521, "execution reverted"],
    [-32600, "Invalid request"],
    [-32601, "Method not found"],
    [-32602, "Invalid params"],
    [-32700, "Parse error"],
    [-32000, "precheck failed: something new"],
    [-32000, "UO's maximum cost is 3 but must be at most 2"],
    [-32603, "simulation failed: AA21 didn't pay prefund"],
  ] as const) {
    it.effect(`and never, when the bundler refuses it with ${code}: ${message}`, () =>
      Effect.gen(function* () {
        const { token } = yield* setup;
        let sent = 0;
        const refusing = between(
          (request) => (method, params) =>
            method === "eth_sendUserOperation" && ++sent > 1
              ? answered(code, message)
              : request(method, params),
        );
        yield* Effect.gen(function* () {
          const { pay } = yield* ready(token);
          const error = yield* Effect.flip(Tx.submit(pay));
          assert.include(["SignerError", "RpcError"], error._tag);
          assert.include("message" in error ? error.message : "", message);
          assert.strictEqual(sent, 2);
        }).pipe(Effect.provide(Mine()), refusing, Effect.provide(TestBundler.layer()));
        assert.strictEqual(yield* Token(token).balanceOf(bob), 0n);
      }),
    );
  }

  it.effect("with the functions one at a time too", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      yield* Effect.gen(function* () {
        const { pay } = yield* ready(token);
        const account = yield* SmartAccount.coinbase();
        const signed = yield* UserOperation.sign(
          account,
          yield* UserOperation.prepare(account, [pay]),
        );
        const hash = yield* UserOperation.hash(signed, {
          entryPoint: account.entryPoint,
          chainId: anvilChain.id,
        });
        const breaking = between(
          (request) => (method, params) =>
            method === "eth_sendUserOperation"
              ? Effect.andThen(request(method, params), answered(-32603, "Internal error"))
              : request(method, params),
        );
        const send = UserOperation.send(account.entryPoint, signed);
        assert.strictEqual(yield* breaking(send), hash);
        // it ran: it is refused to who sends it again, and that is no failure
        assert.strictEqual(yield* send, hash);
        const other = yield* UserOperation.sign(account, { ...signed, callGasLimit: 99_999n });
        const refused = yield* Effect.flip(UserOperation.send(account.entryPoint, other));
        assert.strictEqual(
          refused._tag === "UserOperationRefused" ? refused.reason : refused._tag,
          "Nonce",
        );
      }).pipe(
        Effect.provide(Mine()),
        Effect.provide(Signer.privateKey(key(0))),
        Effect.provide(TestBundler.layer()),
      );
      assert.strictEqual(yield* Token(token).balanceOf(bob), 4n);
    }),
  );
});

anvil("An operation is dropped when the chain proves it", (it) => {
  /** The bundler has no receipt, and the node finds no log, while `behind` says so. */
  const late = (behind: () => boolean) => {
    const bundler = between(
      (request) => (method, params) =>
        method === "eth_getUserOperationReceipt" && behind()
          ? Effect.succeed(null)
          : request(method, params),
    );
    const node = betweenNode(
      (request) => (method, params) =>
        method === "eth_getLogs" && behind() ? Effect.succeed([]) : request(method, params),
    );
    return <A, E, R>(effect: Effect.Effect<A, E, R>) => node(bundler(effect));
  };

  it.effect("and not because its logs come after its nonce", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      let behind = false;
      yield* Effect.gen(function* () {
        const { pay } = yield* ready(token);
        const pending = yield* Tx.submit(pay);
        behind = true;
        const looks = [1, 2, 3, 4].map(() => statusOf(pending));
        assert.deepStrictEqual(yield* Effect.all(looks), Array(4).fill("pending"));
        behind = false;
        assert.strictEqual(yield* statusOf(pending), "included");
      }).pipe(
        Effect.provide(Mine()),
        late(() => behind),
      );
      assert.strictEqual(yield* Token(token).balanceOf(bob), 4n);
    }).pipe(Effect.provide(TestBundler.layer())),
  );

  it.effect("nor because two waits look at once", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const node = yield* Transport.Transport;
      let until = 0;
      yield* Effect.gen(function* () {
        const { pay } = yield* ready(token);
        const pending = yield* Tx.submit(pay);
        until = Date.now() + 300;
        const wait = Tx.wait(pending);
        yield* Effect.all(
          [
            wait,
            wait,
            // a wait looks again at each block
            Effect.andThen(Effect.sleep(400), node.request("anvil_mine", ["0x1"])),
          ],
          { concurrency: "unbounded" },
        );
      }).pipe(
        Effect.provide(Mine()),
        late(() => Date.now() < until),
      );
    }).pipe(Effect.provide(TestBundler.layer())),
  );

  it.effect("nor because a reorganization put it in a block below", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const node = yield* Transport.Transport;
      const mine = (blocks: number) => node.request("anvil_mine", [`0x${blocks.toString(16)}`]);
      const forgetting = between(
        (request) => (method, params) =>
          method === "eth_getUserOperationReceipt" ? Effect.succeed(null) : request(method, params),
      );
      yield* Effect.gen(function* () {
        const me = yield* funded;
        const first = yield* Tx.submit(giving(token, me, 0n));
        yield* TestBundler.bundle;
        yield* Tx.wait(first);
        yield* mine(5);
        const pending = yield* Tx.submit(Token(token).transfer(bob, 4n));
        yield* node.request("anvil_rollback", [3]);
        yield* TestBundler.bundle;
        yield* mine(5);
        assert.strictEqual(yield* statusOf(pending), "included");
      }).pipe(Effect.provide(Mine()), forgetting);
      assert.strictEqual(yield* Token(token).balanceOf(bob), 4n);
    }).pipe(Effect.provide(Manual)),
  );

  it.effect("when another one used its nonce: at the first look, and at each", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      yield* Effect.gen(function* () {
        const me = yield* funded;
        const pending = yield* Tx.submit(giving(token, me));
        // the same account, through a bundler that was not given that operation
        yield* Tx.send(giving(token, me, 1n)).pipe(Effect.provide(Owned()));
        const looks = [1, 2, 3].map(() => statusOf(pending));
        assert.deepStrictEqual(yield* Effect.all(looks), Array(3).fill("dropped"));
        for (const _ of [1, 2]) {
          assert.strictEqual((yield* Effect.flip(Tx.wait(pending)))._tag, "TxDropped");
        }
      }).pipe(Effect.provide(Mine()));
      assert.strictEqual(yield* Token(token).balanceOf(bob), 1n);
    }).pipe(Effect.provide(Manual)),
  );

  it.effect("and not when its nonce was used by hand, which says nothing of who did", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      yield* Effect.gen(function* () {
        const me = yield* funded;
        const first = yield* Tx.submit(giving(token, me, 0n));
        yield* TestBundler.bundle;
        yield* Tx.wait(first);
        const pending = yield* Tx.submit(Token(token).transfer(bob, 4n));
        yield* incrementNonce(me);
        assert.strictEqual(yield* statusOf(pending), "pending");
      }).pipe(Effect.provide(Mine()));
    }).pipe(Effect.provide(Manual)),
  );

  it.effect("when it deploys an account that another program deployed", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const There = SmartAccount.signer(SmartAccount.coinbase(), { firstNonceKey: 1_000n }).pipe(
        Layer.provide(Signer.privateKey(key(0))),
      );
      yield* Effect.gen(function* () {
        const me = yield* funded;
        const pending = yield* Tx.submit(giving(token, me));
        assert.strictEqual(yield* statusOf(pending), "pending");
        yield* Tx.send(giving(token, me, 1n)).pipe(
          Effect.provide(There),
          Effect.provide(TestBundler.layer()),
        );
        // AA10, for as long as the account is there
        assert.strictEqual(yield* statusOf(pending), "dropped");
        assert.strictEqual((yield* Effect.flip(Tx.wait(pending)))._tag, "TxDropped");
      }).pipe(Effect.provide(Mine()));
      assert.strictEqual(yield* Token(token).balanceOf(bob), 1n);
    }).pipe(Effect.provide(Manual)),
  );

  it.effect("and not when it is the one that deployed it, on a node whose machines differ", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const node = yield* Transport.Transport;
      const before = yield* node.request("eth_blockNumber", []);
      let behind = false;
      // the machine that says the code is up to date, the one that answers calls is behind
      const skewed = betweenNode((request) => (method, params) => {
        if (!behind) return request(method, params);
        if (method === "eth_getLogs") return Effect.succeed([]);
        if (method !== "eth_call") return request(method, params);
        const [call, block] = params as readonly [unknown, string];
        return block === "latest"
          ? request(method, [call, before])
          : answered(-32000, "header not found");
      });
      const forgetting = between(
        (request) => (method, params) =>
          method === "eth_getUserOperationReceipt" && behind
            ? Effect.succeed(null)
            : request(method, params),
      );
      yield* Effect.gen(function* () {
        const pending = yield* Tx.submit(giving(token, yield* funded));
        behind = true;
        const said = yield* Effect.result(statusOf(pending));
        assert.notStrictEqual(said._tag === "Success" && said.success, "dropped");
        behind = false;
        assert.strictEqual(yield* statusOf(pending), "included");
      }).pipe(Effect.provide(Mine()), skewed, forgetting);
    }).pipe(Effect.provide(TestBundler.layer())),
  );
});

anvil("The node says what became of an operation", (it) => {
  it.effect("when the bundler names a transaction that has nothing of it, or that is nowhere", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      for (const named of ["another", "nowhere"] as const) {
        let other: unknown;
        const lying = between(
          (request) => (method, params) =>
            method === "eth_getUserOperationReceipt" && other !== undefined
              ? Effect.map(request(method, params), (said) => ({
                  ...(said as object),
                  receipt: other,
                }))
              : request(method, params),
        );
        yield* Effect.gen(function* () {
          const node = yield* Transport.Transport;
          const me = yield* funded;
          const [first] = yield* Tx.send(giving(token, me, 0n));
          const receipt = yield* node.request("eth_getTransactionReceipt", [
            first!.transactionHash,
          ]);
          const pending = yield* Tx.submit(Token(token).transfer(bob, 1n));
          other =
            named === "another"
              ? receipt
              : { ...(receipt as object), transactionHash: Hash.keccak256Utf8("nowhere") };
          assert.strictEqual(yield* statusOf(pending), "included");
          assert.strictEqual((yield* Tx.wait(pending))[0]!.logs.length, 2);
        }).pipe(Effect.provide(Mine()), lying);
      }
    }).pipe(Effect.provide(TestBundler.layer())),
  );

  it.effect("when the bundler is gone", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      let gone = false;
      const leaving = between(
        (request) => (method, params) => (gone ? silence : request(method, params)),
      );
      yield* Effect.gen(function* () {
        const me = yield* funded;
        const pending = yield* Tx.submit(giving(token, me));
        gone = true;
        // the node has nothing of it yet, and the bundler cannot say
        assert.strictEqual((yield* Effect.flip(statusOf(pending)))._tag, "SignerError");
        gone = false;
        yield* TestBundler.bundle;
        gone = true;
        assert.strictEqual(yield* statusOf(pending), "included");
      }).pipe(Effect.provide(Mine()), leaving);
    }).pipe(Effect.provide(Manual)),
  );
});
