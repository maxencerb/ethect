import { assert } from "@effect/vitest";
import { Effect, Layer, Option } from "effect";
import { createPublicClient, http } from "viem";
import { labelhash } from "viem/ens";
import { Abi, Address, type Revert, Signer, type Transport, Tx } from "../../src/index.ts";
import { Ens } from "../../src/ens.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { AnvilNode, TestSigner } from "../../src/testing.ts";
import * as Offchain from "../fixtures/contracts/OffchainResolver.ts";
import { anvil } from "../harness/anvil.ts";
import { deploy } from "../harness/deploy.ts";
import { coins } from "./coins.ts";
import { programs } from "../harness/page.ts";
import {
  as,
  ens,
  letWrite,
  packet,
  permissioned,
  Registry,
  relayTo,
  SET_ADDRESS,
  SET_TEXT,
  withAdmin,
  Wrapper,
} from "./deployed.ts";
import * as FakeHttp from "./fakeHttp.ts";

// Records written on the real contracts of ENS, and the files of `guides/ens-update` run there.

const Resolver = Abi.parse([
  "function setText(bytes32 node, string key, string value)",
  "function setAddr(bytes32 node, uint256 coinType, bytes a)",
  "function setApprovalForAll(address operator, bool approved)",
  "function approve(bytes32 node, address delegate, bool approved)",
]);

/** Writes both records, and reads them back. */
const update = (name: string, url: string) =>
  Effect.gen(function* () {
    const records = yield* Ens.records(name);
    yield* Tx.send([records.setText("url", url), records.setAddress(yield* Signer.address)]);
    return { url: yield* Ens.text(name, "url"), address: yield* Ens.address(name) };
  });

/** Writes several records at once, and reads them back. */
const write = (name: string, changes: Ens.Changes) =>
  Effect.gen(function* () {
    const records = yield* Ens.records(name);
    const receipts = yield* Tx.send(records.set(changes));
    return {
      receipts: receipts.length,
      address: yield* Ens.address(name),
      url: yield* Ens.text(name, "url"),
      github: yield* Ens.text(name, "com.github"),
    };
  });

/** ENS on the node, `alice.eth` managed by the second account, and the third who has nothing. */
const setup = Effect.gen(function* () {
  const [, alice, bob] = (yield* Eth.accounts()) as [
    Address.Address,
    Address.Address,
    Address.Address,
  ];
  const deployed = yield* ens;
  const node = yield* Ens.namehash("alice.eth");
  yield* deployed.give("eth", "alice", alice).pipe(Effect.provide(TestSigner.layer()));
  yield* as(alice)([Registry(deployed.registry).setResolver(node, deployed.publicResolver)]);
  const names = Ens.layer({ resolver: deployed.universal }).pipe(
    Layer.provide(FakeHttp.none.layer),
  );
  const { httpUrl } = yield* AnvilNode.AnvilNode;
  return {
    ...deployed,
    node,
    alice,
    bob,
    names,
    viem: createPublicClient({ transport: http(httpUrl) }),
  };
});

/** Runs the program as an account. */
const signed =
  (account: Address.Address, names: Layer.Layer<Ens.Ens, never, any>) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(Effect.provide([names, TestSigner.layer({ accounts: [account] })]));

/** What the file of the page exports. */
interface Guide {
  readonly update: (
    name: string,
    text: Record<string, string>,
  ) => Effect.Effect<
    string,
    unknown,
    Ens.Ens | Transport.Transport | Signer.Signer | Signer.Sender
  >;
}

anvil("the records of a name", (it) => {
  it.effect("on a chain without the resolver, a record is refused and nothing is sent", () =>
    Effect.gen(function* () {
      const { alice, names } = yield* setup;
      const records = yield* Ens.records("alice.eth").pipe(Effect.provide(names));
      const before = yield* Eth.getTransactionCount(alice, "latest");
      yield* Anvil.setCode(records.resolver, "0x");
      const refused = yield* Tx.send(records.setText("url", "https://alice.example")).pipe(
        signed(alice, names),
        Effect.flip,
      );
      assert.strictEqual(refused._tag, "TxNoContract");
      assert.strictEqual(yield* Eth.getTransactionCount(alice, "latest"), before);
    }),
  );

  it.effect("the guide: all in one transaction for who may, and nothing sent for who may not", () =>
    Effect.gen(function* () {
      const { update } = yield* programs<Guide>("guides/ens-update", ["update.ts"]);
      const { alice, bob, names } = yield* setup;
      const sent = Eth.getTransactionCount(alice, "latest");
      const before = yield* sent;
      const block = yield* Eth.blockNumber();
      const text = { url: "https://alice.example", "com.github": "alice" };
      const refused = yield* update("alice.eth", text).pipe(signed(bob, names));
      assert.strictEqual(refused, `${bob} cannot change alice.eth`);
      // this name has no resolver: nobody may
      const nobody = yield* update("bob.eth", text).pipe(signed(bob, names));
      assert.strictEqual(nobody, `${bob} cannot change bob.eth`);
      assert.strictEqual(yield* Eth.blockNumber(), block);

      assert.strictEqual(
        yield* update("alice.eth", text).pipe(signed(alice, names)),
        "alice.eth is updated",
      );
      assert.strictEqual(yield* sent, before + 1);
      const read = Effect.forEach(["url", "com.github"], (key) => Ens.text("alice.eth", key));
      assert.deepStrictEqual(yield* read.pipe(Effect.provide(names)), [
        Option.some("https://alice.example"),
        Option.some("alice"),
      ]);
    }),
  );

  it.effect("the manager writes a text and an address, and reads both back", () =>
    Effect.gen(function* () {
      const { alice, names, viem, universal } = yield* setup;
      const read = yield* update("Alice.eth", "https://alice.example").pipe(signed(alice, names));
      assert.deepStrictEqual(read, {
        url: Option.some("https://alice.example"),
        address: Option.some(alice),
      });
      const asked = { name: "alice.eth", universalResolverAddress: universal };
      const theirs = yield* Effect.promise(() =>
        Promise.all([viem.getEnsText({ ...asked, key: "url" }), viem.getEnsAddress(asked)]),
      );
      assert.deepStrictEqual(
        theirs.map((value) => value?.toLowerCase()),
        ["https://alice.example", alice],
      );
    }),
  );

  it.effect("the resolver of ENS gives back the bytes it was given for each coin type", () =>
    Effect.gen(function* () {
      const { alice, names, node, publicResolver, universal, viem } = yield* setup;
      const on = Resolver(publicResolver);
      const script = Ens.address("alice.eth", { coinType: 0n }).pipe(Effect.provide(names));
      assert.deepStrictEqual(yield* script, Option.none());
      // one address of each coin: the last that the standard gives
      const kept = [...new Map(coins.map((coin) => [coin.coinType, coin.onchain]))];
      const solana = [501n, `0x${"5a".repeat(32)}`] as const;
      const all = [...kept, solana];
      yield* as(alice)(all.map(([coinType, bytes]) => on.setAddr(node, coinType, bytes)));
      for (const [coinType, bytes] of all) {
        const found = yield* Ens.address("Alice.eth", { coinType }).pipe(Effect.provide(names));
        assert.deepStrictEqual(found, Option.some(bytes));
        const asked = { name: "alice.eth", coinType, universalResolverAddress: universal };
        assert.strictEqual(yield* Effect.promise(() => viem.getEnsAddress(asked)), bytes);
      }
      // none of them is the address on Ethereum
      const onEthereum = yield* Ens.address("alice.eth").pipe(Effect.provide(names));
      assert.deepStrictEqual(onEthereum, Option.none());
    }),
  );

  it.effect(
    "anyone else is refused before anything is sent: the resolver reverts with no data",
    () =>
      Effect.gen(function* () {
        const { bob, names } = yield* setup;
        const before = yield* Eth.getTransactionCount(bob, "latest");
        const error = yield* update("alice.eth", "https://bob.example").pipe(
          signed(bob, names),
          Effect.flip,
        );
        assert.strictEqual(error._tag, "TxReverted");
        assert.strictEqual(((error as Tx.Reverted).reason as Revert.Revert)._tag, "RevertUnknown");
        assert.strictEqual(yield* Eth.getTransactionCount(bob, "latest"), before);
        assert.deepStrictEqual(
          yield* Ens.text("alice.eth", "url").pipe(Effect.provide(names)),
          Option.none(),
        );
      }),
  );

  it.effect("an account the manager approved writes for them, for every name or for one", () =>
    Effect.gen(function* () {
      const { alice, bob, names, node, publicResolver } = yield* setup;
      const on = Resolver(publicResolver);
      yield* as(alice)([on.approve(node, bob, true)]);
      const url = (value: string) =>
        Effect.gen(function* () {
          yield* Tx.send(on.setText(node, "url", value));
          return yield* Ens.text("alice.eth", "url");
        }).pipe(signed(bob, names));
      assert.deepStrictEqual(yield* url("one"), Option.some("one"));
      yield* as(alice)([on.approve(node, bob, false), on.setApprovalForAll(bob, true)]);
      assert.deepStrictEqual(yield* url("every"), Option.some("every"));
    }),
  );

  it.effect("the account the registry names writes, not the one that had the name before", () =>
    Effect.gen(function* () {
      const { alice, bob, names, node, registry } = yield* setup;
      yield* as(alice)([Registry(registry).setOwner(node, bob)]);
      const error = yield* update("alice.eth", "a").pipe(signed(alice, names), Effect.flip);
      assert.strictEqual(error._tag, "TxReverted");
      const read = yield* update("alice.eth", "b").pipe(signed(bob, names));
      assert.deepStrictEqual(read, { url: Option.some("b"), address: Option.some(bob) });
    }),
  );

  it.effect("Ens.canWrite says who may, as the resolver would, and sends nothing", () =>
    Effect.gen(function* () {
      const { alice, bob, names, node, registry, give } = yield* setup;
      yield* give("eth", "bare", alice).pipe(Effect.provide(TestSigner.layer()));
      const may = (name: string, account: Address.Address) =>
        Ens.canWrite(name, account).pipe(Effect.provide(names));
      const before = yield* Eth.blockNumber();
      assert.isTrue(yield* may("Alice.eth", alice));
      assert.isFalse(yield* may("alice.eth", bob));
      // nobody registered it, and the resolver of its parent does not answer for it
      assert.isFalse(yield* may("sub.alice.eth", alice));
      // no resolver, and no name
      assert.isFalse(yield* may("bare.eth", alice));
      assert.isFalse(yield* may("no.eth", alice));
      assert.strictEqual(yield* Eth.blockNumber(), before);

      yield* as(alice)([Registry(registry).setOwner(node, bob)]);
      assert.isFalse(yield* may("alice.eth", alice));
      assert.isTrue(yield* may("alice.eth", bob));
    }),
  );

  it.effect("a wrapped name is written by the owner of its token, on the same resolver", () =>
    Effect.gen(function* () {
      const { alice, bob, names, registry, wrapper, publicResolver, node } = yield* setup;
      yield* as(alice)([
        Registry(registry).setSubnodeOwner(node, labelhash("pay"), alice),
        Registry(registry).setApprovalForAll(wrapper, true),
        Wrapper(wrapper).wrap(packet("pay.alice.eth"), alice, publicResolver),
      ]);
      const wrapped = yield* Ens.namehash("pay.alice.eth");
      // the registry says the wrapper owns it: the resolver asks the wrapper who does
      assert.strictEqual(yield* Registry(registry).owner(wrapped), wrapper);
      const mine = yield* update("pay.alice.eth", "alice").pipe(signed(alice, names));
      assert.deepStrictEqual(mine, { url: Option.some("alice"), address: Option.some(alice) });

      yield* as(alice)([Wrapper(wrapper).safeTransferFrom(alice, bob, BigInt(wrapped), 1n, "0x")]);
      const refused = yield* update("pay.alice.eth", "no").pipe(signed(alice, names), Effect.flip);
      assert.strictEqual(refused._tag, "TxReverted");
      const theirs = yield* update("pay.alice.eth", "bob").pipe(signed(bob, names));
      assert.deepStrictEqual(theirs, { url: Option.some("bob"), address: Option.some(bob) });
    }),
  );

  it.effect("several records are one transaction, and one of them refused writes none", () =>
    Effect.gen(function* () {
      const { alice, bob, names } = yield* setup;
      const text = { url: "https://alice.example", "com.github": "alice" };
      const before = yield* Eth.getTransactionCount(alice, "latest");
      // a field of a form that nobody changed
      const changes = { address: bob, text: { ...text, avatar: undefined } };
      const read = yield* write("alice.eth", changes).pipe(signed(alice, names));
      assert.deepStrictEqual(read, {
        receipts: 1,
        address: Option.some(bob),
        url: Option.some(text.url),
        github: Option.some("alice"),
      });
      assert.strictEqual(yield* Eth.getTransactionCount(alice, "latest"), before + 1);

      const refused = yield* write("alice.eth", { text: { url: "b", avatar: "b" } }).pipe(
        signed(bob, names),
        Effect.flip,
      );
      assert.strictEqual(refused._tag, "TxReverted");
      // what is no text ends before anything is signed
      const wrong = yield* write("alice.eth", { text: { url: "c", avatar: 5 as never } }).pipe(
        signed(alice, names),
        Effect.flip,
      );
      assert.strictEqual(wrong._tag, "AbiError");
      assert.strictEqual(yield* Eth.getTransactionCount(alice, "latest"), before + 1);
    }),
  );

  it.effect(
    "a name whose resolver has no function to write with fails, and says so, before any call",
    () =>
      Effect.gen(function* () {
        const { alice, names, node, registry } = yield* setup;
        const offchain = yield* deploy(Offchain);
        yield* as(alice)([Registry(registry).setResolver(node, offchain)]);
        const found = yield* Ens.resolver("alice.eth").pipe(Effect.provide(names));
        assert.deepStrictEqual(
          found,
          Option.some({ address: offchain, takes: "nothing", multicall: false } as const),
        );
        const may = yield* Ens.canWrite("alice.eth", alice).pipe(Effect.provide(names));
        assert.isFalse(may);
        const error = yield* Ens.records("alice.eth").pipe(Effect.provide(names), Effect.flip);
        assert.strictEqual(error._tag, "EnsError");
        assert.strictEqual(
          error.message,
          `The resolver of alice.eth, ${offchain}, has no function Ens.records can write with: give the name another resolver in the ENS app, or change the record where it is kept`,
        );
      }),
  );
});

anvil("the records of a name of ENSv2", (it) => {
  /** `alice.eth` on a resolver of ENSv2 where Alice may write. */
  const onPermissioned = Effect.gen(function* () {
    const made = yield* setup;
    const resolver = yield* permissioned(made.alice);
    yield* as(made.alice)([Registry(made.registry).setResolver(made.node, resolver)]);
    return { ...made, resolver };
  });

  it.effect("the same program writes on its resolver, which takes the name and not its hash", () =>
    Effect.gen(function* () {
      const { alice, names, resolver } = yield* onPermissioned;
      const found = yield* Ens.resolver("alice.eth").pipe(Effect.provide(names));
      assert.deepStrictEqual(
        found,
        Option.some({ address: resolver, takes: "name", multicall: true } as const),
      );
      const read = yield* update("Alice.eth", "https://alice.example").pipe(signed(alice, names));
      assert.deepStrictEqual(read, {
        url: Option.some("https://alice.example"),
        address: Option.some(alice),
      });
    }),
  );

  it.effect("several records are one transaction there too, refused with the same error", () =>
    Effect.gen(function* () {
      const { alice, bob, names } = yield* onPermissioned;
      const changes = { address: bob, text: { url: "a", "com.github": "b" } };
      const read = yield* write("alice.eth", changes).pipe(signed(alice, names));
      assert.deepStrictEqual(read, {
        receipts: 1,
        address: Option.some(bob),
        url: Option.some("a"),
        github: Option.some("b"),
      });
      const refused = yield* write("alice.eth", changes).pipe(signed(bob, names), Effect.flip);
      assert.strictEqual(refused._tag, "TxReverted");
      const { reason } = refused as Tx.Reverted;
      assert.instanceOf(reason, Ens.EACUnauthorizedAccountRoles);
      assert.strictEqual(reason.account, bob);
    }),
  );

  it.effect("Ens.canWrite is of every record: an account that writes texts only is a no", () =>
    Effect.gen(function* () {
      const { alice, bob, names, node, registry } = yield* onPermissioned;
      const may = (account: Address.Address) =>
        Ens.canWrite("alice.eth", account).pipe(Effect.provide(names));
      assert.isTrue(yield* may(alice));
      assert.isFalse(yield* may(bob));
      const texts = yield* permissioned(bob, SET_TEXT);
      yield* as(alice)([Registry(registry).setResolver(node, texts)]);
      assert.isFalse(yield* may(bob));
      const records = yield* Ens.records("alice.eth").pipe(Effect.provide(names));
      yield* as(bob)([records.setText("url", "b")]);
    }),
  );

  it.effect(
    "Ens.canWrite is of every key: an account that writes the address and one key is a no",
    () =>
      Effect.gen(function* () {
        const { alice, bob, names, node, registry } = yield* setup;
        const resolver = yield* permissioned(alice, withAdmin(SET_ADDRESS | SET_TEXT));
        yield* as(alice)([Registry(registry).setResolver(node, resolver)]);
        const records = yield* Ens.records("alice.eth").pipe(Effect.provide(names));
        const writes = [records.setAddress(bob), records.setText("url", "b")];
        yield* as(alice)(yield* Effect.forEach(writes, (write) => letWrite(write, bob)));
        yield* as(bob)(writes);
        const may = yield* Ens.canWrite("alice.eth", bob).pipe(Effect.provide(names));
        assert.isFalse(may);
      }),
  );

  it.effect("an account without the role is refused, with the error of the resolver", () =>
    Effect.gen(function* () {
      const { bob, names } = yield* onPermissioned;
      const before = yield* Eth.getTransactionCount(bob, "latest");
      const error = yield* update("alice.eth", "x").pipe(signed(bob, names), Effect.flip);
      assert.strictEqual(error._tag, "TxReverted");
      const { reason } = error as Tx.Reverted;
      assert.instanceOf(reason, Ens.EACUnauthorizedAccountRoles);
      assert.strictEqual(reason.account, bob);
      assert.strictEqual(yield* Eth.getTransactionCount(bob, "latest"), before);
    }),
  );
});

anvil("a name of ENSv1, seen through ENSv2", (it) => {
  it.effect("its resolver is the one behind the relay: that one is written", () =>
    Effect.gen(function* () {
      const { alice, names, node, registry, viem, universal } = yield* setup;
      // the registry the relay reads is ENSv1's: another one, where the name has its resolver
      const v1 = yield* ens;
      yield* v1.give("eth", "alice", alice).pipe(Effect.provide(TestSigner.layer()));
      yield* as(alice)([Registry(v1.registry).setResolver(node, v1.publicResolver)]);
      const relay = yield* relayTo(v1.registry);
      yield* as(alice)([Registry(registry).setResolver(node, relay)]);

      const theirs = yield* Effect.promise(() =>
        viem.getEnsResolver({ name: "alice.eth", universalResolverAddress: universal }),
      );
      assert.strictEqual(theirs.toLowerCase(), relay);
      const found = yield* Ens.resolver("alice.eth").pipe(Effect.provide(names));
      const behind = { address: v1.publicResolver, takes: "node", multicall: true } as const;
      assert.deepStrictEqual(found, Option.some(behind));
      const read = yield* update("alice.eth", "https://alice.example").pipe(signed(alice, names));
      assert.deepStrictEqual(read, {
        url: Option.some("https://alice.example"),
        address: Option.some(alice),
      });
      // a name ENSv1 does not have either
      yield* as(alice)([Registry(v1.registry).setResolver(node, Address.zero)]);
      const none = yield* Ens.resolver("alice.eth").pipe(Effect.provide(names));
      assert.deepStrictEqual(none, Option.none());
    }),
  );
});

anvil("Ens.resolver", (it) => {
  it.effect("is the resolver viem finds for the name's own, and none where none answers", () =>
    Effect.gen(function* () {
      const { alice, names, publicResolver, universal, viem, give } = yield* setup;
      yield* give("eth", "bare", alice).pipe(Effect.provide(TestSigner.layer()));
      const found = yield* Effect.forEach(
        ["Alice.eth", "bare.eth", "no.eth", "sub.alice.eth"],
        (name) => Ens.resolver(name).pipe(Effect.provide(names)),
      );
      assert.deepStrictEqual(found, [
        Option.some({ address: publicResolver, takes: "node", multicall: true } as const),
        Option.none(),
        Option.none(),
        // its parent's does not answer for it: what is written there is read by nobody
        Option.none(),
      ]);
      const theirs = yield* Effect.promise(() =>
        viem.getEnsResolver({ name: "alice.eth", universalResolverAddress: universal }),
      );
      assert.strictEqual(theirs.toLowerCase(), publicResolver);
    }),
  );

  it.effect("a name without one has no records to write: the failure says what to do first", () =>
    Effect.gen(function* () {
      const { names } = yield* setup;
      const error = yield* Ens.records("No.eth").pipe(Effect.provide(names), Effect.flip);
      assert.strictEqual(error._tag, "EnsError");
      assert.strictEqual(error.message, "no.eth has no resolver: it has to be given one first");
    }),
  );

  it.effect("a name under another, never registered, has no resolver: nothing is sent", () =>
    Effect.gen(function* () {
      const { alice, names } = yield* setup;
      const error = yield* update("sub.alice.eth", "x").pipe(signed(alice, names), Effect.flip);
      assert.strictEqual(
        error.message,
        "sub.alice.eth has no resolver: it has to be given one first",
      );
    }),
  );
});
