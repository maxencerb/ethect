import { Duration } from "effect";

/**
 * What a relay takes, so that one client cannot use all of it, and all of them together no more than
 * is said here.
 */
export interface Limits {
  /**
   * The length of a message, in characters. Default as Reown's: 399,000 for a request, and 106,496
   * for anything else. No frame is read that is longer than a million, whatever this says.
   */
  readonly message?: number;
  /** How long a message is kept at most, whatever it asks for. Default seven days. */
  readonly keptFor?: Duration.Input;
  /**
   * How far ahead a token may expire. The relay allows a minute more for clocks that disagree.
   * A client writes its end itself: a day for WalletConnect. Default seven days.
   */
  readonly tokenLife?: Duration.Input;
  /** How many messages wait in a topic. Default 100. */
  readonly messagesPerTopic?: number;
  /**
   * How much waits here in all, in characters. Default 200 million. One client may leave a
   * twentieth of it for others, and each message counts for 1,000 more than its length.
   */
  readonly size?: number;
  /**
   * How much may have passed to readers that did not say yet that they read it, once there is no
   * room left in `size`, in characters. Default 100 million. Above, the one that has had a message
   * for the longest time is let go: what it was given waits for its next socket, if there is room.
   */
  readonly unacknowledged?: number;
  /** How many sockets are open at a time. Default 10,000. Above, a client is told to come back. */
  readonly sockets?: number;
  /** How many of them one client has. Default 100. */
  readonly socketsPerClient?: number;
  /** How many topics there are in all. Default 500,000. */
  readonly topics?: number;
  /** How many topics one socket follows. Default 1,000. */
  readonly topicsPerSocket?: number;
  /**
   * How many requests a second one socket may send: above, it is read more slowly. Default 50. A
   * list of topics counts for more than one, and so does a long message.
   */
  readonly requestsPerSecond?: number;
}

/** The limits of a relay, each with its default where none was given. */
export const complete = (given: Limits = {}) => ({
  message: given.message,
  keptFor: Duration.toMillis(given.keptFor ?? "7 days"),
  tokenLife: Duration.toSeconds(given.tokenLife ?? "7 days"),
  messagesPerTopic: given.messagesPerTopic ?? 100,
  size: given.size ?? 200_000_000,
  unacknowledged: given.unacknowledged ?? 100_000_000,
  sockets: given.sockets ?? 10_000,
  socketsPerClient: given.socketsPerClient ?? 100,
  topics: given.topics ?? 500_000,
  topicsPerSocket: given.topicsPerSocket ?? 1000,
  requestsPerSecond: given.requestsPerSecond ?? 50,
});
