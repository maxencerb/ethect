import { Effect, Layer, Queue, Stream } from "effect";
import { RpcError, Transport } from "../../src/index.ts";
import type * as MockNode from "./mockNode.ts";

/** Numbers from 0 to 1, the same ones for a seed. */
export const random = (seed: number) => {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
};

/** How far behind the first node each one of a gateway is. */
const lags = [0, 1, 2];

type Hashes = ReadonlyArray<string>;

/** Who tells of the logs as they come, over a connection or through a filter: one node, from a block on. */
interface Teller {
  readonly lag: number;
  had: Hashes;
}

/**
 * One URL with three nodes behind it, the last of them two blocks behind the first. Which one
 * answers a request is drawn. One that is behind gives the logs it has of a range, and no error.
 *
 * A connection is to one of them, drawn as well, and so is a filter: that one tells of the
 * logs, as it gets the blocks.
 */
export const make = (node: MockNode.MockNode, draw: () => number) => {
  let apart = true;
  const lagOf = () => lags[Math.floor(draw() * lags.length)]!;
  const headOf = (lag: number) => Number(node.chain.at().number) - (apart ? lag : 0);

  /** The blocks a node has, by hash. */
  const seenBy = (lag: number): Hashes =>
    Array.from({ length: headOf(lag) + 1 }, (_, number) => node.chain.at(number).hash);
  const logsOf = (hash: string) =>
    node.answer("eth_getLogs", [{ blockHash: hash }]) as ReadonlyArray<object>;
  const tellerFrom = (lag = lagOf()): Teller => ({ lag, had: seenBy(lag) });
  /** What a node got since it was last asked, after what it lost. */
  const newsOf = (teller: Teller) => {
    const has = seenBy(teller.lag);
    const same = has.findIndex((hash, number) => teller.had[number] !== hash);
    const from = same === -1 ? has.length : same;
    const lost = teller.had.slice(from).flatMap(logsOf);
    const news = has.slice(from).flatMap(logsOf);
    teller.had = has;
    return [...lost.map((log) => ({ ...log, removed: true })), ...news];
  };

  const filters = new Map<string, Teller>();
  let installed = 0;
  const refuse = (message: string) => Effect.fail(RpcError.fromWire({ code: -32000, message }));

  const request = (method: string, params: ReadonlyArray<any>) =>
    Effect.suspend((): Effect.Effect<unknown, Transport.Error> => {
      const head = headOf(lagOf());
      const [what] = params;
      const send = (first: unknown) =>
        node.transport.request(method, [first, ...params.slice(1)] as never);
      const isAhead = (hash: string) => Number(BigInt(`0x${hash.slice(4)}`)) > head;
      switch (method) {
        case "eth_getBlockByNumber":
          if (what === "latest") return send(`0x${head.toString(16)}`);
          return Number(what) > head ? Effect.succeed(null) : send(what);
        case "eth_getBlockByHash":
          return isAhead(what) ? Effect.succeed(null) : send(what);
        case "eth_getLogs": {
          const { blockHash, fromBlock, toBlock } = what as Record<string, string | undefined>;
          if (blockHash !== undefined) {
            return isAhead(blockHash) ? refuse("header not found") : send(what);
          }
          if (Number(fromBlock) > head) return Effect.succeed([]);
          return toBlock === "latest" || Number(toBlock) > head
            ? send({ ...what, toBlock: `0x${head.toString(16)}` })
            : send(what);
        }
        case "eth_newFilter": {
          const id = `0x${(++installed).toString(16)}`;
          filters.set(id, tellerFrom());
          return Effect.succeed(id);
        }
        case "eth_getFilterChanges": {
          const teller = filters.get(what);
          return teller === undefined
            ? refuse("filter not found")
            : Effect.sync(() => newsOf(teller));
        }
        case "eth_uninstallFilter":
          return Effect.succeed(filters.delete(what));
        default:
          return node.transport.request(method, params as never);
      }
    });

  // the connection of the moment, and those that were made
  let open: { readonly teller: Teller; readonly items: Queue.Queue<unknown> } | undefined;
  const opened = Effect.runSync(Queue.unbounded<Transport.Opened>());

  return {
    connect: () => {
      const items = Effect.runSync(Queue.unbounded<unknown>());
      open = { teller: tellerFrom(), items };
      Queue.offerUnsafe(opened, { id: "0x1", items: Stream.fromQueue(items) });
    },
    /** The node behind the connection says what it got since it was last asked, and what it lost. */
    push: () => {
      if (open !== undefined) Queue.offerAllUnsafe(open.items, newsOf(open.teller));
    },
    /** The connection goes, and the filters with it: what the nodes get from then on is told to nobody. */
    drop: () => {
      open = undefined;
      filters.clear();
    },
    /** The nodes that are behind catch up. */
    catchUp: () => {
      apart = false;
    },
    /** Over HTTP it cannot push. */
    http: Layer.succeed(Transport.Transport)({ request } as Transport.Transport["Service"]),
    /** Over a socket it pushes logs, and no heads: those are asked for. */
    socket: Layer.merge(
      Layer.succeed(Transport.Transport)({ request } as Transport.Transport["Service"]),
      Layer.succeed(Transport.Subscriptions)({
        opened: ([kind]) => (kind === "logs" ? Stream.fromQueue(opened) : Stream.fail(noHeads)),
        subscribe: () => Stream.never,
      }),
    ),
  };
};

const noHeads = RpcError.fromWire({ code: -32601, message: "Method not found" });
