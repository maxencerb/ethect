/**
 * A signature that carries the delegation of its account (ERC-8010): `Signature.verify` on a
 * node, with signatures viem wrote, and beside viem's own answer.
 */
import { assert } from "@effect/vitest";
import { Effect } from "effect";
import {
  createPublicClient,
  encodeFunctionData,
  http,
  serializeErc8010Signature,
  type SignedAuthorization,
} from "viem";
import { verifyHash } from "viem/actions";
import { foundry, mainnet } from "viem/chains";
import * as Message from "../../src/crypto/Message.ts";
import * as Account1271 from "../../src/crypto/signature/account.ts";
import { Address, Call, type Hash, type Hex, Signature, Signer, Tx } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { AnvilNode } from "../../src/testing.ts";
import { placeMulticall3 } from "../../src/testing/multicall3.ts";
import * as Delegate from "../fixtures/contracts/Delegate.ts";
import { anvil } from "../harness/anvil.ts";
import * as Counting from "../harness/counting.ts";
import { deploy } from "../harness/deploy.ts";
import { alice, bob, carol, keyOf } from "../signer/local/kit.ts";
import { quickly } from "../tx/kit.ts";
import { ok } from "./keys.ts";

const message = "Sign in to Example";
const digest = ok(Message.digest(message));

const as = (account: typeof alice) => Effect.provide(Signer.privateKey(keyOf(account)));

/** The call that says which key signs for the account. */
const ready = (signer: Address.Address) =>
  encodeFunctionData({ abi: Delegate.abi, functionName: "initialize", args: [signer] });

/** The bytes a wallet gives: viem writes them. */
const carrying = (
  authorization: SignedAuthorization,
  signature: Hex.Hex,
  data?: Hex.Hex,
  to?: Address.Address,
): Hex.Hex => serializeErc8010Signature({ authorization, signature, data, address: to, to: "hex" });

/** alice is a key with no code. bob's key signs for her once she delegates, and says so. */
const world = Effect.gen(function* () {
  yield* placeMulticall3();
  const delegate = yield* deploy(Delegate);
  const nonce = yield* Eth.getTransactionCount(alice.address, "latest");
  const chainId = yield* Eth.chainId();
  const signed = (
    account: typeof alice,
    fields: { chainId?: number; nonce?: number; address?: Address.Address } = {},
  ) =>
    Effect.promise(() =>
      account.viem.signAuthorization!({
        chainId: Number(chainId),
        nonce: Number(nonce),
        address: delegate,
        ...fields,
      }),
    );
  return {
    delegate,
    signed,
    authorization: yield* signed(alice),
    ofAlice: yield* Signer.signMessage(message).pipe(as(alice)),
    ofBob: yield* Signer.signMessage(message).pipe(as(bob)),
    ofCarol: yield* Signer.signMessage(message).pipe(as(carol)),
  };
});

const claim = { address: alice.address, message };

/** anvil, with Multicall3 where it is on every chain: viem asks through it. */
const chain = { ...foundry, contracts: { multicall3: mainnet.contracts.multicall3 } };

/** What viem says of the same bytes, on the same node. */
const viemSays = (signature: Hex.Hex, hash: Hash.Hash = digest) =>
  Effect.flatMap(AnvilNode.AnvilNode, (node) =>
    Effect.promise(() =>
      verifyHash(createPublicClient({ chain, transport: http(node.httpUrl) }), {
        address: alice.address,
        hash,
        signature,
      }),
    ),
  );

const asked = (counting: ReturnType<typeof Counting.make>) =>
  counting.requests.map(({ method }) => method);

anvil("Signature.verify of a signature that carries a delegation", (it) => {
  it.effect("asks the account with the code it signed for, and delegates nothing", () =>
    Effect.gen(function* () {
      const { authorization, ofBob, ofCarol, signed } = yield* world;
      const signature = carrying(authorization, ofBob, ready(bob.address));
      const counting = Counting.make();
      assert.isTrue(yield* Signature.verifyMessage({ ...claim, signature }).pipe(counting.provide));
      assert.deepStrictEqual(asked(counting), ["eth_getCode", "eth_call"]);
      assert.strictEqual(yield* Eth.getCode(alice.address, "latest"), "0x");
      assert.isTrue(yield* viemSays(signature));

      // an authorization for every chain
      const everywhere = yield* signed(alice, { chainId: 0 });
      const other = carrying(everywhere, ofBob, ready(bob.address));
      assert.isTrue(yield* Signature.verify({ address: alice.address, digest, signature: other }));

      // another key, another message, and nobody made ready
      const theirs = carrying(authorization, ofCarol, ready(bob.address));
      assert.isFalse(yield* Signature.verifyMessage({ ...claim, signature: theirs }));
      assert.isFalse(yield* viemSays(theirs));
      assert.isFalse(yield* Signature.verifyMessage({ ...claim, message: "Other", signature }));
      const unready = carrying(authorization, ofBob);
      assert.isFalse(yield* Signature.verifyMessage({ ...claim, signature: unready }));
      const reverting = carrying(authorization, ofBob, "0xdeadbeef");
      assert.isFalse(yield* Signature.verifyMessage({ ...claim, signature: reverting }));
    }),
  );

  it.effect(
    "is taken apart, sent by anybody, and its signature is then one that a contract takes",
    () =>
      Effect.gen(function* () {
        const { authorization: delegation, delegate, ofBob } = yield* world;
        const signed = carrying(delegation, ofBob, ready(bob.address), alice.address);
        const { authorization, to, data, signature } = Signature.unwrap(signed);
        if (authorization === undefined) return assert.fail("no delegation was read");
        assert.isFalse(yield* Account1271.ask(alice.address, digest, signature));
        yield* Tx.send({ to, data }, { fields: { authorizationList: [authorization] } }).pipe(
          as(carol),
          quickly,
        );
        assert.strictEqual(
          yield* Eth.getCode(alice.address, "latest"),
          `0xef0100${delegate.slice(2)}`,
        );
        assert.isTrue(yield* Account1271.ask(alice.address, digest, signature));
        // the whole is refused by the account, as by any contract that asks it
        assert.isFalse(yield* Account1271.ask(alice.address, digest, signed));
      }),
  );

  it.effect("needs no call when the account is ready once it has the code", () =>
    Effect.gen(function* () {
      const { authorization, ofBob } = yield* world;
      yield* Anvil.setStorageAt(
        alice.address,
        `0x${"0".repeat(64)}`,
        `0x${bob.address.slice(2).padStart(64, "0")}` as Hex.Hex,
      );
      const signature = carrying(authorization, ofBob);
      assert.isTrue(yield* Signature.verifyMessage({ ...claim, signature }));
      assert.isTrue(yield* viemSays(signature));
    }),
  );

  it.effect("makes the call on the account itself when nobody else is named", () =>
    Effect.gen(function* () {
      const { authorization, ofBob, ofCarol } = yield* world;
      const signature = carrying(authorization, ofBob, ready(bob.address), Address.zero);
      assert.isTrue(yield* Signature.verifyMessage({ ...claim, signature }));
      const theirs = carrying(authorization, ofCarol, ready(bob.address), Address.zero);
      assert.isFalse(yield* Signature.verifyMessage({ ...claim, signature: theirs }));
    }),
  );

  it.effect("takes the key's own signature with no request", () =>
    Effect.gen(function* () {
      const { authorization, ofAlice } = yield* world;
      const counting = Counting.make();
      const signature = carrying(authorization, ofAlice, ready(bob.address));
      assert.isTrue(yield* Signature.verifyMessage({ ...claim, signature }).pipe(counting.provide));
      assert.deepStrictEqual(asked(counting), []);
    }),
  );

  it.effect("says no when the account did not sign for that code here", () =>
    Effect.gen(function* () {
      const { signed, ofBob } = yield* world;
      const theirs = yield* signed(carol);
      const signature = carrying(theirs, ofBob, ready(bob.address), alice.address);
      assert.isFalse(yield* Signature.verifyMessage({ ...claim, signature }));
      for (const fields of [{ chainId: 1 }, { nonce: 999 }, { address: Address.zero }]) {
        const signature = carrying(yield* signed(alice, fields), ofBob, ready(bob.address));
        assert.isFalse(yield* Signature.verifyMessage({ ...claim, signature }));
      }
    }),
  );

  it.effect("asks an account that has code as it is, whatever comes with the signature", () =>
    Effect.gen(function* () {
      const { delegate, signed, authorization, ofBob, ofCarol } = yield* world;
      const before = yield* Eth.blockNumber();
      yield* Anvil.mine(1);
      const early = carrying(authorization, ofBob, ready(bob.address));
      yield* Anvil.setCode(alice.address, `0xef0100${delegate.slice(2)}` as Hex.Hex);

      // nobody is its signer yet: the call of the sender would make it bob's
      assert.isFalse(yield* Signature.verifyMessage({ ...claim, signature: early }));
      yield* Eth.sendTransactionSync({
        from: carol.address,
        to: alice.address,
        data: ready(carol.address),
      });
      const counting = Counting.make();
      const signature = carrying(yield* signed(alice), ofCarol, ready(bob.address));
      assert.isTrue(yield* Signature.verifyMessage({ ...claim, signature }).pipe(counting.provide));
      assert.deepStrictEqual(asked(counting), ["eth_getCode", "eth_call"]);
      assert.isTrue(yield* Account1271.ask(alice.address, digest, ofCarol));
      assert.isFalse(yield* Signature.verifyMessage({ ...claim, signature: early }));

      // there was no code then
      assert.isTrue(
        yield* Signature.verifyMessage({ ...claim, signature: early }).pipe(Call.block(before)),
      );
    }),
  );

  it.effect(
    "says no to an authorization no chain reads, which a node refuses to be asked with",
    () =>
      Effect.gen(function* () {
        const { authorization, ofBob } = yield* world;
        const good = carrying(authorization, ofBob, ready(bob.address));
        // the signature, then a word each: chain, delegate, nonce, parity, r, s
        const from = ofBob.length;
        const withWord = (index: number, word: string) =>
          `${good.slice(0, from + index * 64)}${word}${good.slice(from + index * 64 + 64)}` as Hex.Hex;
        const word = (digits: string) => digits.padStart(64, "0");
        assert.strictEqual(withWord(2, word(authorization.nonce.toString(16))), good);
        const hostile = [
          [0, "f".repeat(64)],
          [2, word(`1${"0".repeat(16)}`)],
          [2, word("f".repeat(16))],
          [3, word("2")],
          [3, word("ff")],
          [4, word("0")],
          [5, word("0")],
          [5, "f".repeat(64)],
        ] as const;
        for (const [index, word] of hostile) {
          const signature = withWord(index, word);
          const said = yield* Signature.verifyMessage({ ...claim, signature });
          assert.isFalse(said, `${index}: ${word}`);
        }
      }),
  );

  it.effect("says no to bytes that end the same way and hold no delegation", () =>
    Effect.gen(function* () {
      const { authorization, delegate, ofBob } = yield* world;
      const end = "8010".repeat(16);
      const good = carrying(authorization, ofBob, ready(bob.address));
      const word = (digits: string) => digits.padStart(64, "0");
      const body = good.slice(2, -128);
      const bodies = [
        "",
        "ab",
        word("0"),
        word("1"),
        word("f".repeat(64)),
        body,
        body + word("0"),
        body + word("20"),
        body + word("ffff"),
        body + word((body.length / 2 + 1).toString(16)),
        body + word((body.length / 2).toString(16)),
        body + word("f".repeat(64)),
        // more than there is, by what makes a count from the end find the same parts
        body + word(((good.length + body.length + 2 - ofBob.length) / 2).toString(16)),
        body.slice(64) + good.slice(-128, -64),
        body.slice(0, -64) + good.slice(-128, -64),
        body.slice(0, -64) + word("f".repeat(64)) + good.slice(-128, -64),
      ];
      for (const address of [alice.address, delegate]) {
        for (const [index, body] of bodies.entries()) {
          const signature: Hex.Hex = `0x${body}${end}`;
          const said = yield* Signature.verify({ address, digest, signature });
          assert.isFalse(said, `${address} ${index}`);
        }
      }
    }),
  );
});
