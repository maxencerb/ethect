/**
 * No test asks anything of another machine. This file is in the `setupFiles` of each suite: a test that
 * opens a connection to a host that is not this machine fails, and says which host. The connection is
 * refused before the name is looked up.
 *
 * It sees the process of the tests: `fetch`, `WebSocket`, `node:http`, and happy-dom, which uses that. It
 * does not see a process that a test starts. A browser says it with `leaves`.
 */
import { Socket } from "node:net";
import { afterAll, afterEach } from "vite-plus/test";

/** What was refused, until a test says it. This file runs again for each test file of a worker. */
export const refused: Array<Error> = ((
  globalThis as { askedElsewhere?: Array<Error> }
).askedElsewhere ??= []);

/** Whether a host is this machine: the name in a URL, an address with or without its brackets. */
export const isHere = (host: string) =>
  /^(localhost|.+\.localhost|127(\.\d+){3}|0\.0\.0\.0|\[?::1?\]?|::ffff:127(\.\d+){3})$/.test(host);

/** The test that runs fails, since it asked this host. */
export const leaves = (host: string): Error => {
  const error = new Error(`A test asked ${host}, which is not this machine`);
  refused.push(error);
  return error;
};

/** Where `connect` goes: it takes `(port, host)`, `(options)`, the path of a socket, or an array of them. */
const hostOf = ([first, second]: ReadonlyArray<unknown>): string => {
  if (Array.isArray(first)) return hostOf(first);
  if (typeof first === "object" && first !== null) {
    return (first as { readonly host?: string }).host ?? "localhost";
  }
  return typeof second === "string" ? second : "localhost";
};

// oxlint-disable-next-line typescript/unbound-method
const { connect } = Socket.prototype;
if (connect.name !== "connectHere") {
  Socket.prototype.connect = function connectHere(this: Socket, ...args: Array<never>) {
    const host = hostOf(args);
    return isHere(host) ? Reflect.apply(connect, this, args) : this.destroy(leaves(host));
  };
}

const none = () => {
  const [error] = refused.splice(0);
  if (error !== undefined) throw error;
};
afterEach(none);
afterAll(none);
