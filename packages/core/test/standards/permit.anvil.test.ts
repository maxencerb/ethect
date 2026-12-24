import { assert } from "@effect/vitest";
import { Duration, Effect, Result } from "effect";
import {
  type Address,
  Call,
  Contract,
  Erc20,
  Erc2612,
  type Hex,
  Permit,
  Revert,
  Signer,
  Transport,
  Tx,
} from "../../src/index.ts";
import { Anvil } from "../../src/rpc.ts";
import { AnvilNode, TestWallet } from "../../src/testing.ts";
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
const OTHER_CONTRACT = 256n;
const OTHER_CHAIN = 512n;
const SALT_GETTER = 1024n;
const ASKS_CODE = 2048n;
const USUAL = NONCES | SEPARATOR | TYPEHASH;

/** The fields of its domain, as ERC-5267 writes them. */
const NAME = 1n;
const ALL = 15n;
const NO_VERSION = 13n;
const NAME_AND_CONTRACT = 9n;
const VERSION_AND_CONTRACT = 10n;
const NO_CONTRACT = 7n;
const SALTED = 31n;
const SALT = "0xa05e334153147e75f3f416139b5109d1179cb56fef6a4ecb4c4cbc92a7c37b70";

const token = (has: bigint, { fields = ALL, version = 1n } = {}) =>
  deploy(PermitTokenCode, has, fields, version);

const Token = Contract.extend(Erc20, Erc2612);

/** An allowance alice gives to carol, for an hour. */
const allowance = (token: Address.Address) => ({
  token,
  owner: alice.address,
  spender: carol.address,
  value: 25n,
  expiresIn: "1 hour" as const,
});

const prepared = (token: Address.Address) => Permit.prepare(allowance(token));

/** Why no permit can be prepared for a token. */
const refusal = (token: Address.Address) =>
  Effect.gen(function* () {
    const failure = yield* Effect.flip(Permit.prepare(allowance(token)));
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
    ["a domain with a salt", USUAL | DOMAIN, { fields: SALTED }, { version: "1", salt: SALT }],
    [
      "its version and its salt, as crvUSD",
      USUAL | VERSION | SALT_GETTER,
      { fields: SALTED, version: 6n },
      { version: "6", salt: SALT },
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
      const address = yield* token(NONCES | TYPEHASH | DOMAIN, { version: 4n });
      const permit = yield* prepared(address);
      assert.strictEqual(permit.domain.version, "4");
      yield* given(permit);
      // the word of the program comes before the token's
      const domain = { name: "Permit Token", chainId: ANVIL, verifyingContract: address };
      const said = yield* Permit.prepare({ ...allowance(address), domain });
      assert.deepStrictEqual(said.domain, domain);
    }),
  );

  it.effect("a domain it publishes has the fields it says, and no other", () =>
    Effect.gen(function* () {
      const has = NONCES | TYPEHASH | DOMAIN;
      const named = yield* token(has, { fields: NAME_AND_CONTRACT });
      const versioned = yield* token(has, { fields: VERSION_AND_CONTRACT });
      const first = yield* prepared(named);
      assert.deepStrictEqual(first.domain, { name: "Permit Token", verifyingContract: named });
      const second = yield* prepared(versioned);
      assert.deepStrictEqual(second.domain, { version: "1", verifyingContract: versioned });
      yield* Effect.forEach([first, second], given);
    }),
  );

  it.effect("a domain with an extension is not taken for one without", () =>
    Effect.gen(function* () {
      // the salt is in what it publishes, and nowhere else
      const address = yield* token(USUAL | DOMAIN | EXTENDED, { fields: SALTED });
      assert.strictEqual((yield* refusal(address)).reason, "domain");
    }),
  );

  it.effect.each([
    ["the domain of another token", OTHER_CONTRACT, {}],
    ["the domain of another chain", OTHER_CHAIN, {}],
    ["a domain that names no contract", 0n, { fields: NO_CONTRACT }],
  ] as const)("a token that publishes %s reaches no wallet", ([, lie, options]) =>
    Effect.gen(function* () {
      const wallet = yield* TestWallet.make({
        accounts: [alice.address],
        chains: [ANVIL, 8453],
      });
      // its own separator agrees with the lie, or it has none
      for (const separator of [SEPARATOR, 0n]) {
        const address = yield* token(NONCES | TYPEHASH | DOMAIN | separator | lie, options);
        const failure = yield* prepared(address).pipe(
          Effect.flatMap(Permit.sign),
          Effect.provide(Signer.wallet(wallet.provider)),
          Effect.flip,
        );
        assert.strictEqual(failure._tag, "PermitUnsupported");
        if (failure._tag !== "PermitUnsupported") return;
        assert.strictEqual(failure.reason, "domain");
      }
      assert.deepStrictEqual(yield* wallet.requests, []);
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
        const permit = yield* Permit.prepare({ ...allowance(address), domain });
        assert.deepStrictEqual(permit.domain, domain);
        yield* given(permit);
      }),
  );

  it.effect("a domain that is given is checked where the token has a separator", () =>
    Effect.gen(function* () {
      const address = yield* token(USUAL, { fields: NAME });
      // none of those that are tried has the name alone
      assert.strictEqual((yield* refusal(address)).reason, "domain");
      const asked = allowance(address);
      const wrong = yield* Effect.flip(Permit.prepare({ ...asked, domain: { name: "Other" } }));
      assert.instanceOf(wrong, Permit.Unsupported);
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
      // DAI has the names, and a permit of its own; on Polygon its nonces have another name
      for (const nonces of [NONCES, 0n]) {
        const dai = yield* token(nonces | SEPARATOR | DAI_TYPEHASH);
        assert.strictEqual((yield* refusal(dai)).reason, "other");
      }
      // AAVE has the permit, and its nonces under a name of its own
      const { reason, message } = yield* refusal(yield* token(SEPARATOR | TYPEHASH));
      assert.strictEqual(reason, "none");
      assert.include(message, "has no `nonces`, which is what `Permit` reads");
      // a token of votes has nonces and a domain, and no permit
      const votes = yield* refusal(yield* token(NONCES | DOMAIN));
      assert.strictEqual(votes.reason, "none");
      assert.include(votes.message, "no `DOMAIN_SEPARATOR`, and no `PERMIT_TYPEHASH`");
    }),
  );

  it.effect("a node that does not answer is no token without a permit", () =>
    Effect.gen(function* () {
      const address = yield* token(USUAL);
      const asked = allowance(address);
      const failure = yield* Effect.flip(Permit.prepare(asked)).pipe(
        Refusing.over({ methods: ["eth_call"] }),
      );
      assert.notStrictEqual(failure._tag, "PermitUnsupported");
    }),
  );

  it.effect("preparing is one eth_call, and the code of the owner beside it", () =>
    Effect.gen(function* () {
      const asked = allowance(yield* token(USUAL));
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
      const asked = { ...allowance(address), owner };
      const refused = yield* Effect.flip(Permit.prepare(asked));
      assert.strictEqual(refused._tag, "PermitUnsupported");
      if (refused._tag !== "PermitUnsupported") return;
      assert.strictEqual(refused.reason, "signature");
      assert.include(refused.message, `The account ${owner} is a contract`);
      // code that begins as a delegation, and is longer, is that of a contract
      const longer = yield* Permit.prepare({ ...asked, owner: alice.address }).pipe(
        Effect.updateService(Transport.Transport, (node) =>
          Transport.Transport.of({
            request: (method, params) =>
              method === "eth_getCode"
                ? Effect.succeed(`0xef0100${"11".repeat(21)}`)
                : node.request(method, params),
          }),
        ),
        Effect.flip,
      );
      assert.include(longer.message, `The account ${alice.address} is a contract`);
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

  it.effect("a token that asks the code of such a key, as USDC, is asked before `sign` ends", () =>
    Effect.gen(function* () {
      const address = yield* token(USUAL | ASKS_CODE);
      const delegate = yield* deploy(SmartAccountCode, alice.address);
      yield* Anvil.setCode(alice.address, `0xef0100${delegate.slice(2)}`);
      const permit = yield* prepared(address);
      // the account has the code, and nobody set it up: it knows no key
      const refused = yield* Permit.sign(permit).pipe(Effect.provide(Alice), Effect.flip);
      assert.strictEqual(refused._tag, "PermitUnsupported");
      if (refused._tag !== "PermitUnsupported") return;
      assert.strictEqual(refused.reason, "signature");
      assert.strictEqual(
        refused.message,
        `The token ${address} refuses the signature of ${alice.address}: EIP2612: invalid signature. Give the allowance with an approval, in a transaction`,
      );
      // once it knows its key, the same signature is good
      yield* Anvil.setStorageAt(
        alice.address,
        "0x0",
        `0x${alice.address.slice(2).padStart(64, "0")}`,
      );
      yield* given(permit);
    }),
  );

  it.effect("signing asks the token once, and sends nothing", () =>
    Effect.gen(function* () {
      const permit = yield* prepared(yield* token(USUAL));
      const counting = Counting.make();
      yield* Permit.sign(permit).pipe(Effect.provide(Alice), counting.provide);
      assert.deepStrictEqual(
        counting.requests.map(({ method }) => method),
        ["eth_call"],
      );
    }),
  );

  it.effect("a signature is given back when the node does not answer", () =>
    Effect.gen(function* () {
      const permit = yield* prepared(yield* token(USUAL));
      const signed = yield* Permit.sign(permit).pipe(
        Effect.provide(Alice),
        Refusing.over({ methods: ["eth_call"] }),
      );
      assert.deepStrictEqual(signed, yield* Permit.sign(permit).pipe(Effect.provide(Alice)));
    }),
  );

  it.effect(
    "a signature that is not the one of the permit is refused by `sign`, not on chain",
    () =>
      Effect.gen(function* () {
        const permit = yield* prepared(yield* token(USUAL));
        // what an account that is not deployed yet gives (ERC-6492), and a contract with two owners
        const other = yield* Signer.signTypedData(Permit.typedData({ ...permit, value: 1n })).pipe(
          Effect.provide(Alice),
        );
        for (const [signature, why] of [
          [`0x${"64926492".repeat(30)}`, "a signature of 120 bytes"],
          [`0x${"11".repeat(130)}`, "a signature of 130 bytes"],
          // 65 bytes, with a `v` no key gives
          [`0x${"11".repeat(65)}`, "a signature that is not the one of a key"],
          // 65 bytes nobody signed, and the signature of another permit: the token says so
          [`0x${"11".repeat(64)}1b`, "refuses the signature"],
          [other, "refuses the signature"],
        ] as const) {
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
          assert.include(refused.message, why);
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

  it.effect("`expiresIn` counts on the clock of the chain, in the same request", () =>
    Effect.gen(function* () {
      const address = yield* token(USUAL);
      yield* AnvilNode.placeMulticall3();
      // ten years ahead of this machine, whose clock says 1970 in a test
      yield* Anvil.increaseTime(10n * 365n * 86_400n);
      yield* Anvil.mine(1);
      const now = yield* Call.timestamp;
      const asked = allowance(address);
      const counting = Counting.make();
      const permit = yield* Permit.prepare(asked).pipe(counting.provide);
      assert.strictEqual(permit.deadline, now + 3600n);
      assert.sameMembers(
        counting.requests.map(({ method }) => method),
        ["eth_call", "eth_getCode"],
      );
      // what it gives is plain data: the end, and not how it was asked for
      assert.sameMembers(Object.keys(permit), [
        "token",
        "owner",
        "spender",
        "value",
        "deadline",
        "nonce",
        "domain",
      ]);
      const until = (expiresIn: Duration.Input) =>
        Effect.map(Permit.prepare({ ...asked, expiresIn }), ({ deadline }) => deadline);
      assert.strictEqual(yield* until("30 minutes"), now + 1800n);
      // a second that is begun counts, and a permit with no end has the last one there is
      assert.strictEqual(yield* until("1500 millis"), now + 2n);
      assert.strictEqual(yield* until(Duration.infinity), 2n ** 256n - 1n);
      yield* given(permit);
    }),
  );

  it.effect("an end that is over is refused before the user is asked, and says both times", () =>
    Effect.gen(function* () {
      const wallet = yield* TestWallet.make({ accounts: [alice.address], chains: [ANVIL] });
      const { expiresIn: _, ...asked } = allowance(yield* token(USUAL));
      yield* Anvil.setNextBlockTimestamp(2_000_000_000n);
      yield* Anvil.mine(1);
      const why = (until: Permit.Until) =>
        Permit.prepare({ ...asked, ...until }).pipe(
          Effect.flatMap(Permit.sign),
          Effect.provide(Signer.wallet(wallet.provider)),
          Effect.flip,
          Effect.map((failure) => {
            assert.instanceOf(failure, Permit.DeadlineError);
            assert.strictEqual(failure.reason, "past");
            return failure.message;
          }),
        );
      const now = "the time of the chain is 2000000000 (2033-05-18T03:33:20.000Z)";
      assert.strictEqual(
        yield* why({ deadline: 1_999_999_999n }),
        `The deadline 1999999999 (2033-05-18T03:33:19.000Z) is past: ${now}`,
      );
      // the transaction is in a later block than the one that was read
      assert.include(yield* why({ deadline: 2_000_000_000n }), "is past");
      // a duration, given as a time
      assert.strictEqual(
        yield* why({ deadline: 1800n }),
        `The deadline 1800 (1970-01-01T00:30:00.000Z) is past: ${now}. A deadline is a time, in seconds since 1970. For how long the permit is good, give expiresIn`,
      );
      // no date is that far from 1970
      assert.include(
        yield* why({ deadline: -(10n ** 30n) }),
        `The deadline -${10n ** 30n} is past`,
      );
      for (const expiresIn of ["0 seconds", "-1 minutes"] as const) {
        assert.include(yield* why({ expiresIn }), "is over before it is signed");
      }
      assert.deepStrictEqual(yield* wallet.requests, []);
      assert.strictEqual(
        (yield* Permit.prepare({ ...asked, deadline: 2_000_000_001n })).deadline,
        2_000_000_001n,
      );
    }),
  );

  it.effect(
    "a deadline in milliseconds is refused before the node is asked, a far one is not",
    () =>
      Effect.gen(function* () {
        const { expiresIn: _, ...asked } = allowance(yield* token(USUAL));
        const counting = Counting.make();
        const inMillis = 1_766_555_555_000n;
        const refused = yield* Permit.prepare({ ...asked, deadline: inMillis }).pipe(
          Effect.flip,
          counting.provide,
        );
        assert.instanceOf(refused, Permit.DeadlineError);
        assert.strictEqual(refused.reason, "milliseconds");
        assert.strictEqual(
          refused.message,
          `The deadline ${inMillis} is in milliseconds, and a token counts in seconds: this one would be good for thousands of years. Give expiresIn: "30 minutes", or divide it by 1000`,
        );
        assert.deepStrictEqual(counting.requests, []);
        // what is used for "no end": ten nines, and the largest uint40, uint48 and uint256
        const far = [9_999_999_999n, 2n ** 40n - 1n, 2n ** 48n - 1n, 2n ** 256n - 1n];
        for (const deadline of far) {
          assert.strictEqual((yield* Permit.prepare({ ...asked, deadline })).deadline, deadline);
        }
      }),
  );

  it.effect("with no time of the chain, `expiresIn` fails, and a deadline is taken as it is", () =>
    Effect.gen(function* () {
      const { expiresIn, ...asked } = allowance(yield* token(USUAL));
      const noClock = Effect.updateService(Call.Reader, ({ read, call }) =>
        Call.Reader.of({
          read,
          call: (request) =>
            request.state?._tag === "timestamp"
              ? Effect.fail(new Revert.Unknown({ selector: "0x", data: "0x" }))
              : call(request),
        }),
      );
      const failure = yield* Permit.prepare({ ...asked, expiresIn }).pipe(noClock, Effect.flip);
      assert.instanceOf(failure, Permit.DeadlineError);
      assert.strictEqual(failure.reason, "clock");
      assert.strictEqual(
        failure.message,
        "The time of the chain could not be read, and expiresIn counts from it. Try again, or give a deadline",
      );
      const { deadline } = yield* Permit.prepare({ ...asked, deadline: 5n }).pipe(noClock);
      assert.strictEqual(deadline, 5n);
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
