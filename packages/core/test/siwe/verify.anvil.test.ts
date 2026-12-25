/**
 * A sign-in of an account that is a contract: one that is deployed (ERC-1271), and one that is
 * not yet (ERC-6492), on the chain the message names and on another.
 */
import { assert } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { encodeFunctionData, serializeErc6492Signature } from "viem";
import { anvil as local, mainnet } from "../../src/chains.ts";
import { type Address, Call, type Hex, Signer, SignOnly, Transport } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { Siwe } from "../../src/siwe.ts";
import { AnvilNode } from "../../src/testing.ts";
import * as Account from "../fixtures/contracts/SmartAccount.ts";
import * as Factory from "../fixtures/contracts/SmartAccountFactory.ts";
import { anvil } from "../harness/anvil.ts";
import * as Counting from "../harness/counting.ts";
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
      const refused = yield* Effect.flip(Siwe.verify(another, expected));
      assert.strictEqual(refused._tag === "SiweRefused" && refused.reason._tag, "Signature");
      assert.strictEqual(
        refused.message,
        `The signature of this message is not of the key of ${account}, and no contract there, on chain ${ANVIL}, says it is its own`,
      );
      const elsewhere = yield* signedBy(alice, account, 1);
      assert.strictEqual(
        yield* reasonOf(Siwe.verify(elsewhere, { domain: "app.example.com" })),
        "Chain",
      );
    }).pipe(Effect.provide(Siwe.Nonces.memory())),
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
    }).pipe(Effect.provide(Siwe.Nonces.memory())),
  );

  it.effect("asks a deployed account as it is, whatever call comes with the signature", () =>
    Effect.gen(function* () {
      const account = yield* deploy(Account, alice.address);
      const to = (owner: typeof alice) =>
        encodeFunctionData({ abi: Account.abi, functionName: "setOwner", args: [owner.address] });
      const calling = (address: Address.Address, data: Hex.Hex, signature: Hex.Hex) =>
        serializeErc6492Signature({ address, data, signature });

      // Bob signs for an account he does not own, with a call that would give it to him first.
      const theirs = yield* signedBy(bob, account);
      const once = calling(account, to(bob), theirs.signature);
      for (const signature of [
        once,
        calling(account, to(bob), once),
        calling(account, "0x", once),
      ]) {
        const verified = Siwe.verify({ message: theirs.message, signature }, expected);
        assert.strictEqual(yield* reasonOf(verified), "Signature");
      }

      // A wallet can go on saying how to deploy an account that is there.
      const { message, signature } = yield* signedBy(alice, account);
      const counting = Counting.make();
      const wrapped = calling(account, "0xdeadbeef", signature);
      const verified = yield* Siwe.verify({ message, signature: wrapped }, expected).pipe(
        counting.provide,
      );
      assert.strictEqual(verified.address, account);
      const asked = counting.requests.map(({ method }) => method);
      assert.deepStrictEqual(asked, ["eth_chainId", "eth_getCode", "eth_call"]);
    }).pipe(Effect.provide(Siwe.Nonces.memory())),
  );

  it.effect("looks for the account at the block piped with Call.block, where it asks it", () =>
    Effect.gen(function* () {
      const toBob = encodeFunctionData({
        abi: Account.abi,
        functionName: "setOwner",
        args: [bob.address],
      });
      // Alice's key ran the code of an account that anyone can take (EIP-7702), and does no more.
      const code = yield* deploy(Account, bob.address);
      yield* Anvil.setCode(alice.address, `0xef0100${code.slice(2)}`);
      yield* Anvil.mine();
      const delegated = yield* Eth.blockNumber();
      yield* Anvil.setCode(alice.address, "0x");
      yield* Anvil.mine();
      const theirs = yield* signedBy(bob, alice.address);
      const signature = serializeErc6492Signature({
        address: alice.address,
        data: toBob,
        signature: theirs.signature,
      });
      const stranger = Siwe.verify({ message: theirs.message, signature }, expected);
      assert.strictEqual(yield* reasonOf(stranger.pipe(Call.block(delegated))), "Signature");

      // Alice's account is younger than the block: she signs in with how to deploy it.
      const factory = yield* deploy(Factory);
      const args = [alice.address, salt] as const;
      const call = (functionName: "addressOf" | "deploy") => ({
        to: factory,
        data: encodeFunctionData({ abi: Factory.abi, functionName, args }),
      });
      const word = yield* Eth.call(call("addressOf"), "latest");
      const account = `0x${word.slice(-40)}` as Address.Address;
      const before = yield* Eth.blockNumber();
      const [from] = yield* Eth.accounts();
      yield* Eth.sendTransactionSync({ from: from!, ...call("deploy") });
      const hers = yield* signedBy(alice, account);
      const wrapped = serializeErc6492Signature({
        address: factory,
        data: call("deploy").data,
        signature: hers.signature,
      });
      const owner = Siwe.verify({ message: hers.message, signature: wrapped }, expected);
      assert.strictEqual((yield* owner.pipe(Call.block(before))).address, account);
    }).pipe(Effect.provide(Siwe.Nonces.memory())),
  );

  it.effect("refuses bytes that end as a signature with a call and hold none", () =>
    Effect.gen(function* () {
      const account = yield* deploy(Account, alice.address);
      const { message } = yield* signedBy(alice, account);
      const end = "6492".repeat(16);
      const word = (digits: string) => digits.padStart(64, "0");
      const bodies = [
        "",
        "ab",
        word("40"),
        word("1") + word("f".repeat(64)) + word("f".repeat(64)),
      ];
      for (const body of bodies) {
        const verified = Siwe.verify({ message, signature: `0x${body}${end}` }, expected);
        assert.strictEqual(yield* reasonOf(verified), "Signature", body);
      }
    }).pipe(Effect.provide(Siwe.Nonces.memory())),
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
          "code that crashes": "0xfe",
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
      }).pipe(Effect.provide(Siwe.Nonces.memory())),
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
    }).pipe(Effect.provide(Siwe.Nonces.memory())),
  );
});
