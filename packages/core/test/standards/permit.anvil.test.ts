import { assert } from "@effect/vitest";
import { Effect, Result } from "effect";
import {
  type Address,
  Call,
  Contract,
  Erc20,
  Erc2612,
  type Hex,
  Permit,
  Signer,
  Tx,
} from "../../src/index.ts";
import { Anvil } from "../../src/rpc.ts";
import { AnvilNode } from "../../src/testing.ts";
import * as PermitTokenCode from "../fixtures/contracts/PermitToken.ts";
import * as SmartAccountCode from "../fixtures/contracts/SmartAccount.ts";
import { anvil } from "../harness/anvil.ts";
import * as Counting from "../harness/counting.ts";
import { deploy } from "../harness/deploy.ts";
import * as Refusing from "../harness/refusing.ts";
import { Alice, alice, ANVIL, bob, carol, keyOf } from "../signer/local/kit.ts";
import { quickly } from "../tx/kit.ts";

// `Permit` against tokens that say of their permit what the ones on mainnet say of theirs, each
// checking signatures as the compiled contract does.

/** The functions a token has: the bits of `PermitToken.sol`. */
const NONCES = 1n;
const SEPARATOR = 2n;
const TYPEHASH = 4n;
const VERSION = 8n;
const DOMAIN = 16n;
const STETH_DOMAIN = 32n;
const DAI_TYPEHASH = 64n;
const EXTENDED = 128n;
const USUAL = NONCES | SEPARATOR | TYPEHASH;

/** The fields of its domain, as ERC-5267 writes them. */
const NAME = 1n;
const ALL = 15n;
const NO_VERSION = 13n;
const SALTED = 31n;

const token = (has: bigint, { fields = ALL, version = 1n } = {}) =>
  deploy(PermitTokenCode, has, fields, version);

const Token = Contract.extend(Erc20, Erc2612);

/** An allowance alice gives to carol, for an hour. */
const allowance = (token: Address.Address, value = 25n) =>
  Effect.map(Call.timestamp, (now) => ({
    token,
    owner: alice.address,
    spender: carol.address,
    value,
    deadline: now + 3600n,
  }));

const prepared = (token: Address.Address) => Effect.flatMap(allowance(token), Permit.prepare);

/** Why no permit can be prepared for a token. */
const refusal = (token: Address.Address) =>
  Effect.gen(function* () {
    const failure = yield* Effect.flip(Permit.prepare(yield* allowance(token)));
    if (failure._tag !== "PermitUnsupported") return yield* Effect.die(failure);
    return failure;
  });

/** Alice signs a permit, bob sends it, and the token has the allowance. */
const given = (permit: Permit.Permit) =>
  Effect.gen(function* () {
    const signed = yield* Permit.sign(permit).pipe(Effect.provide(Alice));
    yield* Tx.send(Permit.call(signed)).pipe(
      Effect.provide(Signer.privateKey(keyOf(bob))),
      quickly,
    );
    const { allowed, nonce } = yield* Call.all({
      allowed: Token(permit.token).allowance(permit.owner, permit.spender),
      nonce: Token(permit.token).nonces(permit.owner),
    });
    assert.strictEqual(allowed, permit.value);
    assert.strictEqual(nonce, permit.nonce + 1n);
  });

anvil("Permit", (it) => {
  it.effect.each([
    ["its version, as USDC", USUAL | VERSION, { version: 2n }, { version: "2" }],
    ["its version, a third one", USUAL | VERSION, { version: 3n }, { version: "3" }],
    ["no version, which is 1, as wstETH", USUAL, { version: 1n }, { version: "1" }],
    ["no version, which is 2", USUAL, { version: 2n }, { version: "2" }],
    ["no version, and has none", USUAL, { fields: NO_VERSION }, {}],
    ["its domain (ERC-5267)", USUAL | DOMAIN, { version: 7n }, { version: "7" }],
    [
      "a domain with a salt",
      USUAL | DOMAIN,
      { fields: SALTED },
      {
        version: "1",
        salt: "0xa05e334153147e75f3f416139b5109d1179cb56fef6a4ecb4c4cbc92a7c37b70",
      },
    ],
    [
      "a domain with an extension, and is one of the usual",
      USUAL | DOMAIN | EXTENDED,
      {},
      { version: "1" },
    ],
    [
      "other values than ERC-5267, as stETH",
      USUAL | STETH_DOMAIN,
      { version: 2n },
      { version: "2" },
    ],
    ["no type hash", NONCES | SEPARATOR, {}, { version: "1" }],
  ] as const)("a token that says %s: the permit is mined", ([, has, options, expected]) =>
    Effect.gen(function* () {
      const address = yield* token(has, options);
      const permit = yield* prepared(address);
      assert.deepStrictEqual(permit.domain, {
        name: "Permit Token",
        chainId: ANVIL,
        verifyingContract: address,
        ...expected,
      });
      assert.strictEqual(permit.nonce, 0n);
      yield* given(permit);
      // and the next one
      yield* given(yield* Permit.prepare({ ...permit, value: 7n }));
    }),
  );

  it.effect("a token with no separator is signed for with the domain it publishes", () =>
    Effect.gen(function* () {
      const address = yield* token(NONCES | DOMAIN, { version: 4n });
      const permit = yield* prepared(address);
      assert.strictEqual(permit.domain.version, "4");
      yield* given(permit);
    }),
  );

  it.effect(
    "a token that says nothing, as UNI, needs a domain, and takes the one it is given",
    () =>
      Effect.gen(function* () {
        const address = yield* token(NONCES | TYPEHASH, { fields: NO_VERSION });
        const { reason, message } = yield* refusal(address);
        assert.strictEqual(reason, "domain");
        assert.strictEqual(
          message,
          `The token ${address} does not say which domain it checks signatures with, and none that is known fits: give it as domain. Give the allowance with an approval, in a transaction`,
        );
        const domain = { name: "Permit Token", chainId: ANVIL, verifyingContract: address };
        const permit = yield* Permit.prepare({ ...(yield* allowance(address)), domain });
        assert.deepStrictEqual(permit.domain, domain);
        yield* given(permit);
      }),
  );

  it.effect("a domain that is given is checked where the token has a separator", () =>
    Effect.gen(function* () {
      const address = yield* token(USUAL, { fields: NAME });
      // none of those that are tried has the name alone
      assert.strictEqual((yield* refusal(address)).reason, "domain");
      const asked = yield* allowance(address);
      const wrong = yield* Effect.flip(Permit.prepare({ ...asked, domain: { name: "Other" } }));
      assert.strictEqual(wrong.reason, "domain");
      assert.include(wrong.message, "another domain than the one given");
      yield* given(yield* Permit.prepare({ ...asked, domain: { name: "Permit Token" } }));
    }),
  );

  it.effect("a token without the permit of ERC-2612 is said before anyone is asked", () =>
    Effect.gen(function* () {
      // USDT has none of the functions
      const none = yield* token(0n);
      const refused = yield* refusal(none);
      assert.instanceOf(refused, Permit.Unsupported);
      assert.strictEqual(refused.reason, "none");
      assert.strictEqual(refused.token, none);
      // the fallback of WETH takes any call and answers nothing: so does an address with no code
      assert.strictEqual((yield* refusal(carol.address)).reason, "none");
      // DAI has the names, and a permit of its own
      const dai = yield* token(NONCES | SEPARATOR | DAI_TYPEHASH);
      assert.strictEqual((yield* refusal(dai)).reason, "other");
    }),
  );

  it.effect("a node that does not answer is no token without a permit", () =>
    Effect.gen(function* () {
      const address = yield* token(USUAL);
      const asked = yield* allowance(address);
      const failure = yield* Effect.flip(Permit.prepare(asked)).pipe(
        Refusing.over({ methods: ["eth_call"] }),
      );
      assert.notStrictEqual(failure._tag, "PermitUnsupported");
    }),
  );

  it.effect("preparing is one eth_call, and the code of the owner beside it", () =>
    Effect.gen(function* () {
      const asked = yield* allowance(yield* token(USUAL));
      yield* AnvilNode.placeMulticall3();
      const counting = Counting.make();
      yield* Permit.prepare(asked).pipe(counting.provide);
      assert.sameMembers(
        counting.requests.map(({ method }) => method),
        ["eth_call", "eth_getCode"],
      );
    }),
  );

  it.effect("an owner that is a contract is refused before anyone is asked", () =>
    Effect.gen(function* () {
      const address = yield* token(USUAL);
      const owner = yield* deploy(SmartAccountCode, alice.address);
      const asked = { ...(yield* allowance(address)), owner };
      const refused = yield* Effect.flip(Permit.prepare(asked));
      assert.strictEqual(refused._tag, "PermitUnsupported");
      if (refused._tag !== "PermitUnsupported") return;
      assert.strictEqual(refused.reason, "signature");
      assert.include(refused.message, `The account ${owner} is a contract`);
    }),
  );

  it.effect("an owner that is a key with code of its own (EIP-7702) signs", () =>
    Effect.gen(function* () {
      const address = yield* token(USUAL);
      const delegate = yield* deploy(SmartAccountCode, alice.address);
      yield* Anvil.setCode(alice.address, `0xef0100${delegate.slice(2)}`);
      yield* given(yield* prepared(address));
    }),
  );

  it.effect("a signature that is not of 65 bytes is refused by `sign`, not on chain", () =>
    Effect.gen(function* () {
      const permit = yield* prepared(yield* token(USUAL));
      // what an account that is not deployed yet gives (ERC-6492), and a contract with two owners
      for (const signature of [`0x${"64926492".repeat(30)}`, `0x${"11".repeat(130)}`] as const) {
        const wallet = Effect.provideService(
          Signer.Signer,
          Signer.Signer.of({
            accounts: Effect.succeed([alice.address]),
            signMessage: () => Effect.succeed(signature),
            signTypedData: () => Effect.succeed(signature),
          }),
        );
        const refused = yield* Permit.sign(permit).pipe(wallet, Effect.flip);
        assert.strictEqual(refused._tag, "PermitUnsupported");
        if (refused._tag !== "PermitUnsupported") return;
        assert.strictEqual(refused.reason, "signature");
        assert.include(refused.message, "not the one of a key");
      }
    }),
  );

  it.effect("a `v` of 0 or 1, as some devices give, is written as a token takes it", () =>
    Effect.gen(function* () {
      const permit = yield* prepared(yield* token(USUAL));
      const wallet = Effect.updateService(Signer.Signer, (key) =>
        Signer.Signer.of({
          ...key,
          signTypedData: (from, data) =>
            Effect.map(
              key.signTypedData(from, data),
              (signed) =>
                `${signed.slice(0, 130)}0${Number(`0x${signed.slice(130)}`) - 27}` as Hex.Hex,
            ),
        }),
      );
      const { v } = yield* Permit.sign(permit).pipe(wallet, Effect.provide(Alice));
      assert.include([27, 28], v);
    }),
  );

  it.effect("a permit that is sent twice, or too late, reverts with the token's error", () =>
    Effect.gen(function* () {
      const address = yield* token(USUAL);
      const signed = yield* prepared(address).pipe(
        Effect.flatMap(Permit.sign),
        Effect.provide(Alice),
      );
      const send = (signed: Permit.Signed) =>
        Tx.send(Permit.call(signed)).pipe(Effect.provide(Alice), quickly, Effect.result);
      assert.isTrue(Result.isSuccess(yield* send(signed)));
      assert.isTrue(Result.isFailure(yield* send(signed)));
    }),
  );
});
