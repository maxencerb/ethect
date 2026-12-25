/**
 * `Transport.bare` and `Eip1193.bare`: the transport and no reader. What does not read a
 * contract runs on it, a write and a signature checked by the node; a read is given a reader
 * of its own, and without one it does not compile. Each case runs inside a reader that dies
 * when asked, so that the batching reader of the suite cannot make it pass.
 */
import { assert, describe, expectTypeOf, it } from "@effect/vitest";
import { Cause, Effect, Exit, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { anvil as local } from "../../src/chains.ts";
import * as Message from "../../src/crypto/Message.ts";
import { type Address, Call, Eip1193, Signature, Signer, Transport, Tx } from "../../src/index.ts";
import { AnvilNode } from "../../src/testing.ts";
import { Token } from "../contract/definitions.ts";
import * as Account from "../fixtures/contracts/SmartAccount.ts";
import * as TokenCode from "../fixtures/contracts/Token.ts";
import { anvil } from "../harness/anvil.ts";
import { deploy } from "../harness/deploy.ts";
import { ok } from "../crypto/keys.ts";
import { Alice, alice, bob, keyOf } from "../signer/local/kit.ts";

/** The node of the test over HTTP, as a program on it alone sees it: its transport and no reader. */
const Bare = Layer.unwrap(
  Effect.map(AnvilNode.AnvilNode, (node) =>
    Transport.bare(local.pipe(Transport.http(node.httpUrl))),
  ),
).pipe(Layer.provide(FetchHttpClient.layer));

/** What the wallet of a test was asked, by method. */
const asked: Array<string> = [];

/**
 * The node of the test behind a wallet: an EIP-1193 provider that relays each request to the
 * node, and keeps its method.
 */
const Wallet = Layer.unwrap(
  Effect.map(Effect.service(Transport.Transport), (transport) =>
    Eip1193.bare({
      request: ({ method, params }) => {
        asked.push(method);
        return Effect.runPromise(transport.request(method, params as Transport.Params));
      },
      on: () => undefined,
      removeListener: () => undefined,
    }),
  ),
);

const message = "Sign in to Example";

/** What the reader that is put around a program on the transport alone dies with, when asked. */
const ASKED = "a reader was asked: the program was to run on the transport alone";

/**
 * A reader that dies when it is asked. The suite's layer gives a reader that batches: this one
 * is put in its place, around the bare layer, so that a read that would go through a reader
 * fails, and a test that passes did not use one.
 */
const Dying = Call.reader({ call: () => Effect.die(ASKED) });

/** The same cases, on a transport that gives no reader. */
const suite = (
  name: string,
  bare: Layer.Layer<Transport.Transport, unknown, AnvilNode.AnvilNode | Transport.Transport>,
  /** The methods the transport was asked, where it can tell: each test's are among them. */
  seen?: ReadonlyArray<string>,
) =>
  anvil(name, (it) => {
    /**
     * Runs a program that needs the transport and nothing else, on the node of the test. Around
     * it, a reader that dies when asked: the one of the suite is not reached.
     */
    const onBare = <A, E>(program: Effect.Effect<A, E, Transport.Transport>) =>
      program.pipe(Effect.provide(bare), Effect.provide(Dying));

    it.effect("a read that is given no reader of its own reaches the reader that dies", () =>
      Effect.gen(function* () {
        const token = yield* deploy(TokenCode);
        // only a program that silenced its types gets here
        const read = Token(token).balanceOf(bob.address) as Effect.Effect<
          bigint,
          unknown,
          Transport.Transport
        >;
        const exit = yield* Effect.exit(onBare(read));
        assert.isTrue(Exit.isFailure(exit) && Cause.hasDies(exit.cause));
        assert.strictEqual(Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined, ASKED);
      }),
    );

    it.effect("sends a write: Tx.send needs a signer and the transport, and no reader", () =>
      Effect.gen(function* () {
        const token = yield* deploy(TokenCode);
        const send = Token(token).mint(bob.address, 5n).pipe(Tx.send);
        // what it needs, said by its type: a reader is not among them
        expectTypeOf<Effect.Services<typeof send>>().toEqualTypeOf<
          Signer.Sender | Transport.Transport
        >();
        const receipt = yield* onBare(send.pipe(Effect.provide(Alice)));
        assert.strictEqual(receipt.status, "success");
        if (seen !== undefined) assert.include(seen, "eth_sendRawTransaction");
        // read back with a reader of its own: the one that does not batch
        const balance = yield* onBare(
          Token(token).balanceOf(bob.address).pipe(Effect.provide(Call.direct)),
        );
        assert.strictEqual(balance, 5n);
      }),
    );

    it.effect("checks a signature: Signature.verify asks the node itself, with no reader", () =>
      Effect.gen(function* () {
        const deployed = yield* deploy(Account, alice.address);
        const signature = yield* Signer.signMessage(message).pipe(
          Effect.provide(Signer.privateKey(keyOf(alice))),
        );
        const verify = Signature.verify({
          address: deployed,
          digest: ok(Message.digest(message)),
          signature,
        });
        expectTypeOf<Effect.Services<typeof verify>>().toEqualTypeOf<Transport.Transport>();
        // a contract account: the node is asked, and it says yes to its owner
        assert.isTrue(yield* onBare(verify));
        if (seen !== undefined) assert.include(seen, "eth_call");
        const theirs = yield* Signer.signMessage(message).pipe(
          Effect.provide(Signer.privateKey(keyOf(bob))),
        );
        assert.isFalse(
          yield* onBare(Signature.verifyMessage({ address: deployed, message, signature: theirs })),
        );
      }),
    );
  });

suite("Transport.bare", Bare);
suite("Eip1193.bare", Wallet, asked);

// Checked by the type checker: nothing here asks a node.
describe("a bare layer, in the types", () => {
  const token = `0x${"70".repeat(20)}` as Address.Address;
  const read = Token(token).balanceOf(bob.address);

  it("Transport.bare gives no reader: a read provided it alone still needs Call.Reader", () => {
    const layer = Transport.bare(local.pipe(Transport.http("http://127.0.0.1:8545"))).pipe(
      Layer.provide(FetchHttpClient.layer),
    );
    const provided = read.pipe(Effect.provide(layer));
    // the client is provided: what is left is the reader, and nothing else
    expectTypeOf<Effect.Services<typeof provided>>().toEqualTypeOf<Call.Reader>();
    // @ts-expect-error: a read needs Call.Reader, which Transport.bare does not give
    const refused: Effect.Effect<bigint, unknown, never> = provided;
    assert.isDefined(refused);
  });

  it("Eip1193.bare gives no reader: a read provided it alone still needs Call.Reader", () => {
    const layer = Eip1193.bare({
      request: () => Promise.reject(new Error("no wallet is asked in the types")),
      on: () => undefined,
      removeListener: () => undefined,
    });
    const provided = read.pipe(Effect.provide(layer));
    expectTypeOf<Effect.Services<typeof provided>>().toEqualTypeOf<Call.Reader>();
    // @ts-expect-error: a read needs Call.Reader, which Eip1193.bare does not give
    const refused: Effect.Effect<bigint, unknown, never> = provided;
    assert.isDefined(refused);
  });
});
