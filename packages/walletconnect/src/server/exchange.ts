/**
 * What a relay does with messages, with no socket: who follows a topic, what waits for whom.
 *
 * ```text
 * a topic        is of the first two clients that name it. A third one that follows it is told that
 *                all is well, and hears nothing: whoever photographs a code cannot listen to it
 * publish        kept for its time, and given to the other client of the topic
 * follow         what waits for this client comes first, the oldest first. To follow a topic again
 *                gives again what was not said to be read
 *                a client on several sockets is given its messages on the last one that asked
 * read           a message the client says it has: forgotten
 * leave          what was given on a socket that is gone, and not read, is given again: on another
 *                socket of the same client, or when it comes back
 * no room        the oldest messages of the topics that one client alone has named are forgotten:
 *                nobody was ever there to read them. When that is not enough, a message for a side
 *                that is away is refused. One whose reader is there passes all the same: it is here
 *                for as long as that socket has it, and is kept after that if there is room by then
 * no word        what passed so has a room of its own, until its reader says that it read it. When
 *                that is full, who has one for the longest time is let go
 * too many       a topic that is new is refused, and those there are go on
 * ```
 *
 * A socket is given a megabyte at most before it says what it read. What it does not read waits
 * here, where it is counted, and not in the memory of a socket.
 *
 * Nothing here waits, so nothing happens in between: each function runs to its end. None of them
 * takes longer for one client because another one left much here.
 */

/** What a client leaves in a topic. */
export interface Post {
  readonly topic: string;
  readonly message: string;
  readonly tag: number;
  readonly attestation?: string;
}

/** A message, until it is read or its time is over. */
export interface Kept extends Post {
  /** The client that published it: it is not for that one. */
  readonly from: string;
  /** In milliseconds since 1970, both. */
  readonly at: number;
  readonly until: number;
  /** What it counts for, in characters. */
  readonly size: number;
  /** Whether it counts for what waits here. One that passed without room does not. */
  isCounted: boolean;
  /** The socket it was given to, and under which number. */
  to: { readonly peer: Peer; readonly number: number } | undefined;
}

/** A client on a socket. */
export interface Peer {
  readonly id: string;
  /** Gives a message to the client, under a number it answers with. */
  readonly give: (number: number, message: Kept) => void;
  /** Ends the socket of a client that does not say what it read. */
  readonly letGo: () => void;
  readonly topics: Set<string>;
  /** What it was given and did not read yet, and the size of it all. */
  readonly given: Map<number, Kept>;
  ahead: number;
  /** Something waits here for it to read what it was given. */
  isBehind: boolean;
}

interface Topic {
  readonly clients: Set<string>;
  /** The sockets each of them follows it on, and the one of them that asked last. */
  readonly peers: Map<string, { readonly all: Set<Peer>; last: Peer }>;
  kept: ReadonlyArray<Kept>;
}

/** Why something is refused, as the error of a request. */
export interface Problem {
  readonly code: number;
  readonly message: string;
  readonly data?: string;
}

/** How much a socket is given before it says what it read, in characters. */
const AHEAD = 1_000_000;
/** What a message counts for beside its text: many short ones fill a memory too. */
const OVERHEAD = 1000;

export const make = (limits: {
  readonly keptFor: number;
  readonly messagesPerTopic: number;
  readonly size: number;
  readonly topics: number;
  readonly topicsPerSocket: number;
  readonly unacknowledged: number;
}) => {
  /** How many topics are remembered: above, those that nobody uses are forgotten. */
  const remembered = limits.topics / 5;
  const topics = new Map<string, Topic>();
  /** How much each client has here for others: a twentieth of the whole at most. */
  const sizes = new Map<string, number>();
  /** The topics that one client alone has named, and left something in: the oldest first. */
  const lone = new Set<string>();
  let total = 0;
  /** What passed without room, and that no reader said it read: the oldest first. */
  const passing = new Set<Kept>();
  let unacknowledged = 0;
  let count = 0;

  const counted = (id: string, size: number) => {
    total += size;
    const now = (sizes.get(id) ?? 0) + size;
    if (now === 0) sizes.delete(id);
    else sizes.set(id, now);
  };

  const forget = (message: Kept) => {
    const topic = topics.get(message.topic);
    if (topic === undefined || !topic.kept.includes(message)) return;
    topic.kept = topic.kept.filter((other) => other !== message);
    if (topic.kept.length === 0) lone.delete(message.topic);
    if (message.isCounted) counted(message.from, -message.size);
  };

  /** Whether so many of these names are new that there is no place for them. */
  const isFull = (names: ReadonlyArray<string>) =>
    topics.size + names.length > limits.topics &&
    topics.size + new Set(names.filter((name) => !topics.has(name))).size > limits.topics;

  /** A topic for a client. There is none when it is of two others. */
  const enter = (name: string, client: string): Topic | undefined => {
    const topic: Topic = topics.get(name) ?? { clients: new Set(), peers: new Map(), kept: [] };
    // the one that was used last is at the end
    topics.delete(name);
    topics.set(name, topic);
    if (topic.clients.size < 2) topic.clients.add(client);
    if (topic.clients.size === 2) lone.delete(name);
    return topic.clients.has(client) ? topic : undefined;
  };

  /** Counts a message among what waits here, when there is room for it or room can be made. */
  const keep = (topic: Topic, message: Kept, now: number): boolean => {
    const { from, size } = message;
    const waiting = topic.kept.filter(({ isCounted, until }) => isCounted && until > now);
    if (waiting.length >= limits.messagesPerTopic) return false;
    if ((sizes.get(from) ?? 0) + size > limits.size / 20) return false;
    for (const name of lone) {
      for (const old of topics.get(name)!.kept) {
        if (total + size <= limits.size) break;
        forget(old);
      }
      if (total + size <= limits.size) break;
    }
    if (total + size > limits.size) return false;
    message.isCounted = true;
    counted(from, size);
    if (topic.clients.size === 1) lone.add(message.topic);
    return true;
  };

  /** Whether a message waits for a client, and may be given to it. */
  const isFor = (id: string, { from, to, until }: Kept, now: number) =>
    from !== id && to === undefined && until > now;

  /** Whether a socket reads fast enough to be given so much more. */
  const takes = ({ ahead }: Peer, size: number) => ahead === 0 || ahead + size <= AHEAD;

  /**
   * Whether a message goes to its reader at once: it is there, and nothing waits before this one.
   */
  const isAwaited = ({ kept, peers }: Topic, { from, size }: Kept, now: number) =>
    [...peers].some(
      ([id, sockets]) =>
        id !== from && takes(sockets.last, size) && !kept.some((one) => isFor(id, one, now)),
    );

  /** Gives a socket what waits for it in some topics, for as long as it reads what it is given. */
  const give = (peer: Peer, now: number, names: Iterable<string>) => {
    for (const name of names) {
      const { kept, peers } = topics.get(name)!;
      // the topic is on another socket of this client by now, which came later
      if (peers.get(peer.id)?.last !== peer) continue;
      for (const message of kept) {
        if (!isFor(peer.id, message, now)) continue;
        if (!takes(peer, message.size)) {
          peer.isBehind = true;
          return;
        }
        count = Math.max(count + 1, now * 100);
        message.to = { peer, number: count };
        peer.ahead += message.size;
        peer.given.set(count, message);
        if (!message.isCounted) {
          passing.add(message);
          unacknowledged += message.size;
        }
        peer.give(count, message);
      }
    }
  };

  /** Gives what waits in a topic to those who follow it: two clients at most. */
  const giveAll = (name: string, now: number) => {
    for (const { last } of topics.get(name)!.peers.values()) give(last, now, [name]);
  };

  /** Takes a message back from the socket it was given to. */
  const release = (message: Kept) => {
    const { to } = message;
    if (to === undefined) return;
    message.to = undefined;
    to.peer.given.delete(to.number);
    to.peer.ahead -= message.size;
    if (passing.delete(message)) unacknowledged -= message.size;
  };

  /** Takes back what a socket was given of a topic, and did not read. */
  const takeBack = (peer: Peer, name: string) => {
    for (const message of peer.given.values()) if (message.topic === name) release(message);
  };

  /** What passed without room, and is on no socket any more, is kept if there is room by now. */
  const settle = (name: string, now: number) => {
    const topic = topics.get(name)!;
    for (const message of topic.kept) {
      const isLeft = !message.isCounted && message.to === undefined;
      if (isLeft && !keep(topic, message, now)) forget(message);
    }
  };

  /**
   * Goes on with a socket that read enough. Not at each message, nor at each topic of a request: all
   * that waits is looked through.
   */
  const goOn = (peer: Peer, now: number) => {
    if (!peer.isBehind || peer.ahead > AHEAD / 2) return;
    peer.isBehind = false;
    give(peer, now, peer.topics);
  };

  /** Forgets a topic that nobody uses, when there are many. */
  const tidy = (name: string) => {
    const { kept, peers } = topics.get(name)!;
    if (topics.size > remembered && kept.length + peers.size === 0) topics.delete(name);
  };

  const leave = (peer: Peer, names: Iterable<string>, now: number) => {
    for (const name of names) {
      const topic = topics.get(name);
      if (!peer.topics.delete(name) || topic === undefined) continue;
      const sockets = topic.peers.get(peer.id)!;
      sockets.all.delete(peer);
      if (sockets.all.size === 0) topic.peers.delete(peer.id);
      // the others are in the order they asked in
      else if (sockets.last === peer) for (const other of sockets.all) sockets.last = other;
      takeBack(peer, name);
      giveAll(name, now);
      settle(name, now);
      tidy(name);
    }
    goOn(peer, now);
  };

  const close = (peer: Peer, now: number) => {
    // nothing more is given to a socket that is gone
    peer.isBehind = false;
    leave(peer, peer.topics, now);
  };

  /**
   * Lets go of who has had a message for the longest time without a word, until so much more may
   * pass. What such a client was given is kept for its next socket, if there is room.
   */
  const makeWay = (size: number, now: number) => {
    for (const { to } of passing) {
      if (unacknowledged + size <= limits.unacknowledged) return;
      to?.peer.letGo();
      if (to !== undefined) close(to.peer, now);
    }
  };

  return {
    join: (id: string, give: Peer["give"], letGo: Peer["letGo"]): Peer => ({
      id,
      give,
      letGo,
      topics: new Set(),
      given: new Map(),
      ahead: 0,
      isBehind: false,
    }),

    follow: (peer: Peer, names: ReadonlyArray<string>, now: number): Problem | undefined => {
      if (new Set([...peer.topics, ...names]).size > limits.topicsPerSocket) {
        const message = `A socket follows ${limits.topicsPerSocket} topics at most`;
        return { code: -32600, message, data: "TopicLimitExceeded" };
      }
      if (isFull(names)) {
        return { code: -32000, message: "This relay has too many topics", data: "RelayFull" };
      }
      /** The sockets of this client that followed one of these before. */
      const before = new Set<Peer>();
      for (const name of names) {
        const topic = enter(name, peer.id);
        if (topic === undefined) continue;
        const all = topic.peers.get(peer.id)?.all ?? new Set();
        const last = topic.peers.get(peer.id)?.last;
        all.delete(peer);
        topic.peers.set(peer.id, { all: all.add(peer), last: peer });
        peer.topics.add(name);
        // also from this socket, when it asks again: what it did not read comes once more
        if (last !== undefined) {
          before.add(last);
          takeBack(last, name);
        }
        give(peer, now, [name]);
        settle(name, now);
      }
      for (const last of before) goOn(last, now);
      return undefined;
    },

    publish: ({ id: from }: Peer, post: Post, ttl: number, now: number): Problem | undefined => {
      if (isFull([post.topic])) {
        return { code: -32000, message: "This relay has too many topics", data: "RelayFull" };
      }
      if (enter(post.topic, from) === undefined) {
        return { code: -32000, message: "Topic service: Topic(NotParticipant)" };
      }
      const message: Kept = {
        ...post,
        from,
        at: now,
        until: now + Math.min(ttl * 1000, limits.keptFor),
        size: OVERHEAD + post.message.length + (post.attestation?.length ?? 0),
        isCounted: false,
        to: undefined,
      };
      const full = "Too much waits here already for a side that is away";
      const refused = { code: -32000, message: full, data: "MailboxFull" };
      if (!keep(topics.get(post.topic)!, message, now)) {
        const isTooLong = message.size > limits.unacknowledged;
        if (isTooLong || !isAwaited(topics.get(post.topic)!, message, now)) return refused;
        makeWay(message.size, now);
        // its reader may be the one that was let go
        if (!isAwaited(enter(post.topic, from)!, message, now)) return refused;
      }
      const topic = topics.get(post.topic)!;
      topic.kept = [...topic.kept, message];
      giveAll(post.topic, now);
      return undefined;
    },

    /** The client says that it read what it was given under a number: whether it was given that. */
    read: (peer: Peer, number: number, now: number): boolean => {
      const message = peer.given.get(number);
      if (message === undefined) return false;
      release(message);
      forget(message);
      goOn(peer, now);
      return true;
    },

    leave,

    close,

    /** Forgets the messages whose time is over, and the topics nobody uses when there are many. */
    sweep: (now: number) => {
      for (const [name, topic] of topics) {
        for (const message of topic.kept) {
          if (message.until > now) continue;
          const peer = message.to?.peer;
          release(message);
          forget(message);
          if (peer !== undefined) goOn(peer, now);
        }
        tidy(name);
      }
    },
  };
};

export type Exchange = ReturnType<typeof make>;
