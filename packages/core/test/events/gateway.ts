import { type Cause, Effect, Layer, Queue, Stream } from "effect";
import { RpcError, Transport } from "../../src/index.ts";
import * as MockNode from "./mockNode.ts";

type Hashes = ReadonlyArray<string>;

/** A node behind the gateway: how many blocks after the first one it takes each change. */
interface Member {
  readonly node: MockNode.MockNode;
  readonly lag: number;
  /** Whether it gives the logs it has of a range that goes past its head. Else it refuses the range. */
  readonly isShort: boolean;
  /** How many of the changes it took. */
  taken: number;
}

/** Who asked for the logs of the connection, and of the next ones. */
type Subscriber = Queue.Queue<Transport.Opened, Cause.Done>;

/** Who tells of the logs as they come, over a connection or through a filter: one node, from a block on. */
interface Teller {
  readonly node: MockNode.MockNode;
  had: Hashes;
}

/**
 * One URL with a few nodes behind it. Each takes every change of the chain, some blocks after the
 * first one: one that is late to a reorg is still on the chain of before. Which one answers a
 * request is drawn.
 *
 * A connection is to one of them, drawn as well, and so is a filter: that one tells of the
 * logs, as it gets the blocks.
 */
export const make = (lags: ReadonlyArray<number>, draw: () => number) => {
  const members = lags.map((lag): Member => {
    const node = MockNode.make({ length: 1 });
    node.limits.orphans = draw() < 0.5;
    return { node, lag, isShort: draw() < 0.5, taken: 0 };
  });
  const [{ node: first }] = members as [Member];
  const changes: Array<{ readonly at: number; readonly run: (node: MockNode.MockNode) => void }> =
    [];
  let head = 0;
  const follow = (isLate: (member: Member, at: number) => boolean) => {
    for (const member of members) {
      while (member.taken < changes.length && !isLate(member, changes[member.taken]!.at)) {
        changes[member.taken++]!.run(member.node);
      }
    }
  };
  const drawn = () => members[Math.floor(draw() * members.length)]!;

  const seenBy = (node: MockNode.MockNode): Hashes =>
    Array.from(
      { length: Number(node.chain.at().number) + 1 },
      (_, number) => node.chain.at(number).hash,
    );
  // the first node had every block there was
  const logsOf = (hash: string) => everyLog.get(hash) ?? [];
  const everyLog = new Map<string, ReadonlyArray<object>>();
  const note = () => {
    const { hash } = first.chain.at();
    everyLog.set(hash, first.answer("eth_getLogs", [{ blockHash: hash }]) as Array<object>);
  };
  const tellerFrom = ({ node } = drawn()): Teller => ({ node, had: seenBy(node) });
  /** What a node got since it was last asked, after what it lost. */
  const newsOf = (teller: Teller) => {
    const has = seenBy(teller.node);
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
      const [what] = params;
      switch (method) {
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
      }
      const { node, isShort } = drawn();
      const last = node.chain.at().number;
      const isPast = method === "eth_getLogs" && isShort && BigInt(what.toBlock ?? 0) > last;
      if (isPast && BigInt(what.fromBlock) > last) return Effect.succeed([]);
      const asked = isPast ? [{ ...what, toBlock: `0x${last.toString(16)}` }] : params;
      return Effect.try({
        try: () => node.answer(method, asked),
        catch: (error) => error as Transport.Error,
      });
    });

  // the connection of the moment: the node it is to, and what it holds for who subscribed
  let open:
    | {
        readonly node: MockNode.MockNode;
        readonly told: Array<{ readonly teller: Teller; readonly items: Queue.Queue<unknown> }>;
      }
    | undefined;
  const subscribers = new Set<Subscriber>();
  /** The node tells who subscribed of the logs from now on. */
  const tell = (subscriber: Subscriber) => {
    if (open === undefined) return;
    const items = Effect.runSync(Queue.unbounded<unknown>());
    open.told.push({ teller: { node: open.node, had: seenBy(open.node) }, items });
    Queue.offerUnsafe(subscriber, { id: "0x1", items: Stream.fromQueue(items) });
  };
  /** On the connection that is open, then on each one that replaces it. */
  const opened = Stream.callback<Transport.Opened>((subscriber) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        subscribers.add(subscriber);
        tell(subscriber);
      }),
      () => Effect.sync(() => subscribers.delete(subscriber)),
    ),
  );

  return {
    /** The first node: the chain as it is. */
    first,
    /**
     * Blocks are mined, each with as many logs. After a reorg, which replaces that many of the
     * last ones, they come at once. The other nodes follow.
     */
    mine: (transfers: ReadonlyArray<number>, depth = 0) => {
      const isReorg = depth > 0;
      head -= depth;
      for (const blocks of isReorg ? [transfers] : transfers.map((count) => [count])) {
        head += blocks.length;
        changes.push({
          at: head,
          run: (node) => {
            if (isReorg) node.reorg(depth, 0);
            for (const count of blocks) {
              node.emit(count);
              if (node === first) note();
            }
          },
        });
        follow(({ lag }, at) => at + lag > head);
      }
    },
    connect: () => {
      open = { node: drawn().node, told: [] };
      subscribers.forEach(tell);
    },
    /** The node behind the connection says what it got since it was last asked, and what it lost. */
    push: () => {
      for (const { teller, items } of open?.told ?? []) Queue.offerAllUnsafe(items, newsOf(teller));
    },
    /** The connection goes, and the filters with it: what the nodes get from then on is told to nobody. */
    drop: () => {
      open = undefined;
      filters.clear();
    },
    /** The nodes that are behind catch up. */
    catchUp: () => follow(() => false),
    /** Over HTTP it cannot push. */
    http: Layer.succeed(Transport.Transport)({ request } as Transport.Transport["Service"]),
    /** Over a socket it pushes logs, and no heads: those are asked for. */
    socket: Layer.merge(
      Layer.succeed(Transport.Transport)({ request } as Transport.Transport["Service"]),
      Layer.succeed(Transport.Subscriptions)({
        opened: ([kind]) => (kind === "logs" ? opened : Stream.fail(noHeads)),
        subscribe: () => Stream.never,
      }),
    ),
  };
};

const noHeads = RpcError.fromWire({ code: -32601, message: "Method not found" });
