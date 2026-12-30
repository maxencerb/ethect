/** Nested signatures (ERC-7739), beside the account of Solady that checks them. */
import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { wrapTypedDataSignature } from "viem/experimental/erc7739";
import { SmartAccount } from "../../src/erc4337.ts";
import {
  type _,
  Abi,
  type Address,
  Contract,
  Fn,
  type Hash,
  Hex,
  Signature,
  Signer,
  TypedData,
} from "../../src/index.ts";
import * as Code from "../fixtures/erc4337/nested.ts";
import { anvil } from "../harness/anvil.ts";
import { deploy } from "../harness/deploy.ts";
import { Alice, alice, ANVIL, bob } from "../signer/local/kit.ts";

const Account = Contract.make({
  isValidSignature: Fn.view<[hash: _, signature: _]>()("isValidSignature", {
    inputs: [Abi.bytes32, Abi.bytes],
    outputs: Abi.bytes4,
  }),
});

const VALID = "0x1626ba7e";

/** Whether an account says that a signature is its own. */
const takes = (account: Address.Address, hash: Hash.Hash, signature: Hex.Hex) =>
  Effect.map(Account(account).isValidSignature(hash, signature), (answer) => answer === VALID);

/** Two accounts of one key, and how the first one signs. */
const setup = Effect.gen(function* () {
  const mine = yield* deploy(Code, alice.address);
  const other = yield* deploy(Code, alice.address);
  const domain = yield* TypedData.domainOf(mine);
  const signer = yield* Signer.Signer;
  return { mine, other, domain, signer, nested: SmartAccount.nested(signer, domain) };
});

const Person = TypedData.make("Person", { name: Abi.string, wallet: Abi.address });
const Mail = TypedData.make("Mail", { from: Person, to: Person, contents: Abi.string });
const Item = TypedData.make("Item", { token: Abi.address, amount: Abi.uint256 });
const Order = TypedData.make("Order", { maker: Abi.address, items: Abi.array(Item) });

const cow = { name: "Cow", wallet: alice.address };
const letter = { from: cow, to: { name: "Bob", wallet: bob.address }, contents: "Hello 🐄" };
const order = { maker: alice.address, items: [{ token: bob.address, amount: 2n ** 255n }] };
const salt = `0x${"ab".repeat(32)}` as const;

anvil("A signature for one account of a key", (it) => {
  it.effect("a message: is good for that account alone", () =>
    Effect.gen(function* () {
      const { mine, other, domain, signer, nested } = yield* setup;
      for (const text of ["Hello 🐄", "", "a".repeat(1_000)]) {
        const message = Hex.fromUtf8(text);
        const hash = yield* Signature.hashMessage(text);
        const signature = yield* nested.signMessage(message);
        assert.isTrue(yield* takes(mine, hash, signature));
        assert.isTrue(yield* Signature.verifyMessage({ address: mine, message: text, signature }));
        assert.isFalse(yield* takes(other, hash, signature));
        // what the key signs without the account is good for neither
        assert.isFalse(yield* takes(mine, hash, yield* signer.signMessage(alice.address, message)));
        assert.strictEqual(
          yield* Signature.recover(
            yield* SmartAccount.hashNestedMessage(domain, message),
            signature,
          ),
          alice.address,
        );
      }
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("typed data: is good for that account and that data alone", () =>
    Effect.gen(function* () {
      const { mine, other, domain, signer, nested } = yield* setup;
      const app = { name: "App", chainId: ANVIL, verifyingContract: bob.address };
      for (const data of [
        // the struct comes first in its type, or after one that it uses
        Mail({ domain: app, message: letter }),
        Order({ domain: { ...app, version: "2", salt }, message: order }),
        Person({ domain: {}, message: cow }),
      ]) {
        const hash = yield* Signature.hashTypedData(data);
        const signature = yield* nested.signTypedData(data);
        assert.isTrue(yield* takes(mine, hash, signature), data.primaryType);
        assert.isTrue(yield* Signature.verifyTypedData({ address: mine, data, signature }));
        assert.isFalse(yield* takes(other, hash, signature));
        const elsewhere = { ...data, domain: { ...data.domain, name: "Another" } };
        assert.isFalse(yield* takes(mine, yield* Signature.hashTypedData(elsewhere), signature));
        assert.isFalse(yield* takes(mine, hash, yield* signer.signTypedData(alice.address, data)));
        assert.strictEqual(
          yield* Signature.recover(
            yield* SmartAccount.hashNestedTypedData(domain, data),
            Hex.slice(signature, 0, 65),
          ),
          alice.address,
        );
      }
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("is refused for a struct with a small letter, as the account would do", () =>
    Effect.gen(function* () {
      const { mine, domain, signer, nested } = yield* setup;
      const small = TypedData.make("order", { maker: Abi.address });
      const data = small({ domain: { name: "App" }, message: { maker: alice.address } });
      const error = yield* Effect.flip(nested.signTypedData(data));
      assert.strictEqual(error._tag, "SignerError");
      assert.include(error.message, "begin with a capital letter");
      // the same, signed anyway
      const { name, version, chainId, verifyingContract } = domain;
      const contents = { contents: data.message, name, version, chainId, verifyingContract };
      const key = yield* signer.signTypedData(alice.address, {
        domain: data.domain,
        primaryType: "TypedDataSign",
        message: { ...contents, salt: `0x${"00".repeat(32)}` },
        types: {
          ...data.types,
          TypedDataSign: [
            { name: "contents", type: "order" },
            { name: "name", type: "string" },
            { name: "version", type: "string" },
            { name: "chainId", type: "uint256" },
            { name: "verifyingContract", type: "address" },
            { name: "salt", type: "bytes32" },
          ],
        },
      });
      const signature = wrapTypedDataSignature({ ...data, signature: key } as never);
      assert.isFalse(yield* takes(mine, yield* Signature.hashTypedData(data), signature));
    }).pipe(Effect.provide(Alice)),
  );
});
