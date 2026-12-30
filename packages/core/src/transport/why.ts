/** Why a request was not answered, and what a failure keeps of the error that says it. */

/**
 * What a failure keeps of an error met on the way to a URL: its tag, its code, and what it says
 * without the URL. The error itself is left behind, since it holds the request it was for.
 */
class Kept extends globalThis.Error {
  readonly _tag: string;
  /** What the system calls it, such as `ECONNREFUSED`. */
  declare readonly code?: string | number;
  constructor(tag: string, message: string, code: string | number | undefined, cause: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this._tag = tag;
    if (code !== undefined) this.code = code;
    // as the name of an error is: read, and not listed among its fields
    Object.defineProperty(this, "name", { value: tag });
    // where this copy was made says nothing of the failure
    this.stack = `${tag}: ${message}`;
  }
  toJSON(): unknown {
    return { _tag: this._tag, message: this.message, code: this.code, cause: this.cause };
  }
}

const has = <Key extends string>(value: unknown, key: Key): value is Record<Key, unknown> =>
  typeof value === "object" && value !== null && key in value;

const tagOf = (error: unknown): string => {
  if (has(error, "_tag") && typeof error._tag === "string") return error._tag;
  if (has(error, "name") && typeof error.name === "string") return error.name;
  return typeof error;
};

/** What an error says. One of several attempts says nothing itself: each of them does. */
const messageOf = (error: unknown): string => {
  const said = has(error, "message") && typeof error.message === "string" ? error.message : "";
  return said === "" && has(error, "errors") && Array.isArray(error.errors)
    ? error.errors.map(messageOf).join(", ")
    : said;
};

/**
 * Why a request was not answered, as whoever knows says it: `connect ECONNREFUSED 127.0.0.1:8545`.
 * A runtime says `fetch failed`, and the reason is the last cause of that. The event of a socket has
 * its reason in `error`.
 */
export const whyOf = (error: unknown, level = 0): string => {
  const under = has(error, "cause") ? error.cause : has(error, "error") ? error.error : undefined;
  const cause = under !== undefined && level < depth ? whyOf(under, level + 1) : "";
  return cause === "" ? explained(typeof error === "string" ? error : messageOf(error)) : cause;
};

/** What Chrome, Safari and Firefox say of a request that has no answer, whatever the reason is. */
const untold = /^(?:Failed to fetch|Load failed|NetworkError when)/;

/** What OpenSSL says, between its numbers and the file it says it in. */
const tls = /:SSL routines:[^:]*:([^:]+):/;

/** The words of a platform that say too little, or too much, in words of ours. */
const explained = (said: string): string => {
  if (untold.test(said)) {
    return `${said} (a page is told no more: the console of the browser says whether the node was out of reach, or CORS keeps this site from it)`;
  }
  const reason = tls.exec(said)?.[1];
  if (reason === undefined) return said;
  return reason === "wrong version number"
    ? "the server does not speak TLS there: its URL may start with http://, or ws://"
    : `TLS, ${reason}`;
};

const codeOf = (error: unknown): string | number | undefined =>
  has(error, "code") && (typeof error.code === "string" || typeof error.code === "number")
    ? error.code
    : undefined;

// As deep as an error of the platform goes: the client's, the runtime's, the system's.
const depth = 4;

/** An error as a failure keeps it, each of its texts written with `write`. */
export const kept =
  (write: (text: string) => string) =>
  (error: unknown, level = 0): unknown => {
    if (typeof error === "string") return write(error);
    if (error === undefined || level === depth) return undefined;
    return new Kept(
      tagOf(error),
      write(messageOf(error)),
      codeOf(error),
      kept(write)(has(error, "cause") ? error.cause : undefined, level + 1),
    );
  };
