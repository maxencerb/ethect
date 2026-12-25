/**
 * An Ethereum a test writes: the portal of a chain, its registry, its factory and its games, for
 * the states no recorded block has. A game made before the portal had a registry, one that lies
 * about the future, a hundred proofs. `withdrawal.anvil.test.ts` runs the real contracts.
 */
import { type Duration, Effect, Layer, Stream } from "effect";
import { FetchHttpClient } from "effect/http";
import {
  type Abi,
  decodeFunctionData,
  encodeErrorResult,
  encodeFunctionResult,
  type Hex as Digits,
  parseAbi,
} from "viem";
import { mainnet, optimism } from "../../src/chains.ts";
import { type Address, Transport } from "../../src/index.ts";
import { Withdrawal } from "../../src/op-stack.ts";
import * as MockChain from "../harness/mockChain.ts";

const address = (kind: number, index = 0) =>
  `0x${(BigInt(kind) * 16n ** 30n + BigInt(index)).toString(16).padStart(40, "0")}` as Address.Address;

const REGISTRY = address(1);
const FACTORY = address(2);
const MULTICALL3 = "0xca11bde05977b3631167028862be2a173976ca11";

/** The account of a number, for the proofs of a test. */
export const account = (index: number) => address(4, index);

/** The root the games of a test claim for a chain. */
export const rootOf = (chainId: number) =>
  `0x${chainId.toString(16).padStart(64, "0")}` as Withdrawal.Game["root"];

/** A game. What is left out is what a sound one of OP Mainnet has, created an hour ago. */
export interface Game {
  /** Its type, when it is another one than the one that is trusted now. */
  readonly type?: number;
  readonly createdAt?: bigint;
  /** The block or the time it is about. `"reverts"`: a game of a kind that does not say. */
  readonly sequence?: bigint | "reverts";
  /** `"reverts"`: a game of a version that cannot say. */
  readonly respected?: boolean | "reverts";
  readonly registered?: boolean;
  readonly blacklisted?: boolean;
  readonly retired?: boolean;
  /** 0 in progress, 1 its claim is false, 2 it is true. */
  readonly status?: 0 | 1 | 2;
  readonly resolvedAt?: bigint;
  /** Seconds it takes with nobody against it, or the moment it says it ends at. */
  readonly clock?: bigint;
  readonly expected?: bigint;
  /** How many moves were played, the claim included. */
  readonly moves?: bigint;
  /** The place a game of Base was challenged at, and one more. */
  readonly countered?: bigint;
  /** The chains its claim covers. */
  readonly chains?: ReadonlyArray<number>;
}

export interface State {
  /** Default {@link NOW}. A test moves it. */
  readonly now?: () => bigint;
  readonly type: number;
  /** Whether the withdrawal is finalised. Default no. */
  readonly finalized?: () => boolean;
  /** What the messenger says of a message, asked by its hash: whether it failed, and succeeded. */
  readonly message?: (hash: string) => { readonly failed: boolean; readonly succeeded: boolean };
  readonly games: ReadonlyArray<Game>;
  /** Each account that proved the withdrawal, as often as it did, and the place of its game. */
  readonly proofs: ReadonlyArray<{
    readonly by: Address.Address;
    readonly game: number;
    readonly at: bigint;
    /** Deleted since: the account is still listed. */
    readonly deleted?: boolean;
  }>;
}

/** Now, on this Ethereum. */
export const NOW = 1_800_000_000n;
export const HOUR = 3_600n;
export const DAY = 24n * HOUR;

const bool = "view returns (bool)";
const uint = "view returns (uint256)";
const abi = parseAbi([
  `function finalizedWithdrawals(bytes32) ${bool}`,
  `function paused() ${bool}`,
  `function failedMessages(bytes32) ${bool}`,
  `function successfulMessages(bytes32) ${bool}`,
  "function anchorStateRegistry() view returns (address)",
  "function disputeGameFactory() view returns (address)",
  `function proofMaturityDelaySeconds() ${uint}`,
  `function disputeGameFinalityDelaySeconds() ${uint}`,
  `function numProofSubmitters(bytes32) ${uint}`,
  "function proofSubmitters(bytes32, uint256) view returns (address)",
  "function provenWithdrawals(bytes32, address) view returns (address, uint64)",
  "function checkWithdrawal(bytes32, address) view",
  "function respectedGameType() view returns (uint32)",
  `function isGameRegistered(address) ${bool}`,
  `function isGameBlacklisted(address) ${bool}`,
  `function isGameRetired(address) ${bool}`,
  `function isGameRespected(address) ${bool}`,
  `function gameCount() ${uint}`,
  "function gameAtIndex(uint256) view returns (uint32, uint64, address)",
  "struct Found { uint256 index; bytes32 metadata; uint64 timestamp; bytes32 rootClaim; bytes extraData; }",
  "function findLatestGames(uint32, uint256, uint256) view returns (Found[])",
  `function l2SequenceNumber() ${uint}`,
  "function rootClaim() view returns (bytes32)",
  "function rootClaimByChainId(uint256) view returns (bytes32)",
  "function createdAt() view returns (uint64)",
  "function resolvedAt() view returns (uint64)",
  "function status() view returns (uint8)",
  "function expectedResolution() view returns (uint64)",
  "function maxClockDuration() view returns (uint64)",
  `function claimDataLen() ${uint}`,
  `function counteredByIntermediateRootIndexPlusOne() ${uint}`,
  `function getCurrentBlockTimestamp() ${uint}`,
  "struct Call { address target; bool allowFailure; bytes callData; }",
  "struct Result { bool success; bytes returnData; }",
  "function aggregate3(Call[]) payable returns (Result[])",
  "error UnknownChainId()",
]);

/** A call that reverts, with its data. */
class Reverted {
  readonly data: Digits;
  constructor(data: Digits = "0x") {
    this.data = data;
  }
}

/** The contracts of a state, over the requests of a node, and what they were asked. */
export const make = (state: State) => {
  /** The functions that were asked, in order, those inside of a multicall one by one. */
  const asked: Array<string> = [];
  let requests = 0;
  const at = (index: number) => address(3, index);

  const ofGame = (to: string): Game | undefined =>
    state.games[state.games.findIndex((_, index) => at(index) === to)];

  const now = state.now ?? (() => NOW);
  const finalized = state.finalized ?? (() => false);
  const answer = (to: string, name: string, args: ReadonlyArray<any>): unknown => {
    const trusted = (of: (game: Game) => boolean) => {
      const game = ofGame(args[0].toLowerCase());
      // the registry asks the game, and there is none at this address
      if (game === undefined) throw new Reverted();
      return of(game);
    };
    const game = ofGame(to);
    const its = <A>(value: A | undefined): A => {
      if (value === undefined) throw new Reverted();
      return value;
    };
    const proofOf = (by: string) =>
      state.proofs.findLast((proof) => proof.by === by.toLowerCase() && proof.deleted !== true);
    switch (name) {
      case "finalizedWithdrawals":
        return finalized();
      case "paused":
        return false;
      case "failedMessages":
        return state.message!(args[0]).failed;
      case "successfulMessages":
        return state.message!(args[0]).succeeded;
      case "anchorStateRegistry":
        return REGISTRY;
      case "disputeGameFactory":
        return FACTORY;
      case "proofMaturityDelaySeconds":
        return 7n * DAY;
      case "disputeGameFinalityDelaySeconds":
        return 84n * HOUR;
      case "numProofSubmitters":
        return BigInt(state.proofs.length);
      case "proofSubmitters":
        return its(state.proofs[Number(args[1])]).by;
      case "provenWithdrawals": {
        const proof = proofOf(args[1]);
        return proof === undefined ? [address(0), 0n] : [at(proof.game), proof.at];
      }
      case "checkWithdrawal": {
        const proof = proofOf(args[1]);
        const used = proof && state.games[proof.game];
        const isOver =
          used?.status === 2 &&
          now() - proof!.at > 7n * DAY &&
          now() - (used.resolvedAt ?? now()) > 84n * HOUR;
        if (!isOver || finalized()) throw new Reverted("0x12345678");
        return undefined;
      }
      case "respectedGameType":
        return state.type;
      case "isGameRegistered":
        return trusted(({ registered = true }) => registered);
      case "isGameBlacklisted":
        return trusted(({ blacklisted = false }) => blacklisted);
      case "isGameRetired":
        return trusted(({ retired = false }) => retired);
      case "isGameRespected":
        return trusted(({ respected = true }) => {
          if (respected === "reverts") throw new Reverted();
          return respected;
        });
      case "gameCount":
        return BigInt(state.games.length);
      case "gameAtIndex": {
        const index = Number(args[0]);
        const { type = state.type, createdAt = NOW - HOUR } = state.games[index]!;
        return [type, createdAt, at(index)];
      }
      case "findLatestGames": {
        const [type, start, count] = args as [number, bigint, bigint];
        return state.games
          .map((game, index) => ({
            type: game.type ?? state.type,
            index: BigInt(index),
            metadata: at(index).replace("0x", `0x${"00".repeat(12)}`),
            timestamp: game.createdAt ?? NOW - HOUR,
            rootClaim: rootOf(0),
            extraData: "0x",
          }))
          .slice(0, Number(start) + 1)
          .filter((game) => game.type === type)
          .toReversed()
          .slice(0, Number(count));
      }
      case "l2SequenceNumber": {
        const { sequence = NOW - HOUR } = its(game);
        return its(sequence === "reverts" ? undefined : sequence);
      }
      case "rootClaim":
        return rootOf(0);
      case "rootClaimByChainId": {
        const { chains = [optimism.id] } = its(game);
        if (chains.includes(Number(args[0]))) return rootOf(Number(args[0]));
        throw new Reverted(encodeErrorResult({ abi, errorName: "UnknownChainId" }));
      }
      case "createdAt":
        return its(game).createdAt ?? NOW - HOUR;
      case "resolvedAt":
        return its(game).resolvedAt ?? 0n;
      case "status":
        return its(game).status ?? 0;
      case "expectedResolution":
        return its(its(game).expected);
      case "maxClockDuration":
        return its(game).expected === undefined ? (its(game).clock ?? 84n * HOUR) : its(undefined);
      case "claimDataLen":
        return its(its(game).moves);
      case "counteredByIntermediateRootIndexPlusOne":
        return its(its(game).countered);
      case "getCurrentBlockTimestamp":
        return now();
      default:
        throw new Error(`Nothing answers ${name}`);
    }
  };

  const call = (to: string, data: Digits): Digits => {
    const { functionName, args = [] } = decodeFunctionData({ abi: abi as Abi, data });
    if (to === MULTICALL3 && functionName === "aggregate3") {
      const calls = args[0] as ReadonlyArray<{ target: string; callData: Digits }>;
      const result = calls.map(({ target, callData }) => {
        try {
          return { success: true, returnData: call(target.toLowerCase(), callData) };
        } catch (error) {
          if (error instanceof Reverted) return { success: false, returnData: error.data };
          throw error;
        }
      });
      return encodeFunctionResult({ abi, functionName, result });
    }
    asked.push(functionName);
    const result = answer(to, functionName, args) as never;
    return encodeFunctionResult({ abi: abi as Abi, functionName, result });
  };

  const chain = MockChain.make({ chainId: mainnet.id });
  const provider = {
    on: () => undefined,
    removeListener: () => undefined,
    request: async ({ method, params = [] }: { method: string; params?: ReadonlyArray<any> }) => {
      if (method !== "eth_call") return chain.answer(method, params);
      requests += 1;
      try {
        return call(params[0].to.toLowerCase(), params[0].data ?? params[0].input);
      } catch (error) {
        if (!(error instanceof Reverted)) throw error;
        throw { code: 3, message: "execution reverted", data: error.data };
      }
    },
  };
  const layer = Transport.chains([mainnet.pipe(Transport.eip1193(provider as never))]).pipe(
    Layer.provide(FetchHttpClient.layer),
  );
  return {
    asked,
    /** How many requests asked them. */
    requests: () => requests,
    /** The address of the game at a place of the list. */
    at,
    status: (
      withdrawal: Withdrawal.Withdrawal,
      options?: { readonly submitter?: Address.Address },
    ) => Withdrawal.status(withdrawal, options).pipe(Transport.on(mainnet), Effect.provide(layer)),
    delays: Withdrawal.delays(optimism).pipe(Transport.on(mainnet), Effect.provide(layer)),
    changes: (
      withdrawal: Withdrawal.Withdrawal,
      options?: { readonly interval?: Duration.Input; readonly submitter?: Address.Address },
    ) => Withdrawal.changes(withdrawal, options).pipe(Transport.on(mainnet), Stream.provide(layer)),
  };
};
