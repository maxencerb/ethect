/**
 * A sign-in of an account that is a contract: one that is deployed (ERC-1271), and one that is
 * not yet (ERC-6492), on the chain the message names and on another.
 */
import { assert } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { encodeFunctionData, serializeErc6492Signature } from "viem";
import { anvil as local, mainnet } from "../../src/chains.ts";
import { type Address, Signer, SignOnly, Transport } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { Siwe } from "../../src/siwe.ts";
import { AnvilNode } from "../../src/testing.ts";
import * as Account from "../fixtures/contracts/SmartAccount.ts";
import * as Factory from "../fixtures/contracts/SmartAccountFactory.ts";
import { anvil } from "../harness/anvil.ts";
import { deploy } from "../harness/deploy.ts";
import { alice, bob, keyOf } from "../signer/local/kit.ts";

const ANVIL = 31337;
const salt = `0x${"00".repeat(31)}01` as const;
const expected: Siwe.Expected = { domain: "app.example.com", chainId: ANVIL };

/** A sign-in of a contract account, by a key that owns it or not. */
const signedBy = (owner: typeof alice, address: Address.Address, chainId = ANVIL) =>
  Effect.gen(function* () {
    const message = yield* Siwe.make({
      domain: "app.example.com",
      address,
      uri: "https://app.example.com",
      chainId,
      nonce: yield* Siwe.nonce,
    });
    const signature = yield* Signer.signMessage(message.text).pipe(
      Effect.provide(SignOnly.privateKey(keyOf(owner))),
    );
    return { message: message.text, signature };
  });

const reasonOf = <
  A,
  E extends { readonly _tag: string; readonly reason?: { readonly _tag: string } },
  R,
>(
  effect: Effect.Effect<A, E, R>,
) => Effect.map(Effect.flip(effect), (error) => error.reason?._tag ?? error._tag);

anvil("Siwe.verify on a node", (it) => {
  it.effect("asks a contract account, on the chain the message names", () =>
    Effect.gen(function* () {
      const account = yield* deploy(Account, alice.address);
      const signed = yield* signedBy(alice, account);
      assert.strictEqual((yield* Siwe.verify(signed, expected)).address, account);
      assert.strictEqual(yield* reasonOf(Siwe.verify(signed, expected)), "Nonce");
      const another = yield* signedBy(bob, account);
      assert.strictEqual(yield* reasonOf(Siwe.verify(another, expected)), "Signature");
      const elsewhere = yield* signedBy(alice, account, 1);
      assert.strictEqual(
        yield* reasonOf(Siwe.verify(elsewhere, { domain: "app.example.com" })),
        "Chain",
      );
    }).pipe(Effect.provide(Siwe.noncesInMemory())),
  );

  it.effect("asks an account that is not deployed yet", () =>
    Effect.gen(function* () {
      const factory = yield* deploy(Factory);
      const args = [alice.address, salt] as const;
      const addressOf = { abi: Factory.abi, functionName: "addressOf", args } as const;
      const word = yield* Eth.call({ to: factory, data: encodeFunctionData(addressOf) }, "latest");
      const account = `0x${word.slice(-40)}` as Address.Address;
      const data = encodeFunctionData({ abi: Factory.abi, functionName: "deploy", args });
      const { message, signature } = yield* signedBy(alice, account);
      const wrapped = serializeErc6492Signature({ address: factory, data, signature });
      assert.strictEqual(
        yield* reasonOf(Siwe.verify({ message, signature }, expected)),
        "Signature",
      );
      const verified = yield* Siwe.verify({ message, signature: wrapped }, expected);
      assert.strictEqual(verified.address, account);
      assert.strictEqual(yield* Eth.getCode(account, "latest"), "0x");
    }).pipe(Effect.provide(Siwe.noncesInMemory())),
  );

  it.effect(
    "takes an empty signature from an account whose code says yes to it, and no other",
    () =>
      Effect.gen(function* () {
        const account = yield* deploy(Account, alice.address);
        const { message } = yield* signedBy(alice, account);
        const empty = { message, signature: "0x" } as const;
        const refused = {
          "a contract that wants the signature of its owner": yield* Eth.getCode(account, "latest"),
          "no code": "0x",
          "code that answers nothing": "0x00",
          "code that reverts": "0x60006000fd",
          // `true`, which is not the answer of ERC-1271
          "code that answers another word": "0x600160005260206000f3",
          // its answer starts with the four bytes of a yes: they are those of the question
          "code that answers what it is asked": "0x365f5f37365ff3",
        } as const;
        for (const [who, code] of Object.entries(refused)) {
          yield* Anvil.setCode(account, code);
          assert.strictEqual(yield* reasonOf(Siwe.verify(empty, expected)), "Signature", who);
        }
        // as an account does whose owners approved the message beforehand: it answers 0x1626ba7e
        yield* Anvil.setCode(account, "0x631626ba7e60e01b60005260206000f3");
        assert.strictEqual((yield* Siwe.verify(empty, expected)).address, account);
      }).pipe(Effect.provide(Siwe.noncesInMemory())),
  );

  it.effect("goes to the node of the message's chain, on a server that has several", () =>
    Effect.gen(function* () {
      const account = yield* deploy(Account, alice.address);
      const node = yield* AnvilNode.AnvilNode;
      const Nodes = Transport.chains([
        mainnet.pipe(Transport.http("http://127.0.0.1:1")),
        local.pipe(Transport.http(node.httpUrl)),
      ]).pipe(Layer.provide(FetchHttpClient.layer));
      const signed = yield* signedBy(alice, account);
      const message = yield* Siwe.parse(signed.message);
      const verified = yield* Siwe.verify(signed, { domain: "app.example.com" }).pipe(
        Transport.on(message.chainId),
        Effect.provide(Nodes),
      );
      assert.strictEqual(verified.address, account);
    }).pipe(Effect.provide(Siwe.noncesInMemory())),
  );
});
