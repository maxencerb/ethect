/**
 * `Transport.bare`: the transport of one chain and no reader. What does not read a contract
 * runs on it, a write and a signature checked by the node; a read is given a reader of its
 * own, and without one it does not compile.
 */
import { assert, expectTypeOf } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { anvil as local } from "../../src/chains.ts";
import * as Message from "../../src/crypto/Message.ts";
import { type Address, Call, Signature, Signer, Transport, Tx } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { AnvilNode } from "../../src/testing.ts";
import { Token } from "../contract/definitions.ts";
import * as Account from "../fixtures/contracts/SmartAccount.ts";
import * as TokenCode from "../fixtures/contracts/Token.ts";
import { anvil } from "../harness/anvil.ts";
import { deploy } from "../harness/deploy.ts";
import { ok } from "../crypto/keys.ts";
import { Alice, alice, bob, keyOf } from "../signer/local/kit.ts";

/** The node of the test, as a program on it alone sees it: its transport and no reader. */
const Bare = Layer.unwrap(
  Effect.map(AnvilNode.AnvilNode, (node) =>
    Transport.bare(local.pipe(Transport.http(node.httpUrl))),
  ),
).pipe(Layer.provide(FetchHttpClient.layer));

/** Runs a program that needs the transport and nothing else, on the node of the test. */
const onBare = <A, E>(program: Effect.Effect<A, E, Transport.Transport>) =>
  Effect.provide(program, Bare);

const message = "Sign in to Example";

anvil("Transport.bare", (it) => {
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
      const theirs = yield* Signer.signMessage(message).pipe(
        Effect.provide(Signer.privateKey(keyOf(bob))),
      );
      assert.isFalse(
        yield* onBare(Signature.verifyMessage({ address: deployed, message, signature: theirs })),
      );
    }),
  );

  it.effect("refuses a read that is given no reader, in the types", () =>
    Effect.gen(function* () {
      const token = yield* Eth.accounts().pipe(Effect.map(([first]) => first as Address.Address));
      const read = Token(token).balanceOf(bob.address);
      expectTypeOf<Effect.Services<typeof read>>().toEqualTypeOf<
        Call.Reader | Transport.Transport
      >();
      // @ts-expect-error: a read needs Call.Reader, which Transport.bare does not give
      const refused = onBare(read);
      assert.isDefined(refused);
    }),
  );
});
