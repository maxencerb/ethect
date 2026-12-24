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
 * Nothing here waits, so nothing happens in between: each function runs to its end.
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
  /** The socket it was given to. */
  to: Peer | undefined;
}

/** A client on a socket. */
export interface Peer {
  readonly id: string;
  /** Gives a message to the client, under a number it answers with. */
  readonly give: (number: number, message: Kept) => void;
  readonly topics: Set<string>;
  /** What it was given and did not read yet. */
  readonly given: Map<number, Kept>;
}

interface Topic {
  readonly clients: Set<string>;
  /** Those who follow it: the last one that asked is at the end. */
  peers: ReadonlyArray<Peer>;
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
/** How many topics are known: above, those that nobody follows are forgotten, the oldest first. */
const TOPICS = 100_000;

const sizeOf = (messages: Iterable<Kept>) =>
  Array.from(messages).reduce((size, { message }) => size + message.length, 0);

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
    sizes.set(id, (sizes.get(id) ?? 0) + size);
    if (sizes.get(id) === 0) sizes.delete(id);
  };

  const forget = (message: Kept) => {
    const topic = topics.get(message.topic);
    if (topic === undefined || !topic.kept.includes(message)) return;
    topic.kept = topic.kept.filter((other) => other !== message);
    counted(message.from, -message.message.length);
  };

  /** A topic for a client. There is none when it is of two others. */
  const enter = (name: string, client: string): Topic | undefined => {
    const topic: Topic = topics.get(name) ?? { clients: new Set(), peers: [], kept: [] };
    // the one that was used last is at the end
    topics.delete(name);
    topics.set(name, topic);
    if (topic.clients.size < 2) topic.clients.add(client);
    return topic.clients.has(client) ? topic : undefined;
  };

  /** Gives a socket what waits for it, for as long as it reads what it is given. */
  const give = (peer: Peer, now: number, names: Iterable<string> = peer.topics) => {
    for (const name of names) {
      const { kept, peers } = topics.get(name)!;
      for (const message of kept) {
        const isNext = message.to === undefined && message.until > now;
        if (!isNext || peers.findLast(({ id }) => id !== message.from) !== peer) continue;
        const size = sizeOf(peer.given.values());
        if (size > 0 && size + message.message.length > AHEAD) return;
        message.to = peer;
        peer.given.set((count = Math.max(count + 1, now * 100)), message);
        peer.give(count, message);
      }
    }
  };

  const giveAll = (name: string, now: number) => {
    for (const peer of topics.get(name)!.peers) give(peer, now, [name]);
  };

  /** Takes back what a socket was given of a topic, and did not read. */
  const takeBack = (peer: Peer, name: string) => {
    for (const [number, message] of peer.given) {
      if (message.topic !== name) continue;
      peer.given.delete(number);
      message.to = undefined;
    }
  };

  const leave = (peer: Peer, name: string, now: number) => {
    const topic = topics.get(name);
    if (!peer.topics.delete(name) || topic === undefined) return;
    topic.peers = topic.peers.filter((other) => other !== peer);
    takeBack(peer, name);
    giveAll(name, now);
  };

  return {
    join: (id: string, give: Peer["give"]): Peer => ({
      id,
      give,
      topics: new Set(),
      given: new Map(),
    }),

    follow: (peer: Peer, names: ReadonlyArray<string>, now: number): Problem | undefined => {
      if (new Set([...peer.topics, ...names]).size > limits.topicsPerSocket) {
        const message = `A socket follows ${limits.topicsPerSocket} topics at most`;
        return { code: -32600, message, data: "TopicLimitExceeded" };
      }
      for (const name of names) {
        const topic = enter(name, peer.id);
        if (topic === undefined) continue;
        for (const other of topic.peers) {
          if (other !== peer && other.id === peer.id) takeBack(other, name);
        }
        topic.peers = [...topic.peers.filter((other) => other !== peer), peer];
        peer.topics.add(name);
        giveAll(name, now);
      }
      return undefined;
    },

    publish: ({ id: from }: Peer, post: Post, ttl: number, now: number): Problem | undefined => {
      const topic = enter(post.topic, from);
      if (topic === undefined) {
        return { code: -32000, message: "Topic service: Topic(NotParticipant)" };
      }
      const { length } = post.message;
      if (
        topic.kept.filter(({ until }) => until > now).length >= limits.messagesPerTopic ||
        (sizes.get(from) ?? 0) + length > limits.size / 20 ||
        total + length > limits.size
      ) {
        const message = "Too much waits here already for a side that is away";
        return { code: -32000, message, data: "MailboxFull" };
      }
      const until = now + Math.min(ttl * 1000, limits.keptFor);
      topic.kept = [...topic.kept, { ...post, from, at: now, until, to: undefined }];
      counted(from, length);
      giveAll(post.topic, now);
      return undefined;
    },

    /** The client says that it read what it was given under a number. */
    read: (peer: Peer, number: number, now: number) => {
      const message = peer.given.get(number);
      if (message === undefined) return;
      peer.given.delete(number);
      forget(message);
      give(peer, now);
    },

    leave,

    close: (peer: Peer, now: number) => {
      for (const name of peer.topics) leave(peer, name, now);
    },

    /** Forgets the messages whose time is over, and the topics nobody uses when there are many. */
    sweep: (now: number) => {
      for (const [name, topic] of topics) {
        for (const message of topic.kept) if (message.until <= now) forget(message);
        const isIdle = topic.kept.length + topic.peers.length === 0;
        if (isIdle && topics.size > TOPICS) topics.delete(name);
      }
    },
  };
};

export type Exchange = ReturnType<typeof make>;
