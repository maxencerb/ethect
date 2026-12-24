/**
 * What a relay does with messages, with no socket: who follows a topic, what waits for whom.
 *
 * ```text
 * a topic        is of the first two clients that name it. A third one that follows it is told that
 *                all is well, and hears nothing: whoever photographs a code cannot listen to it
 * publish        kept for its time, and given to the other client of the topic
 * follow         what waits for this client comes first, the oldest first
 *                a client on several sockets is given its messages on the last one that asked
 * read           a message the client says it has: forgotten
 * leave          what was given on a socket that is gone, and not read, is given again: on another
 *                socket of the same client, or when it comes back
 * ```
 *
 * A socket is given a megabyte at most before it says what it read. What it does not read waits here,
 * where it is counted, and not in the memory of a socket.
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
  /** The socket it was given to. */
  to: Peer | undefined;
}

/** A client on a socket. */
export interface Peer {
  readonly id: string;
  /** Gives a message to the client, under a number it answers with. */
  readonly give: (number: number, message: Kept) => void;
  readonly topics: Set<string>;
  /** What it was given and did not read yet, and the size of it all. */
  readonly given: Map<number, Kept>;
  ahead: number;
  /** Something waits here for it to read what it was given. */
  isBehind: boolean;
}

interface Topic {
  readonly clients: Set<string>;
  /** The sockets each of them follows it on: the last one that asked is at the end. */
  readonly peers: Map<string, ReadonlyArray<Peer>>;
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
const EACH = 1000;
/** How many topics are known: above, those that nobody follows are forgotten, the oldest first. */
const TOPICS = 100_000;

export const make = (limits: {
  readonly keptFor: number;
  readonly messagesPerTopic: number;
  readonly size: number;
  readonly topicsPerSocket: number;
}) => {
  const topics = new Map<string, Topic>();
  /** How much each client has here for others: a twentieth of the whole at most. */
  const sizes = new Map<string, number>();
  let total = 0;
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
    counted(message.from, -message.size);
  };

  /** A topic for a client. There is none when it is of two others. */
  const enter = (name: string, client: string): Topic | undefined => {
    const topic: Topic = topics.get(name) ?? { clients: new Set(), peers: new Map(), kept: [] };
    // the one that was used last is at the end
    topics.delete(name);
    topics.set(name, topic);
    if (topic.clients.size < 2) topic.clients.add(client);
    return topic.clients.has(client) ? topic : undefined;
  };

  /** Gives a socket what waits for it in some topics, for as long as it reads what it is given. */
  const give = (peer: Peer, now: number, names: Iterable<string>) => {
    for (const name of names) {
      const { kept, peers } = topics.get(name)!;
      if (peers.get(peer.id)?.at(-1) !== peer) continue;
      for (const message of kept) {
        if (message.from === peer.id || message.to !== undefined || message.until <= now) continue;
        if (peer.ahead > 0 && peer.ahead + message.size > AHEAD) {
          peer.isBehind = true;
          return;
        }
        message.to = peer;
        peer.ahead += message.size;
        peer.given.set((count = Math.max(count + 1, now * 100)), message);
        peer.give(count, message);
      }
    }
  };

  /** Gives what waits in a topic to those who follow it: two clients at most. */
  const giveAll = (name: string, now: number) => {
    for (const peers of topics.get(name)!.peers.values()) give(peers.at(-1)!, now, [name]);
  };

  /** What a socket was given under a number is no longer its to read. */
  const release = (peer: Peer, number: number, message: Kept) => {
    peer.given.delete(number);
    peer.ahead -= message.size;
  };

  /** Takes back what a socket was given of a topic, and did not read. */
  const takeBack = (peer: Peer, name: string) => {
    for (const [number, message] of peer.given) {
      if (message.topic !== name) continue;
      release(peer, number, message);
      message.to = undefined;
    }
  };

  /** Goes on with a socket that read enough. Not at each message: all that waits is looked through. */
  const goOn = (peer: Peer, now: number) => {
    if (!peer.isBehind || peer.ahead > AHEAD / 2) return;
    peer.isBehind = false;
    give(peer, now, peer.topics);
  };

  const leave = (peer: Peer, name: string, now: number) => {
    const topic = topics.get(name);
    if (!peer.topics.delete(name) || topic === undefined) return;
    const others = topic.peers.get(peer.id)!.filter((other) => other !== peer);
    if (others.length === 0) topic.peers.delete(peer.id);
    else topic.peers.set(peer.id, others);
    takeBack(peer, name);
    giveAll(name, now);
    goOn(peer, now);
  };

  return {
    join: (id: string, give: Peer["give"]): Peer => ({
      id,
      give,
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
      for (const name of names) {
        const topic = enter(name, peer.id);
        if (topic === undefined) continue;
        const others = (topic.peers.get(peer.id) ?? []).filter((other) => other !== peer);
        const last = others.at(-1);
        topic.peers.set(peer.id, [...others, peer]);
        peer.topics.add(name);
        if (last !== undefined) takeBack(last, name);
        give(peer, now, [name]);
        if (last !== undefined) goOn(last, now);
      }
      return undefined;
    },

    publish: ({ id: from }: Peer, post: Post, ttl: number, now: number): Problem | undefined => {
      const topic = enter(post.topic, from);
      if (topic === undefined) {
        return { code: -32000, message: "Topic service: Topic(NotParticipant)" };
      }
      const size = EACH + post.message.length + (post.attestation?.length ?? 0);
      if (
        topic.kept.filter(({ until }) => until > now).length >= limits.messagesPerTopic ||
        (sizes.get(from) ?? 0) + size > limits.size / 20 ||
        total + size > limits.size
      ) {
        const message = "Too much waits here already for a side that is away";
        return { code: -32000, message, data: "MailboxFull" };
      }
      const until = now + Math.min(ttl * 1000, limits.keptFor);
      topic.kept = [...topic.kept, { ...post, from, at: now, until, size, to: undefined }];
      counted(from, size);
      giveAll(post.topic, now);
      return undefined;
    },

    /** The client says that it read what it was given under a number: whether it was given that. */
    read: (peer: Peer, number: number, now: number): boolean => {
      const message = peer.given.get(number);
      if (message === undefined) return false;
      release(peer, number, message);
      forget(message);
      goOn(peer, now);
      return true;
    },

    leave,

    close: (peer: Peer, now: number) => {
      // nothing more is given to a socket that is gone
      peer.isBehind = false;
      for (const name of peer.topics) leave(peer, name, now);
    },

    /** Forgets the messages whose time is over, and the topics nobody uses when there are many. */
    sweep: (now: number) => {
      for (const [name, topic] of topics) {
        for (const message of topic.kept) if (message.until <= now) forget(message);
        const isIdle = topic.kept.length + topic.peers.size === 0;
        if (isIdle && topics.size > TOPICS) topics.delete(name);
      }
    },
  };
};

export type Exchange = ReturnType<typeof make>;
