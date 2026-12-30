/**
 * Did this account sign: `Signature.verify`, `verifyMessage` and
 * `verifyTypedData` on a node, for a key, a contract account (ERC-1271) and an
 * account that is not deployed yet (ERC-6492), each beside viem.
 */
import { assert } from "@effect/vitest";
import { Effect } from "effect";
import {
  createPublicClient,
  encodeDeployData,
  encodeFunctionData,
  erc6492SignatureValidatorAbi,
  erc6492SignatureValidatorByteCode,
  http,
  serializeErc6492Signature,
} from "viem";
import { verifyHash } from "viem/actions";
import * as Message from "../../src/crypto/Message.ts";
import * as Account1271 from "../../src/crypto/signature/account.ts";
import * as TypedData from "../../src/crypto/TypedData.ts";
import {
  Address,
  Call,
  type Hash,
  type Hex,
  type RpcError,
  Signature,
  Signer,
} from "../../src/index.ts";
import * as Ours from "../../src/internal/bytecode/ValidateSigOffchain.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { AnvilNode } from "../../src/testing.ts";
import * as Account from "../fixtures/contracts/SmartAccount.ts";
import * as Factory from "../fixtures/contracts/SmartAccountFactory.ts";
import { oneAnvil } from "../harness/anvil.ts";
import * as Counting from "../harness/counting.ts";
import { deploy } from "../harness/deploy.ts";
import * as Refusing from "../harness/refusing.ts";
import { alice, bob, carol, keyOf } from "../signer/local/kit.ts";
import { compact, ok } from "./keys.ts";
import { permit } from "./typedData.fixtures.ts";

const message = "Sign in to Example";
const digest = ok(Message.digest(message));
const salt = `0x${"00".repeat(31)}01` as const;

/** One of anvil's accounts, as the signer a program has. */
const as = (account: typeof alice) => Effect.provide(Signer.privateKey(keyOf(account)));

/** Sends a call of a fixture from the node's first account. */
const send = (to: Address.Address, data: Hex.Hex) =>
  Effect.flatMap(Eth.accounts(), ([from]) => Eth.sendTransactionSync({ from: from!, to, data }));

/**
 * What every test starts from: the message signed by two keys, an account of
 * alice that is deployed, and the address of one that is not, with the
 * wrapper that says how to deploy it.
 */
const world = Effect.gen(function* () {
  const factory = yield* deploy(Factory);
  const deployed = yield* deploy(Account, alice.address);
  const creation = encodeFunctionData({
    abi: Factory.abi,
    functionName: "deploy",
    args: [alice.address, salt],
  });
  const predicted = yield* Eth.call(
    {
      to: factory,
      data: encodeFunctionData({
        abi: Factory.abi,
        functionName: "addressOf",
        args: [alice.address, salt],
      }),
    },
    "latest",
  );
  return {
    factory,
    deployed,
    /** Where the factory would put alice's account: nothing is there. */
    notDeployed: `0x${predicted.slice(-40)}` as Address.Address,
    /** A signature with how to deploy the account it is of (ERC-6492). */
    wrapped: (signature: Hex.Hex) =>
      serializeErc6492Signature({ address: factory, data: creation, signature }),
    ofAlice: yield* Signer.signMessage(message).pipe(as(alice)),
    ofBob: yield* Signer.signMessage(message).pipe(as(bob)),
  };
});

/** What a validator's code answers, run as the library runs its own. A revert is a no. */
const answerOf =
  (creation: Hex.Hex) => (address: Address.Address, hash: Hash.Hash, signature: Hex.Hex) =>
    Eth.call(
      {
        data: encodeDeployData({
          abi: erc6492SignatureValidatorAbi,
          bytecode: creation,
          args: [address, hash, signature],
        }),
      },
      "latest",
    ).pipe(
      Effect.map((answer) => answer === "0x01"),
      Effect.catchReason("RpcError", "ExecutionReverted", () => Effect.succeed(false)),
    );

/** The code this library sends, and the one viem sends. */
const ours = answerOf(Ours.creation);
const viems = answerOf(erc6492SignatureValidatorByteCode);

/** What viem's own `verifyHash` says, asked of the same node. */
const viemSays = (address: Address.Address, hash: Hash.Hash, signature: Hex.Hex) =>
  Effect.flatMap(AnvilNode.AnvilNode, (node) =>
    Effect.promise(() =>
      verifyHash(createPublicClient({ transport: http(node.httpUrl) }), {
        address,
        hash,
        signature,
      }),
    ),
  );

/** Who each `eth_call` among the requests was to: `undefined` for one with no `to`. */
const calls = (counting: ReturnType<typeof Counting.make>) =>
  counting.requests
    .filter(({ method }) => method === "eth_call")
    .map(({ params }) => (params as ReadonlyArray<{ readonly to?: string }>)[0]?.to);

oneAnvil("Signature.verify on a node", (it) => {
  it.effect("says yes to the signature of a key, without asking the node", () =>
    Effect.gen(function* () {
      const { ofAlice } = yield* world;
      const counting = Counting.make();
      const claim = { address: alice.address, signature: ofAlice };
      assert.isTrue(yield* Signature.verifyMessage({ ...claim, message }).pipe(counting.provide));
      assert.isTrue(yield* Signature.verify({ ...claim, digest }).pipe(counting.provide));
      // as r, s and yParity, and as the 64 bytes a KMS gives: either parity is the key's
      const signature = yield* Signature.fromHex(ofAlice);
      assert.isTrue(
        yield* Signature.verify({ ...claim, digest, signature }).pipe(counting.provide),
      );
      assert.isTrue(
        yield* Signature.verify({ ...claim, digest, signature: compact(signature) }).pipe(
          counting.provide,
        ),
      );
      assert.deepStrictEqual(counting.requests, []);
    }),
  );

  it.effect("says no to the signature of another key, after one eth_call with no `to`", () =>
    Effect.gen(function* () {
      const { ofBob } = yield* world;
      const counting = Counting.make();
      const claim = { address: alice.address, message, signature: ofBob };
      assert.isFalse(yield* Signature.verifyMessage(claim).pipe(counting.provide));
      assert.strictEqual(counting.requests.length, 1);
      assert.deepStrictEqual(calls(counting), [undefined]);
      // another message, signed by the right key
      const { ofAlice } = yield* world;
      assert.isFalse(
        yield* Signature.verifyMessage({ ...claim, message: "Sign in", signature: ofAlice }),
      );
    }),
  );

  it.effect("asks a contract account, which says yes to its owner and no to anyone else", () =>
    Effect.gen(function* () {
      const { deployed, ofAlice, ofBob } = yield* world;
      const counting = Counting.make();
      const claim = { address: deployed, message };
      assert.isTrue(
        yield* Signature.verifyMessage({ ...claim, signature: ofAlice }).pipe(counting.provide),
      );
      assert.deepStrictEqual(calls(counting), [undefined]);
      assert.isFalse(yield* Signature.verifyMessage({ ...claim, signature: ofBob }));
      assert.isFalse(
        yield* Signature.verifyMessage({ ...claim, message: "x", signature: ofAlice }),
      );
      // bytes the account reverts on
      assert.isFalse(yield* Signature.verifyMessage({ ...claim, signature: "0x1234" }));
      assert.isFalse(yield* Signature.verifyMessage({ ...claim, signature: "0x" }));
      // once it has another owner, it says so
      yield* send(
        deployed,
        encodeFunctionData({ abi: Account.abi, functionName: "setOwner", args: [bob.address] }),
      );
      assert.isFalse(yield* Signature.verifyMessage({ ...claim, signature: ofAlice }));
      assert.isTrue(yield* Signature.verifyMessage({ ...claim, signature: ofBob }));
    }),
  );

  it.effect("checks an account that is not deployed yet, and deploys nothing", () =>
    Effect.gen(function* () {
      const { notDeployed, wrapped, ofAlice, ofBob, factory } = yield* world;
      const counting = Counting.make();
      const claim = { address: notDeployed, message };
      assert.strictEqual(yield* Eth.getCode(notDeployed, "latest"), "0x");
      assert.isTrue(
        yield* Signature.verifyMessage({ ...claim, signature: wrapped(ofAlice) }).pipe(
          counting.provide,
        ),
      );
      assert.deepStrictEqual(calls(counting), [undefined]);
      assert.strictEqual(yield* Eth.getCode(notDeployed, "latest"), "0x");

      assert.isFalse(yield* Signature.verifyMessage({ ...claim, signature: wrapped(ofBob) }));
      // without how to deploy it, there is nobody to ask
      assert.isFalse(yield* Signature.verifyMessage({ ...claim, signature: ofAlice }));
      // a deployment that fails
      const broken = serializeErc6492Signature({
        address: factory,
        data: "0xdeadbeef",
        signature: ofAlice,
      });
      assert.isFalse(yield* Signature.verifyMessage({ ...claim, signature: broken }));
    }),
  );

  it.effect("asks a deployed account as it is, whatever call comes with the signature", () =>
    Effect.gen(function* () {
      const { deployed, wrapped, ofAlice, ofBob } = yield* world;
      const calling = (data: Hex.Hex, signature: Hex.Hex) =>
        serializeErc6492Signature({ address: deployed, data, signature });
      const toBob = encodeFunctionData({
        abi: Account.abi,
        functionName: "setOwner",
        args: [bob.address],
      });
      // bob signs for an account he does not own, with a call that would give it to him first
      const theirs = calling(toBob, ofBob);
      const data = permit;
      const typed = calling(toBob, yield* Signer.signTypedData(data).pipe(as(bob)));
      const claim = { address: deployed, message };
      for (const signature of [theirs, calling(toBob, theirs), calling("0x", theirs)]) {
        assert.isFalse(yield* Signature.verifyMessage({ ...claim, signature }));
        assert.isFalse(yield* Signature.verify({ address: deployed, digest, signature }));
      }
      assert.isFalse(yield* Signature.verifyTypedData({ ...claim, data, signature: typed }));

      // a wallet can go on saying how to deploy an account that is there, and it is asked once
      for (const signature of [wrapped(ofAlice), calling("0xdeadbeef", ofAlice)]) {
        const counting = Counting.make();
        assert.isTrue(
          yield* Signature.verifyMessage({ ...claim, signature }).pipe(counting.provide),
        );
        const asked = counting.requests.map(({ method }) => method);
        assert.deepStrictEqual(asked, ["eth_getCode", "eth_call"]);
        assert.deepStrictEqual(
          calls(counting).map((to) => to?.toLowerCase()),
          [deployed],
        );
      }
    }),
  );

  it.effect("taken apart, deploys the account, which then takes the signature inside", () =>
    Effect.gen(function* () {
      const { factory, notDeployed, wrapped, ofAlice } = yield* world;
      const signed = wrapped(ofAlice);
      const parts = Signature.unwrap(signed);
      if (parts.factory === undefined) return assert.fail("it says how to deploy the account");
      assert.strictEqual(parts.factory, factory);
      yield* send(parts.factory, parts.factoryData);
      assert.notStrictEqual(yield* Eth.getCode(notDeployed, "latest"), "0x");
      // as a contract asks it, by ERC-1271
      assert.isTrue(yield* Account1271.ask(notDeployed, digest, parts.signature));
      assert.isFalse(yield* Account1271.ask(notDeployed, digest, signed));
    }),
  );

  it.effect("looks for the account at the block piped with Call.block", () =>
    Effect.gen(function* () {
      const { factory, notDeployed, wrapped, ofAlice, ofBob } = yield* world;
      const before = yield* Eth.blockNumber();
      const signature = wrapped(ofAlice);
      yield* send(
        factory,
        encodeFunctionData({
          abi: Factory.abi,
          functionName: "deploy",
          args: [alice.address, salt],
        }),
      );
      yield* send(
        notDeployed,
        encodeFunctionData({ abi: Account.abi, functionName: "setOwner", args: [bob.address] }),
      );
      const claim = { address: notDeployed, message };
      const signed = Signature.verifyMessage({ ...claim, signature });
      // it was not there, and would have been alice's
      const counting = Counting.make();
      assert.isTrue(yield* signed.pipe(Call.block(before), counting.provide));
      assert.deepStrictEqual(calls(counting), [undefined]);
      // it is there, and is bob's
      assert.isFalse(yield* signed);
      assert.isTrue(yield* Signature.verifyMessage({ ...claim, signature: wrapped(ofBob) }));
    }),
  );

  it.effect("says no to bytes that end as a signature with a call and hold none", () =>
    Effect.gen(function* () {
      const { deployed, notDeployed } = yield* world;
      const word = (digits: string) => digits.padStart(64, "0");
      const far = word("1") + word("f".repeat(64)) + word("f".repeat(64));
      for (const address of [deployed, notDeployed]) {
        for (const body of ["", "ab", word("40"), far]) {
          const signature: Hex.Hex = `0x${body}${"6492".repeat(16)}`;
          assert.isFalse(yield* Signature.verifyMessage({ address, message, signature }), body);
        }
      }
    }),
  );

  it.effect("checks typed data and a digest the same way", () =>
    Effect.gen(function* () {
      const { deployed, notDeployed, wrapped } = yield* world;
      const ofAlice = yield* Signer.signTypedData(permit).pipe(as(alice));
      const ofBob = yield* Signer.signTypedData(permit).pipe(as(bob));
      const hash = ok(TypedData.digest(permit));
      for (const [address, signature] of [
        [alice.address, ofAlice],
        [deployed, ofAlice],
        [notDeployed, wrapped(ofAlice)],
      ] as const) {
        assert.isTrue(yield* Signature.verifyTypedData({ address, data: permit, signature }));
        assert.isTrue(yield* Signature.verify({ address, digest: hash, signature }));
        const other = { ...permit, message: { ...permit.message, nonce: 1n } };
        assert.isFalse(yield* Signature.verifyTypedData({ address, data: other, signature }));
        assert.isFalse(yield* Signature.verify({ address, digest, signature }));
      }
      assert.isFalse(
        yield* Signature.verifyTypedData({ address: deployed, data: permit, signature: ofBob }),
      );
    }),
  );

  it.effect("says no, without asking, to what nobody can have signed", () =>
    Effect.gen(function* () {
      const { ofAlice, deployed } = yield* world;
      const counting = Counting.make();
      const said = <E, R>(effect: Effect.Effect<boolean, E, R>) =>
        Effect.map(counting.provide(effect), (answer) => assert.isFalse(answer));
      // the zero address is no key and no contract
      yield* said(Signature.verifyMessage({ address: Address.zero, message, signature: ofAlice }));
      // bytes that are not bytes
      for (const signature of ["a signature", "0xzz", "0x123", ""] as ReadonlyArray<Hex.Hex>) {
        yield* said(Signature.verifyMessage({ address: deployed, message, signature }));
      }
      // what cannot be hashed
      yield* said(
        Signature.verifyMessage({
          address: deployed,
          message: { raw: "0xzz" },
          signature: ofAlice,
        }),
      );
      yield* said(
        Signature.verifyTypedData({
          address: deployed,
          data: { ...permit, primaryType: "Letter" },
          signature: ofAlice,
        }),
      );
      yield* said(Signature.verify({ address: deployed, digest: "0x1234", signature: ofAlice }));
      // an address that is not one
      yield* said(
        Signature.verifyMessage({
          address: "0x1234" as Address.Address,
          message,
          signature: ofAlice,
        }),
      );
      assert.deepStrictEqual(counting.requests, []);
    }),
  );

  it.effect("takes an address in any case", () =>
    Effect.gen(function* () {
      const { ofAlice } = yield* world;
      const counting = Counting.make();
      const address = alice.viem.address as Address.Address;
      assert.notStrictEqual(address, alice.address);
      assert.isTrue(
        yield* Signature.verifyMessage({ address, message, signature: ofAlice }).pipe(
          counting.provide,
        ),
      );
      assert.deepStrictEqual(counting.requests, []);
    }),
  );

  it.effect("asks at the block piped with Call.block", () =>
    Effect.gen(function* () {
      const { ofAlice } = yield* world;
      const before = yield* Eth.blockNumber();
      const late = yield* deploy(Account, alice.address);
      const claim = { address: late, message, signature: ofAlice };
      assert.isTrue(yield* Signature.verifyMessage(claim));
      assert.isFalse(yield* Signature.verifyMessage(claim).pipe(Call.block(before)));
      assert.isTrue(yield* Signature.verifyMessage(claim).pipe(Call.block("latest")));
    }),
  );

  it.effect("fails when the node does not answer: that is no answer about the signature", () =>
    Effect.gen(function* () {
      const { deployed, ofAlice } = yield* world;
      const claim = { address: deployed, message, signature: ofAlice };
      const failure = yield* Signature.verifyMessage(claim).pipe(
        Refusing.over({ methods: ["eth_call"] }),
        Effect.flip,
      );
      assert.strictEqual(failure._tag, "RpcError");
      assert.strictEqual((failure as RpcError.RpcError).reason._tag, "MethodNotFound");
      // a key needs no node, so none can fail it
      assert.isTrue(
        yield* Signature.verifyMessage({ ...claim, address: alice.address }).pipe(
          Refusing.over({ methods: ["eth_call"] }),
        ),
      );
    }),
  );

  it.effect("says no for an account that crashes, and asks the node once more", () =>
    Effect.gen(function* () {
      const { deployed, wrapped, ofAlice } = yield* world;
      const crashes = {
        "an opcode that does not exist": "0xfe",
        "a loop with no end": "0x5b600056",
        "nothing on the stack": "0x01",
        "a jump to nowhere": "0x600056",
      } as const;
      for (const [name, code] of Object.entries(crashes)) {
        yield* Anvil.setCode(deployed, code);
        for (const signature of [ofAlice, "0x", wrapped(ofAlice)] as const) {
          const counting = Counting.make();
          const claim = { address: deployed, message, signature };
          assert.isFalse(
            yield* Signature.verifyMessage(claim).pipe(counting.provide),
            `${name}: ${signature}`,
          );
          const asked = signature === ofAlice ? [undefined] : [deployed, undefined];
          assert.deepStrictEqual(
            calls(counting).map((to) => to?.toLowerCase()),
            asked,
          );
        }
      }
    }),
  );

  it.effect("tells a call that ends well from one that reverts or crashes", () =>
    Effect.gen(function* () {
      const { deployed } = yield* world;
      const ended = (code: Hex.Hex, data: Hex.Hex = "0x") =>
        Effect.andThen(
          Anvil.setCode(deployed, code),
          Eth.call({ data: Account1271.attempt(deployed, data) }, "latest"),
        );
      assert.strictEqual(yield* ended("0x00"), "0x01");
      assert.strictEqual(yield* ended("0x"), "0x01");
      assert.strictEqual(yield* ended("0x60006000fd"), "0x00");
      assert.strictEqual(yield* ended("0xfe"), "0x00");
      // ends well for the 32 bytes `5c…5c` alone, and crashes when it is sent anything else
      const picky = `0x7f${"5c".repeat(32)}5f3514602857fe5b36602014603157fe5b00` as const;
      assert.strictEqual(yield* ended(picky, `0x${"5c".repeat(32)}`), "0x01");
      assert.strictEqual(yield* ended(picky, `0x${"5c".repeat(33)}`), "0x00");
      assert.strictEqual(yield* ended(picky), "0x00");
    }),
  );

  it.effect("fails when the node does not say whether the account is there", () =>
    Effect.gen(function* () {
      const { deployed, wrapped, ofAlice } = yield* world;
      const claim = { address: deployed, message, signature: wrapped(ofAlice) };
      const failure = yield* Signature.verifyMessage(claim).pipe(
        Refusing.over({ methods: ["eth_getCode"] }),
        Effect.flip,
      );
      assert.strictEqual(failure._tag, "RpcError");
    }),
  );

  it.effect("answers as viem does, and its validator as viem's: a key, ERC-1271 and ERC-6492", () =>
    Effect.gen(function* () {
      const { factory, deployed, notDeployed, wrapped, ofAlice, ofBob } = yield* world;
      // an account of bob, which a call can hand to alice: deployed, and not ready
      const ofSomeoneElse = yield* deploy(Account, bob.address);
      const prepared = serializeErc6492Signature({
        address: ofSomeoneElse,
        data: encodeFunctionData({
          abi: Account.abi,
          functionName: "setOwner",
          args: [alice.address],
        }),
        signature: ofAlice,
      });
      const cases: ReadonlyArray<readonly [string, Address.Address, Hex.Hex, boolean]> = [
        ["a key, its signature", alice.address, ofAlice, true],
        ["a key, the signature of another", alice.address, ofBob, false],
        [
          "a key, with v as 0 or 1",
          bob.address,
          `${ofBob.slice(0, -2)}0${ofBob.endsWith("c") ? 1 : 0}` as Hex.Hex,
          true,
        ],
        ["no code, a signature of 3 bytes", carol.address, "0x123456", false],
        ["no code, no byte", carol.address, "0x", false],
        ["a contract account, its owner's signature", deployed, ofAlice, true],
        ["a contract account, the signature of another", deployed, ofBob, false],
        ["a contract account, bytes it reverts on", deployed, "0x123456", false],
        ["a contract that is no account", factory, ofAlice, false],
        ["not deployed, with how to deploy it", notDeployed, wrapped(ofAlice), true],
        ["not deployed, the signature of another", notDeployed, wrapped(ofBob), false],
        ["not deployed, and nothing says how", notDeployed, ofAlice, false],
        ["deployed, with a wrapper all the same", deployed, wrapped(ofAlice), true],
        ["deployed and not ready, alone", ofSomeoneElse, ofAlice, false],
      ];
      for (const [name, address, signature, expected] of cases) {
        const claim = { address, digest, signature };
        assert.strictEqual(yield* Signature.verify(claim), expected, name);
        assert.strictEqual(yield* viemSays(address, digest, signature), expected, `viem: ${name}`);
        // The two validators, each run alone. Both take a `v` of 27 or 28 only: 0 or 1 is
        // read by the library, and by viem, before or after the node is asked.
        const onChain = name.includes("v as 0 or 1") ? false : expected;
        assert.strictEqual(yield* ours(address, digest, signature), onChain, `our code: ${name}`);
        assert.strictEqual(yield* viems(address, digest, signature), onChain, `its code: ${name}`);
      }
      // An account that is there is asked as it is. The validators, and viem, make the call that
      // comes with the signature first, and it hands them the account.
      const claim = { address: ofSomeoneElse, digest, signature: prepared };
      assert.isFalse(yield* Signature.verify(claim));
      assert.isTrue(yield* viemSays(ofSomeoneElse, digest, prepared));
      assert.isTrue(yield* ours(ofSomeoneElse, digest, prepared));
      assert.isTrue(yield* viems(ofSomeoneElse, digest, prepared));
      // none of it changed the chain
      assert.strictEqual(yield* Eth.getCode(notDeployed, "latest"), "0x");
    }),
  );

  it.effect("never asks about the zero address, which the standard's code says yes to", () =>
    Effect.gen(function* () {
      // no key gave this: on chain, recovering it gives the zero address
      const nobody: Hex.Hex = `0x${"00".repeat(64)}1b`;
      assert.isTrue(yield* ours(Address.zero, digest, nobody));
      assert.isFalse(yield* viems(Address.zero, digest, nobody));
      assert.isFalse(yield* viemSays(Address.zero, digest, nobody));
      const counting = Counting.make();
      assert.isFalse(
        yield* Signature.verify({ address: Address.zero, digest, signature: nobody }).pipe(
          counting.provide,
        ),
      );
      assert.deepStrictEqual(counting.requests, []);
    }),
  );

  it.effect("no address signs by answering what it is asked, or half of a yes", () =>
    Effect.gen(function* () {
      const answering = (word: string) => `0x7f${word}5f5260205ff3` as const;
      const half = Address.makeUnsafe(`0x${"aa".repeat(20)}`);
      yield* Anvil.setCode(half, answering(`1626ba7e${"ff".repeat(28)}`));
      const yes = Address.makeUnsafe(`0x${"bb".repeat(20)}`);
      yield* Anvil.setCode(yes, answering(`1626ba7e${"00".repeat(28)}`));
      const short = ["0x", "0x00", `0x${"5c".repeat(31)}`] as const;
      const whole = [`0x${"5c".repeat(32)}`, `0x${"5c".repeat(65)}`] as const;
      // the precompiles: the one at 0x…04 answers its input
      const precompiles = Array.from({ length: 17 }, (_, index) =>
        Address.makeUnsafe(`0x${(index + 1).toString(16).padStart(40, "0")}`),
      );
      for (const signature of [...short, ...whole]) {
        for (const address of [...precompiles, half]) {
          assert.isFalse(
            yield* Signature.verifyMessage({ address, message, signature }),
            `${address} ${signature}`,
          );
        }
        assert.isTrue(yield* Signature.verifyMessage({ address: yes, message, signature }));
      }
    }),
  );
});
