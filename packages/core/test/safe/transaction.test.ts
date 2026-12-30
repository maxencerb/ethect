import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Option } from "effect";
import { encodeFunctionData, encodePacked, concat, parseAbi, size } from "viem";
import {
  Abi,
  Address,
  type _,
  Call,
  Contract,
  Erc20,
  Fn,
  type Hex,
  Transport,
  type Tx,
} from "../../src/index.ts";
import { Safe } from "../../src/safe.ts";
import { multiSend, multiSendCallOnly } from "../../src/safe/deployments.ts";
import { make } from "../../src/safe/transaction.ts";
import { type Account, alice, bob, carol, nobody, Probe } from "./owners.ts";

const safe = `0x${"5a".repeat(20)}` as Address.Address;
const token = `0x${"70".repeat(20)}` as Address.Address;
const zero = `0x${"00".repeat(20)}` as Address.Address;
const abi = parseAbi([
  "function multiSend(bytes transactions)",
  "function transfer(address to, uint256 value)",
  "function removeOwner(address prevOwner, address owner, uint256 threshold)",
]);

/** A transaction as another tool made it: its bytes are written by viem. */
const made = Effect.fnUntraced(function* (
  fields: Partial<Safe.Fields>,
  owners: ReadonlyArray<Account> = [],
) {
  const all: Safe.Fields = {
    to: nobody,
    value: 0n,
    data: "0x",
    operation: "call",
    safeTxGas: 0n,
    baseGas: 0n,
    gasPrice: 0n,
    gasToken: zero,
    refundReceiver: zero,
    nonce: 0,
    ...fields,
  };
  const of = { safe, chainId: 1, fields: all };
  const confirmations = yield* Effect.forEach(owners, ({ address, viem }) =>
    Effect.map(
      Effect.promise(() => viem.signTypedData(Safe.typedData(of) as never) as Promise<Hex.Hex>),
      (signature) => ({ owner: address, signature }),
    ),
  );
  return yield* Safe.fromJson(
    JSON.stringify({
      ...of,
      safeTxHash: yield* Safe.hash(of),
      fields: Object.fromEntries(
        Object.entries(all).map(([key, value]) => [
          key,
          typeof value === "bigint" ? `0x${value.toString(16)}` : value,
        ]),
      ),
      confirmations,
      since: { block: "0x10", nonce: 0 },
    }),
  );
});

interface Inner {
  readonly operation?: 0 | 1;
  readonly to: Address.Address;
  readonly value?: bigint;
  readonly data?: Hex.Hex;
}

/** The calldata of a batch, as viem writes it. */
const batch = (...calls: ReadonlyArray<Inner>) =>
  encodeFunctionData({
    abi,
    functionName: "multiSend",
    args: [
      concat(
        calls.map(({ operation = 0, to, value = 0n, data = "0x" }) =>
          encodePacked(
            ["uint8", "address", "uint256", "uint256", "bytes"],
            [operation, to, value, BigInt(size(data)), data],
          ),
        ),
      ),
    ],
  });
const transfer = (to: Address.Address, value: bigint) =>
  encodeFunctionData({ abi, functionName: "transfer", args: [to, value] });

const only = multiSendCallOnly["1.4.1"][0]!;
const any = multiSend["1.5.0"][0]!;

describe("the calls of a transaction", () => {
  it.effect("are those of the batch it runs", () =>
    Effect.gen(function* () {
      const data = batch({ to: token, data: transfer(nobody, 5n) }, { to: nobody, value: 7n });
      const every = [...Object.values(multiSendCallOnly), ...Object.values(multiSend)].flat();
      expect(every).toHaveLength(8);
      for (const to of every) {
        const { calls } = yield* made({ to, data, operation: "delegatecall" });
        expect(calls).toEqual([
          { to: token, value: 0n, data: transfer(nobody, 5n), operation: "call" },
          { to: nobody, value: 7n, data: "0x", operation: "call" },
        ]);
      }
      // from 1.5.0, the address zero in a batch is the Safe
      const toZero = batch({ to: zero, value: 1n });
      const fifth = yield* made({ to: any, data: toZero, operation: "delegatecall" });
      expect(fifth.calls).toMatchObject([{ to: safe }]);
      const fourth = yield* made({ to: only, data: toZero, operation: "delegatecall" });
      expect(fourth.calls).toMatchObject([{ to: zero }]);
    }),
  );

  it.effect("say that code is run as the Safe", () =>
    Effect.gen(function* () {
      const inside = batch({ operation: 1, to: nobody, data: "0x1234" }, { to: nobody });
      const { calls } = yield* made({ to: any, data: inside, operation: "delegatecall" });
      expect(calls).toMatchObject([{ operation: "delegatecall" }, { operation: "call" }]);
    }),
  );

  it.effect("are one call when they are not what a contract of Safe would run", () =>
    Effect.gen(function* () {
      const data = batch({ to: nobody, value: 7n });
      const whole: ReadonlyArray<Partial<Safe.Fields>> = [
        // a contract of somebody else, whatever its data looks like
        { to: nobody, data, operation: "delegatecall" },
        // a call: the contract runs them as itself
        { to: only, data, operation: "call" },
        // what this contract refuses to run
        { to: only, data: batch({ operation: 1, to: nobody }), operation: "delegatecall" },
        // bytes that another reader would read otherwise
        { to: only, data: `${data}00`, operation: "delegatecall" },
        { to: only, data: data.slice(0, -64) as Hex.Hex, operation: "delegatecall" },
        {
          to: only,
          data: `${data.slice(0, -2)}01` as Hex.Hex,
          operation: "delegatecall",
        },
        { to: only, data: "0x8d80ff0a", operation: "delegatecall" },
        { to: only, data: "0x", operation: "delegatecall" },
      ];
      for (const fields of whole) {
        const { calls } = yield* made(fields);
        const { to, data = "0x", operation } = fields;
        expect(calls).toEqual([{ to, value: 0n, data, operation }]);
      }
    }),
  );
});

describe("several calls of a program", () => {
  const standing = { version: "1.4.1", owners: [], threshold: 1, nonce: 0, block: 1n };
  /** A chain that has the contracts of Safe. */
  const node = Layer.succeed(Transport.Transport)({
    request: (method) => Effect.succeed(method === "eth_chainId" ? "0x1" : "0xfe"),
  });
  const pay = { to: nobody, value: 7n, data: "0x" as Hex.Hex };

  it.effect("are refused when a word would say something else than one of them", () =>
    Effect.gen(function* () {
      const wrong: ReadonlyArray<readonly [Partial<Call.Encoded>, string]> = [
        [{ value: 2n ** 256n + 1n }, "wei, which is no uint256"],
        [{ value: -1n }, "sends -1 wei, which is no uint256"],
        [{ to: `${nobody}00` as Address.Address }, "which is no address"],
        [{ to: "0x12" as Address.Address }, "is to 0x12, which is no address"],
        [{ data: "0x123" }, "has data that is not whole bytes of hex"],
      ];
      for (const [fields, message] of wrong) {
        const refused = yield* Effect.flip(
          make(safe, [pay, { ...pay, ...fields }], { standing, nonce: 0 }),
        );
        expect(refused).toMatchObject({ _tag: "SafeError", reason: { _tag: "Unreadable" } });
        expect(refused.message).toContain("calls[1]");
        expect(refused.message).toContain(message);
      }
      // the most there is
      const most = { ...pay, value: 2n ** 256n - 1n };
      const { calls } = yield* make(safe, [pay, most], { standing, nonce: 0 });
      expect(calls.map(({ value }) => value)).toEqual([7n, 2n ** 256n - 1n]);
    }).pipe(Effect.provide(node)),
  );
});

describe("Safe.describe", () => {
  it.effect("names what is called, of the contracts it is given and of the Safe", () =>
    Effect.gen(function* () {
      const remove = encodeFunctionData({
        abi,
        functionName: "removeOwner",
        args: [bob.address, alice.address, 2n],
      });
      const transaction = yield* made({
        to: only,
        operation: "delegatecall",
        data: batch(
          { to: token, data: transfer(nobody, 5n) },
          { to: safe, data: remove },
          { to: nobody, data: transfer(nobody, 5n) },
          { to: nobody, value: 3n },
        ),
      });
      const described = Safe.describe(transaction, [Erc20(token)]);
      const [ofToken, ofSafe, ofNobody, plain] = transaction.calls;
      const at = Address.checksum;
      expect(described).toEqual([
        {
          ...ofToken,
          _tag: "Call",
          text: `transfer(${at(nobody)}, 5) on ${at(token)}`,
          name: "transfer",
          args: [nobody, 5n],
        },
        {
          ...ofSafe,
          _tag: "Call",
          text: `removeOwner(${at(bob.address)}, ${at(alice.address)}, 2) on ${at(safe)}`,
          name: "removeOwner",
          args: [bob.address, alice.address, 2n],
        },
        // the same bytes, at an address the program does not know
        {
          ...ofNobody,
          _tag: "Call",
          text: `UNKNOWN call to ${at(nobody)}. Its data: ${transfer(nobody, 5n)}`,
        },
        { ...plain, _tag: "Call", text: `0.000000000000000003 ether to ${at(nobody)}` },
      ]);
      expect(Safe.describe(transaction).map((one) => "name" in one && one.name)).toEqual([
        false,
        "removeOwner",
        false,
        false,
      ]);
      // its types follow the contracts
      const [first] = described;
      if (first?._tag === "Call" && first.name === "transfer") {
        const [to, value]: readonly [Address.Address, bigint] = first.args;
        expect([to, value]).toEqual([nobody, 5n]);
      }
    }),
  );

  it.effect("says that an empty call of the Safe to itself cancels", () =>
    Effect.gen(function* () {
      const paid = yield* made({ to: nobody, value: 3n, nonce: 41 });
      const [only, ...more] = Safe.describe(yield* Safe.rejection(paid));
      expect(only!.text).toBe(
        "Cancels what else has the number 41: an empty call of the Safe to itself",
      );
      expect(more).toEqual([]);
      const elsewhere = Safe.describe(yield* made({ to: nobody }));
      expect(elsewhere[0]!.text).toBe(`An empty call to ${Address.checksum(nobody)}`);
    }),
  );

  it.effect("names nothing that is not exactly what the function writes", () =>
    Effect.gen(function* () {
      const data = transfer(nobody, 5n);
      const dirty = `${data.slice(0, 10)}ff${data.slice(12)}` as Hex.Hex;
      const calls: ReadonlyArray<Partial<Safe.Fields>> = [
        // more bytes after the arguments, a dirty address, too few, a selector alone
        { data: `${data}00` },
        { data: dirty },
        { data: data.slice(0, -64) as Hex.Hex },
        { data: data.slice(0, 10) as Hex.Hex },
        // the code of the token, run as the Safe
        { data, operation: "delegatecall" },
      ];
      for (const fields of calls) {
        const transaction = yield* made({ to: token, ...fields });
        const [only, ...more] = Safe.describe(transaction, [Erc20(token)]);
        expect(only).toMatchObject(transaction.calls[0]!);
        expect(only).not.toHaveProperty("name");
        expect(only!.text).toContain(transaction.calls[0]!.data);
        expect(more).toEqual([]);
      }
      expect(Safe.describe(yield* made({ to: token, data }), [Probe(token)])).toHaveLength(1);
    }),
  );

  it.effect("says that the code of another contract runs as the Safe", () =>
    Effect.gen(function* () {
      const fields = { to: token, data: transfer(nobody, 5n), operation: "delegatecall" } as const;
      const inside = batch({ operation: 1, to: token, data: fields.data }, { to: nobody });
      for (const given of [fields, { to: any, data: inside, operation: "delegatecall" } as const]) {
        const [first] = Safe.describe(yield* made(given), [Erc20(token)]);
        expect(first).toMatchObject({ ...fields, _tag: "Delegatecall" });
        expect(first!.text).toBe(
          `DANGER: the code of ${Address.checksum(token)} runs as the Safe itself, and can take all it has. Its data: ${fields.data}`,
        );
      }
    }),
  );

  it.effect("says what the Safe pays beside its calls, in the last entry", () =>
    Effect.gen(function* () {
      const asked = Effect.fnUntraced(function* (fields: Partial<Safe.Fields>) {
        const [, ...others] = Safe.describe(yield* made(fields));
        return others;
      });
      // nobody is paid without a price for the gas
      expect(yield* asked({ baseGas: 9n, gasToken: token, refundReceiver: nobody })).toEqual([]);
      expect(
        yield* asked({
          gasPrice: 2n,
          baseGas: 500_000_000n,
          safeTxGas: 60_000n,
          gasToken: token,
          refundReceiver: bob.address,
        }),
      ).toEqual([
        {
          _tag: "Refund",
          text: `REFUND: the Safe also pays ${Address.checksum(bob.address)}, up to 1000620000 units of the token ${Address.checksum(token)}`,
          atMost: 1_000_620_000n,
          token,
          to: bob.address,
        },
      ]);
      expect(yield* asked({ gasPrice: 10n ** 12n })).toEqual([
        {
          _tag: "Refund",
          text: "REFUND: the Safe also pays whoever executes this, up to 0.25 ether",
          atMost: 25n * 10n ** 16n,
        },
      ]);
    }),
  );

  it.effect("says an amount of a token it was told of, after its units", () =>
    Effect.gen(function* () {
      const at = Address.checksum;
      const tokens = [{ address: token, symbol: "USDC", decimals: 6 }];
      const said = Effect.fnUntraced(function* (data: Hex.Hex, given = tokens, to = token) {
        const contracts = [Erc20(token), Erc20(nobody)];
        return Safe.describe(yield* made({ to, data }), contracts, { tokens: given })[0]!.text;
      });
      const paid = transfer(nobody, 1_500_500_000n);
      expect(yield* said(paid)).toBe(
        `transfer(${at(nobody)}, 1500500000 = 1500.5 USDC) on ${at(token)}`,
      );
      // another token has no name, whatever its call looks like
      expect(yield* said(paid, tokens, nobody)).toBe(
        `transfer(${at(nobody)}, 1500500000) on ${at(nobody)}`,
      );
      const { data: from } = yield* Call.encode(Erc20(token).transferFrom(bob.address, nobody, 1n));
      expect(yield* said(from)).toContain(`${at(nobody)}, 1 = 0.000001 USDC) on`);
      const most = 2n ** 256n - 1n;
      const { data: all } = yield* Call.encode(Erc20(token).approve(nobody, most));
      expect(yield* said(all)).toContain(`, ${most} = unlimited USDC) on`);
      expect(yield* said(transfer(nobody, most))).not.toContain("unlimited");
      // a symbol that would say something else stays between quotes, and no decimals say nothing
      const [usdc] = tokens;
      expect(yield* said(paid, [{ ...usdc!, symbol: "USDC) on 0x1\n" }])).toContain(
        '= 1500.5 "USDC) on 0x1\\n") on',
      );
      expect(yield* said(paid, [{ ...usdc!, decimals: -1 }])).toContain(", 1500500000) on");
      const refund = { gasPrice: 2n, baseGas: 500_000_000n, gasToken: token };
      const last = Safe.describe(yield* made(refund), [], { tokens }).at(-1)!;
      expect(last.text).toContain(`up to 1000500000 units of the token ${at(token)} = 1000.5 USDC`);
    }),
  );

  it.effect("says no amount for a number of a token that is none", () =>
    Effect.gen(function* () {
      const Vesting = Contract.make({
        release: Fn.nonpayable<[to: _, time: _]>()("release", {
          inputs: [Abi.address, Abi.uint256],
        }),
      });
      const { data } = yield* Call.encode(Vesting(token).release(nobody, 1_800_000_000n));
      const tokens = [{ address: token, symbol: "USDC", decimals: 6 }];
      const of = yield* made({ to: token, data });
      expect(Safe.describe(of, [Vesting(token)], { tokens })[0]!.text).toBe(
        `release(${Address.checksum(nobody)}, 1800000000) on ${Address.checksum(token)}`,
      );
    }),
  );

  it.effect("keeps a text of somebody else between its quotes, on its line", () =>
    Effect.gen(function* () {
      const Log = Contract.make({
        note: Fn.nonpayable<[text: _, all: _]>()("note", {
          inputs: [Abi.string, Abi.array(Abi.struct({ of: Abi.address, sum: Abi.uint256 }))],
        }),
      });
      // a second line that says something else, and a mark that turns the text around it
      const text = `rent"\n1 ether to me${String.fromCodePoint(0x202e)}`;
      const all = [{ of: nobody, sum: 3n }];
      const { data } = yield* Call.encode(Log(token).note(text, all));
      const [{ text: line } = { text: "" }] = Safe.describe(
        yield* made({ to: token, data, value: 1_500_000_000_000_000_000n }),
        [Log(token)],
      );
      expect(line).toBe(
        `note("rent\\"\\n1 ether to me<U+202E>", [{ of: ${Address.checksum(nobody)}, sum: 3 }]) on ${Address.checksum(token)}, with 1.5 ether`,
      );
    }),
  );
});

describe("Safe.toJson and Safe.fromJson", () => {
  it.effect("pass a transaction and its signatures on", () =>
    Effect.gen(function* () {
      const transaction: Safe.Transaction = {
        ...(yield* made({ to: only, data: batch({ to: nobody }), operation: "delegatecall" }, [
          alice,
          bob,
        ])),
        note: "Rent",
        origin: { name: "Test dapp" },
      };
      expect(yield* Safe.fromJson(Safe.toJson(transaction))).toEqual(transaction);
      const contract = { owner: nobody, signature: "0xc0" as Hex.Hex, contract: true };
      const more = { ...transaction, confirmations: [...transaction.confirmations, contract] };
      expect(yield* Safe.fromJson(Safe.toJson(more))).toEqual(more);
    }),
  );

  it.effect("refuse a text that was changed on its way", () =>
    Effect.gen(function* () {
      const text = Safe.toJson(yield* made({ value: 5n }, [alice]));
      const other = Safe.toJson(yield* made({ value: 5n, nonce: 1 }, [alice]));
      const signatureOf = (from: string) => JSON.parse(from).confirmations[0].signature as string;
      const changed = [
        ["Mismatch", text.replace('"value":"0x5"', '"value":"0x6"')],
        ["Mismatch", text.replace('"chainId":1', '"chainId":10')],
        ["Mismatch", text.replace('"nonce":0', '"nonce":1')],
        ["Signature", text.replace(signatureOf(text), signatureOf(other))],
        ["Unreadable", text.replace('"nonce":0', '"nonce":-1')],
        ["Unreadable", text.slice(0, -1)],
        ["Unreadable", "{}"],
        ["Unreadable", ""],
      ] as const;
      for (const [reason, given] of changed) {
        expect(given).not.toBe(text);
        expect(yield* Effect.flip(Safe.fromJson(given))).toMatchObject({
          _tag: "SafeError",
          reason: { _tag: reason },
        });
      }
      // what is no transaction is written all the same, and refused when it is read
      const never = { ...(yield* made({})), chainId: 0.5 };
      expect(yield* Effect.flip(Safe.fromJson(Safe.toJson(never)))).toMatchObject({
        reason: { _tag: "Unreadable" },
      });
    }),
  );
});

describe("Safe.predict", () => {
  // what `getAddress` of @safe-global/protocol-kit 9.0.0 gives for the same setups, asked of it over
  // the contracts of both versions with the code that `Safe.deploy` has a new Safe run (SafeToL2Setup)
  const [first, second, third] = [alice, bob, carol].map(({ address }) => address) as [
    Address.Address,
    Address.Address,
    Address.Address,
  ];
  const salt = 123456789012345678901234567890n;
  it.effect.each([
    ["1.4.1", [first], 1, 0n, "0xeC1375F292583c77d7B38105c7F1Df19219bbFA7"],
    ["1.4.1", [first, second], 2, 7n, "0xAec837eaef269Ef9C2cAD826317F9D390f0Fd9cb"],
    ["1.4.1", [third, first, second], 2, salt, "0xDC8913722EfFa385b572bE8dF88CA3B73ba2f244"],
    ["1.5.0", [first], 1, 0n, "0xE7BD7Dd3855acBFccf81720B5a788a5e5AEF5A09"],
    ["1.5.0", [first, second], 2, 7n, "0x2ef9fAc6a1339c7FCa69B6078AaDEA8455B012FA"],
    ["1.5.0", [third, first, second], 2, salt, "0x63bc87F991F0A59244430bBD4c52e6aa68E8C3c8"],
  ] as const)(
    "is the address of Safe's own tools: %s, %s",
    ([version, owners, threshold, salt, at]) =>
      Effect.gen(function* () {
        const address = yield* Safe.predict({ version, owners, threshold, salt });
        expect(Address.checksum(address)).toBe(at);
      }),
  );

  it.effect("stays where it is for a setup that leaves the rest to its defaults", () =>
    Effect.gen(function* () {
      // money may wait at this address: another default would give another one
      const address = yield* Safe.predict({ owners: [first], threshold: 1 });
      expect(Address.checksum(address)).toBe("0xeC1375F292583c77d7B38105c7F1Df19219bbFA7");
    }),
  );
});

describe("Safe.pack", () => {
  const key = (owner: Address.Address, v = "1b") => ({
    owner,
    signature: `0x${"11".repeat(64)}${v}` as Hex.Hex,
  });

  it.effect("writes the owners in the order of their addresses", () =>
    Effect.gen(function* () {
      const low = `0x${"01".repeat(20)}` as Address.Address;
      const high = `0x${"f1".repeat(20)}` as Address.Address;
      const contract = { owner: nobody, signature: "0xabcd" as Hex.Hex, contract: true };
      const packed = yield* Safe.pack([key(high, "1f"), contract, key(low)]);
      const word = (value: number) => value.toString(16).padStart(64, "0");
      expect(packed).toBe(
        `0x${"11".repeat(64)}1b${nobody.slice(2).padStart(64, "0")}${word(195)}00${"11".repeat(64)}1f${word(2)}abcd`,
      );
      expect(yield* Safe.pack([])).toBe("0x");
    }),
  );

  it.effect("refuses an owner twice, and what is no signature of a key", () =>
    Effect.gen(function* () {
      const wrong = [
        [key(nobody), key(nobody)],
        [{ owner: nobody, signature: "0xabcd" as Hex.Hex }],
        [key(nobody, "00")],
        [key(nobody, "01")],
      ];
      for (const confirmations of wrong) {
        expect(yield* Effect.flip(Safe.pack(confirmations))).toMatchObject({
          _tag: "SafeError",
          reason: { _tag: "Signature" },
        });
      }
    }),
  );
});

describe("a new Safe", () => {
  it.effect("is refused when no contract would take its setup", () =>
    Effect.gen(function* () {
      const { address } = alice;
      const wrong: ReadonlyArray<Safe.Setup> = [
        { owners: [], threshold: 1 },
        { owners: [address], threshold: 0 },
        { owners: [address], threshold: 2 },
        { owners: [address], threshold: 0.5 },
        { owners: [address, address], threshold: 1 },
        { owners: [address, zero], threshold: 1 },
        { owners: [`0x${"0".repeat(39)}1` as Address.Address], threshold: 1 },
        { owners: [address], threshold: 1, salt: -1n },
        { owners: [address], threshold: 1, salt: 2n ** 256n },
        { owners: [address], threshold: 1, version: "1.3.0" as never },
        { owners: ["0x12" as Address.Address], threshold: 1 },
        { owners: [address], threshold: 1, init: { to: nobody, data: "0xabc" } },
      ];
      for (const setup of wrong) {
        for (const refused of [Safe.predict(setup), Safe.deploy(setup)]) {
          expect(yield* Effect.flip(refused as Effect.Effect<unknown, unknown>)).toMatchObject({
            _tag: "SafeError",
            reason: { _tag: "Setup" },
          });
        }
      }
    }),
  );
});

describe("Safe.submitted", () => {
  const handle = (id: string, kind = "safe"): Tx.Pending => ({
    _tag: "Handle",
    kind,
    id,
    from: safe,
    chainId: 1,
  });
  const hash = `0x${"9f".repeat(32)}`;

  it("reads the handle of a Safe, and none of another", () => {
    expect(Option.getOrThrow(Safe.submitted(handle(`${hash}.42.21500000-40`)))).toEqual({
      safe,
      chainId: 1,
      safeTxHash: hash,
      nonce: 42,
      since: { block: 21500000n, nonce: 40 },
    });
    const sent = Safe.submitted(handle(`${hash}.42.1-0.${alice.address}:${hash}`));
    expect(Option.getOrThrow(sent).execution).toEqual({
      _tag: "Transactions",
      hashes: [hash],
      from: alice.address,
      chainId: 1,
    });
    expect(Option.getOrThrow(sent).signedBy).toBeUndefined();
    const signed = Safe.submitted(handle(`${hash}.42.1-0.${bob.address}.${alice.address}:${hash}`));
    expect(Option.getOrThrow(signed)).toMatchObject({
      signedBy: bob.address,
      execution: { hashes: [hash], from: alice.address },
    });
    const batch = Safe.submitted(handle(`${hash}.42.1-0.${alice.address}:eip5792:a.b:c`));
    expect(Option.getOrThrow(batch).execution).toEqual({
      _tag: "Handle",
      kind: "eip5792",
      id: "a.b:c",
      from: alice.address,
      chainId: 1,
    });
    const none = [
      handle(`${hash}.42.1-0`, "eip5792"),
      handle(hash),
      handle(`${hash}.42`),
      handle(`${hash}.-1.1-0`),
      handle(`${hash}.42.1-0.nobody:${hash}`),
      handle(`${hash}.42.1-0.${bob.address}`),
      { _tag: "Transactions", hashes: [hash as Hex.Hex], from: safe, chainId: 1 } as const,
    ];
    for (const pending of none) expect(Option.isNone(Safe.submitted(pending))).toBe(true);
  });
});
