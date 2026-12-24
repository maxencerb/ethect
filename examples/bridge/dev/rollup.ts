import { Effect } from "effect";
import { Abi, Address, Call, Ev, Hash, Hex, Transport } from "@ethect/core";
import { OptimismPortal } from "@ethect/core/op-stack";
import { Anvil, Eth } from "@ethect/core/rpc";
import * as DisputeGame from "../contracts/bytecode/DisputeGame.ts";
import { ethereum, l2 } from "../src/chains.ts";
import { rlp } from "./rlp.ts";

// What the two local chains lack: who carries deposits to the L2, who claims its state on Ethereum
// and settles the claims, and the clock.

const portal = OptimismPortal(l2.opStack.portal);
const MESSAGE_PASSER = Address.makeUnsafe("0x4200000000000000000000000000000000000016");
const Registry = Abi.parse(["function respectedGameType() view returns (uint32)"]);
const Factory = Abi.parse([
  "function setImplementation(uint32 gameType, address implementation, bytes args)",
  "function create(uint32 gameType, bytes32 rootClaim, bytes extraData) payable returns (address)",
  "event DisputeGameCreated(address indexed game, uint32 indexed gameType, bytes32 indexed rootClaim)",
]);
const Game = Abi.fromJson(DisputeGame.abi);
const Config = Abi.parse([
  "function guardian() view returns (address)",
  "function superchainConfig() view returns (address)",
  "function pause(address identifier)",
  "function unpause(address identifier)",
]);

/** An account that nobody else uses: the first ones of anvil are in the wallets of the page. */
const PROPOSER = Address.makeUnsafe("0x00000000000000000000000000000000000c1a13");

/** Sends as any account: the nodes ask for no signature. Fails when the call reverts. */
const as = (from: Address.Address, call: Call.Call<unknown, unknown>) =>
  Effect.gen(function* () {
    yield* Anvil.setBalance(from, 10n ** 18n);
    const { to, data } = yield* Call.encode(call);
    const hash = yield* Eth.sendTransaction({ from, to: to!, data, gas: 5_000_000n });
    yield* Anvil.mine(); // at once, on a chain that has a block every two seconds too
    const receipt = (yield* Eth.getTransactionReceipt(hash))!;
    if (receipt.status !== "success") return yield* Effect.die(`${to} refused ${data}`);
    return receipt;
  });

const slice = (hex: Hex.Hex, from: number, to?: number) =>
  `0x${hex.slice(2 + 2 * from, to && 2 + 2 * to)}` as Hex.Hex;
const word = (value: bigint | number) => `0x${value.toString(16).padStart(64, "0")}` as Hex.Hex;
const keccak = (...parts: ReadonlyArray<Hex.Hex>) =>
  Effect.map(Hex.toBytes(Hex.concat(...parts)), Hash.keccak256);

/** The transaction of the L2 that a deposit of Ethereum is, written from its log alone. */
const derived = ({
  from,
  to,
  opaqueData,
  log,
}: Ev.Of<typeof OptimismPortal.TransactionDeposited>) =>
  Effect.gen(function* () {
    const origin = yield* keccak(log.blockHash!, word(log.logIndex!));
    const fields = [
      yield* keccak(word(0), origin),
      from,
      slice(opaqueData, 72, 73) === "0x00" ? to : "0x",
      BigInt(slice(opaqueData, 0, 32)), // the ether that is minted
      BigInt(slice(opaqueData, 32, 64)), // the ether that is sent
      BigInt(slice(opaqueData, 64, 72)), // the gas
      false,
      slice(opaqueData, 73),
    ] as const;
    return `0x7e${rlp(fields)}` as Hex.Hex;
  });

/** Starts the life of the rollup, on the two chains of the transport in context. */
export const make = Effect.gen(function* () {
  const setUp = Effect.gen(function* () {
    const factory = yield* portal.disputeGameFactory();
    const registry = yield* portal.anchorStateRegistry();
    const type = yield* Registry(registry).respectedGameType();
    // The games of the chain run a proof system that no laptop does: ours take its place.
    const args = yield* Abi.encode([Abi.uint32, Abi.address], [type, registry]);
    const { contractAddress } = yield* Eth.sendTransactionSync({
      from: Address.zero, // the owner of the factory: its slot was not recorded
      data: Hex.concat(DisputeGame.creation, args),
      gas: 5_000_000n,
    });
    yield* as(Address.zero, Factory(factory).setImplementation(type, contractAddress!, "0x"));
    return { factory, type, fromBlock: (yield* Eth.blockNumber()) + 1n };
  });
  yield* Anvil.setBalance(Address.zero, 10n ** 18n).pipe(Transport.on(ethereum));
  const { factory, type, fromBlock } = yield* setUp.pipe(Transport.on(ethereum));

  let next = fromBlock;
  /** Carries to the L2 what was deposited on Ethereum, but for the last blocks. */
  const derive = (behind = 0n) =>
    Effect.gen(function* () {
      const deposits = yield* Effect.gen(function* () {
        const toBlock = (yield* Eth.blockNumber()) - behind;
        if (toBlock < next) return [];
        const logs = yield* Eth.getLogs({
          address: l2.opStack.portal,
          fromBlock: next,
          toBlock,
        });
        next = toBlock + 1n;
        return Ev.decode(OptimismPortal.TransactionDeposited, logs);
      }).pipe(Transport.on(ethereum));
      for (const deposit of deposits) {
        yield* Effect.gen(function* () {
          yield* Eth.sendRawTransaction(yield* derived(deposit));
          // anvil forgets the ether that an account sends to itself, as people do here. Base does not.
          if (deposit.from === deposit.to) {
            const minted = BigInt(slice(deposit.opaqueData, 0, 32));
            yield* Anvil.setBalance(deposit.to, (yield* Eth.getBalance(deposit.to)) + minted);
          }
        }).pipe(Transport.on(l2));
      }
    });

  const open = new Set<Address.Address>();
  /** Claims the state of the L2 on Ethereum, as it is now. Gives the game of the claim. */
  const propose = Effect.gen(function* () {
    const { number, root } = yield* Effect.gen(function* () {
      yield* Anvil.mine(); // the factory takes no second claim of one block
      const block = (yield* Eth.getBlockByNumber("latest", false))!;
      const { storageHash } = yield* Eth.getProof(MESSAGE_PASSER, [], block.number!);
      const root = yield* keccak(word(0), block.stateRoot, storageHash, block.hash!);
      return { number: block.number!, root };
    }).pipe(Transport.on(l2));
    const claim = Factory(factory).create(type, root, word(number));
    const { logs } = yield* as(PROPOSER, claim).pipe(Transport.on(ethereum));
    const [created] = Ev.decode(Factory.DisputeGameCreated, logs);
    open.add(created!.game);
    return created!.game;
  });

  /** Settles each claim whose time is over. */
  const settle = Effect.gen(function* () {
    const now = yield* Call.timestamp;
    for (const game of open) {
      if ((yield* Game(game).status()) !== 0) open.delete(game);
      else if ((yield* Game(game).expectedResolution()) <= now) {
        yield* as(PROPOSER, Game(game).resolve());
        open.delete(game);
      }
    }
  }).pipe(Transport.on(ethereum));

  /** Moves both chains on by a number of seconds. What was due in that time is done. */
  const forward = (seconds: number) =>
    Effect.gen(function* () {
      yield* derive();
      for (const chain of [ethereum, l2]) {
        yield* Anvil.increaseTime(BigInt(seconds)).pipe(
          Effect.andThen(Anvil.mine()),
          Transport.on(chain),
        );
      }
      yield* settle;
      yield* propose;
    });

  /** Pauses the bridge, or lets it go on. */
  const pause = (isPaused: boolean) =>
    Effect.gen(function* () {
      const config = Config(yield* portal.systemConfig());
      const superchain = Config(yield* config.superchainConfig());
      const call = isPaused ? superchain.pause(Address.zero) : superchain.unpause(Address.zero);
      yield* as(yield* config.guardian(), call);
    }).pipe(Transport.on(ethereum));

  /** Refuses every claim that can still be: a proof made with one of them counts for nothing. */
  const refuse = Effect.gen(function* () {
    for (const game of open) yield* as(PROPOSER, Game(game).refuse());
    open.clear();
  }).pipe(Transport.on(ethereum));

  yield* propose;
  return { derive, propose, settle, forward, pause, refuse };
});
export type Rollup = Effect.Success<typeof make>;
