import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { encodeAbiParameters, encodeEventTopics, parseAbi, parseAbiParameters } from "viem";
import { base, optimism, unichain } from "../../src/chains.ts";
import { Address, Fn, type Hash, Hex, Abi } from "../../src/index.ts";
import { Deposit, Withdrawal } from "../../src/op-stack.ts";
import { deposited, type Log, portalLog, recorded } from "./deposits.ts";

const [, ether, token] = recorded as [any, (typeof recorded)[number], (typeof recorded)[number]];

const at = (digit: string) => Address.makeUnsafe(`0x${digit.repeat(40)}`);
const [alice, bob, here, there] = [at("a"), at("b"), at("1"), at("2")];

describe("Deposit.describe", () => {
  const events = parseAbi([
    "event ETHBridgeInitiated(address indexed from, address indexed to, uint256 amount, bytes extraData)",
  ]);
  /** What the bridge says of ether it takes, just before the portal has the deposit. */
  const ofBridge = (address: Address.Address, amount: bigint): Log => ({
    ...portalLog,
    address,
    topics: encodeEventTopics({ abi: events, args: { from: alice, to: bob } }) as never,
    data: encodeAbiParameters(parseAbiParameters("uint256, bytes"), [amount, "0x"]),
  });
  const { l1StandardBridge } = base.opStack;
  const message = deposited(here, there, { mint: 7n, data: "0xd764ad0b" });
  const sent = { _tag: "Message", from: here, to: there, value: 7n, data: "0xd764ad0b" };

  it("tells ether, and who it is for", () => {
    const owner = "0xe1c45449079a08840fc4647d243033e524bc44fd" as Address.Address;
    assert.deepStrictEqual(Deposit.describe(base, ether.receipt), [
      { _tag: "Ether", from: owner, to: owner, amount: 10n ** 15n },
    ]);
  });

  it("tells a token of the bridge: the one that leaves, the one that arrives, who and how much", () => {
    const owner = "0x81004f46e7fda526bd49529b544011dad06cfab9" as Address.Address;
    assert.deepStrictEqual(Deposit.describe(optimism, token.receipt), [
      {
        _tag: "Token",
        token: "0xf2051511b9b121394fa75b8f7d4e7424337af687" as Address.Address,
        remoteToken: "0x01b8b6384298d4848e3be63d4c9d17830eee488a" as Address.Address,
        from: owner,
        to: owner,
        amount: 0x1b4ac3a07671dc8000n,
      },
    ]);
  });

  it("tells ether that went over the bridge, and believes no other contract that says so", () => {
    const over = [ofBridge(l1StandardBridge, 7n), message];
    assert.deepStrictEqual(Deposit.describe(base, { logs: over }), [
      { _tag: "Ether", from: alice, to: bob, amount: 7n },
    ]);
    const forged = [ofBridge(here, 7n), message];
    assert.deepStrictEqual(Deposit.describe(base, { logs: forged }), [sent] as never);
  });

  it("takes each word of the bridge for the deposit after it, and for that one alone", () => {
    const logs = [message, ofBridge(l1StandardBridge, 7n), message, message].map(
      (log, logIndex) => ({ ...log, logIndex }),
    );
    const moved = Deposit.describe(base, { logs });
    assert.deepStrictEqual(
      moved.map(({ _tag }) => _tag),
      ["Message", "Ether", "Message"],
    );
    assert.lengthOf(Deposit.of(base, { ...ether.receipt, logs }).hashes, moved.length);
  });

  it("tells the ether that crosses, and not what a deposit only says it sends", () => {
    const logs = [
      deposited(alice, bob, { value: 10n ** 20n }),
      deposited(alice, bob, { mint: 5n, value: 0n }),
      deposited(alice, bob, { mint: 3n, isCreation: true, data: "0x6001" }),
    ];
    assert.deepStrictEqual(Deposit.describe(base, { logs }), [
      { _tag: "Message", from: alice, to: bob, value: 0n, data: "0x" },
      { _tag: "Message", from: alice, to: bob, value: 5n, data: "0x" },
      { _tag: "Message", from: alice, value: 3n, data: "0x6001" },
    ]);
  });

  it("tells nothing of a receipt with no deposit to the chain, nor of a version it does not know", () => {
    const [event, from, to] = message.topics;
    const topics = [event, from, to, Hex.padStart("0x1", 32)] as Log["topics"];
    assert.deepStrictEqual(Deposit.describe(base, { logs: [{ ...message, topics }] }), []);
    assert.deepStrictEqual(Deposit.describe(unichain, token.receipt), []);
  });
});

describe("Withdrawal.describe", () => {
  const Messages = Abi.parse([
    "function relayMessage(uint256 nonce, address sender, address target, uint256 value, uint256 minGasLimit, bytes message) payable",
    "function finalizeBridgeERC20(address localToken, address remoteToken, address from, address to, uint256 amount, bytes extraData)",
    "function finalizeBridgeETH(address from, address to, uint256 amount, bytes extraData) payable",
  ]);
  const messenger = "0x4200000000000000000000000000000000000007" as Address.Address;
  const bridge = "0x4200000000000000000000000000000000000010" as Address.Address;
  const withdrawal = (
    sender: Address.Address,
    data: Hex.Hex,
    value = 0n,
  ): Withdrawal.Withdrawal => ({
    chainId: 8453,
    sourceId: 1,
    portal: base.opStack.portal,
    transactionHash: `0x${"aa".repeat(32)}` as Hash.Hash,
    blockNumber: 1n,
    timestamp: 1n,
    nonce: 1n,
    sender,
    target: there,
    value,
    gasLimit: 100_000n,
    data,
    hash: `0x${"bb".repeat(32)}` as Hash.Hash,
  });
  /** A message of the L2 to the L1, by the messenger. */
  const relayed = (sender: Address.Address, value: bigint, message: Hex.Hex) =>
    Fn.encodeCall(Messages.relayMessage(1n, sender, here, value, 0n, message));
  const released = Fn.encodeCall(Messages.finalizeBridgeERC20(there, here, alice, bob, 5n, "0x"));

  it.effect("tells a token: the one of the L2 leaves, the one of the L1 arrives", () =>
    Effect.gen(function* () {
      const data = yield* relayed(bridge, 0n, yield* released);
      assert.deepStrictEqual(Withdrawal.describe(withdrawal(messenger, data)), {
        _tag: "Token",
        token: here,
        remoteToken: there,
        from: alice,
        to: bob,
        amount: 5n,
      });
    }),
  );

  it.effect("tells ether, sent at once or over the bridge", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(Withdrawal.describe(withdrawal(alice, "0x", 5n)), {
        _tag: "Ether",
        from: alice,
        to: there,
        amount: 5n,
      });
      const given = yield* Fn.encodeCall(Messages.finalizeBridgeETH(alice, bob, 5n, "0x"));
      const data = yield* relayed(bridge, 5n, given);
      assert.deepStrictEqual(Withdrawal.describe(withdrawal(messenger, data, 5n)), {
        _tag: "Ether",
        from: alice,
        to: bob,
        amount: 5n,
      });
    }),
  );

  it.effect("tells a message, with who wrote it when it went through the messenger", () =>
    Effect.gen(function* () {
      const plain = Withdrawal.describe(withdrawal(alice, "0x1234", 5n));
      assert.deepStrictEqual(plain, {
        _tag: "Message",
        from: alice,
        to: there,
        value: 5n,
        data: "0x1234",
      });
      // one that moves nothing at all is no ether
      const empty = Withdrawal.describe(withdrawal(alice, "0x"));
      assert.include(empty, { _tag: "Message", value: 0n, data: "0x" });
      const data = yield* relayed(alice, 5n, "0x1234");
      assert.deepStrictEqual(Withdrawal.describe(withdrawal(messenger, data, 5n)), {
        ...plain,
        to: here,
      } as never);
    }),
  );

  it.effect("believes no token that somebody else than the bridge says it releases", () =>
    Effect.gen(function* () {
      const token = yield* released;
      // by the messenger, from an account that is no bridge
      const written = Withdrawal.describe(withdrawal(messenger, yield* relayed(alice, 0n, token)));
      assert.include(written, { _tag: "Message", from: alice, data: token });
      // and past the messenger, with the bytes the messenger would have written
      const data = yield* relayed(bridge, 0n, token);
      assert.include(Withdrawal.describe(withdrawal(alice, data)), {
        _tag: "Message",
        from: alice,
        data,
      });
    }),
  );
});
