/** What a relay keeps, for whom, and for how long: with no socket and no clock. */
import { assert, describe, it } from "@effect/vitest";
import * as Exchange from "../../src/server/exchange.ts";

const HOUR = 3_600_000;
const limits = { keptFor: 24 * HOUR, messagesPerTopic: 100, size: 1e9, topicsPerSocket: 1000 };
const T = "0a".repeat(32);
const U = "0b".repeat(32);

const outcomeOf = (problem: Exchange.Problem | undefined) =>
  problem === undefined ? "done" : (problem.data ?? problem.message);

/** An exchange, at a time a test sets. */
const start = (more: Partial<typeof limits> = {}) => {
  const exchange = Exchange.make({ ...limits, ...more });
  const clock = { now: 1_798_069_190_000 };
  /** A client on a socket, and what it was given: the texts, and the numbers to say it read them. */
  const join = (id: string) => {
    const heard: Array<string> = [];
    const numbers: Array<number> = [];
    const peer = exchange.join(id, (number, { message }) => {
      heard.push(message);
      numbers.push(number);
    });
    return {
      peer,
      heard,
      follow: (...topics: ReadonlyArray<string>) => exchange.follow(peer, topics, clock.now),
      publish: (message: string, { topic = T, ttl = 300 } = {}) =>
        outcomeOf(exchange.publish(peer, { topic, message, tag: 1108 }, ttl, clock.now)),
      /** Says that it read the next `count` messages it was given. */
      read: (count = 1) =>
        numbers.splice(0, count).map((number) => exchange.read(peer, number, clock.now)),
      leave: (topic = T) => exchange.leave(peer, topic, clock.now),
      close: () => exchange.close(peer, clock.now),
    };
  };
  return { exchange, clock, join, sweep: () => exchange.sweep(clock.now) };
};

describe("what a relay keeps", () => {
  it("gives a message to the other client, and never to the one that wrote it", () => {
    const { join } = start();
    const [app, wallet] = [join("app"), join("wallet")];
    app.follow(T);
    app.publish("before");
    wallet.follow(T);
    app.publish("after");
    wallet.publish("back");
    assert.deepStrictEqual(wallet.heard, ["before", "after"]);
    assert.deepStrictEqual(app.heard, ["back"]);
  });

  it("is of the first two clients of a topic", () => {
    const { join } = start();
    const [app, wallet, third] = [join("app"), join("wallet"), join("third")];
    app.follow(T);
    wallet.follow(T);
    // it is told that all is well, and hears nothing
    assert.isUndefined(third.follow(T));
    app.publish("secret");
    assert.deepStrictEqual(third.heard, []);
    assert.include(third.publish("me too"), "NotParticipant");
    assert.deepStrictEqual(app.heard, []);
    // even when the two are away
    app.close();
    wallet.close();
    third.follow(T);
    assert.deepStrictEqual(third.heard, []);
    const again = join("wallet");
    again.follow(T);
    assert.deepStrictEqual(again.heard, ["secret"]);
  });

  it("gives a message again until it is read", () => {
    const { join } = start();
    const [app, wallet] = [join("app"), join("wallet")];
    wallet.follow(T);
    app.publish("one");
    app.publish("two");
    assert.deepStrictEqual(wallet.read(), [true]);
    wallet.close();
    const next = join("wallet");
    next.follow(T);
    assert.deepStrictEqual(next.heard, ["two"]);
    next.read();
    next.close();
    const last = join("wallet");
    last.follow(T);
    assert.deepStrictEqual(last.heard, []);
  });

  it("takes no word for a message it did not give", () => {
    const { exchange, join } = start();
    const [app, wallet] = [join("app"), join("wallet")];
    wallet.follow(T);
    app.publish("one");
    assert.isFalse(exchange.read(app.peer, 1, 0));
    assert.deepStrictEqual(wallet.read(), [true]);
  });

  it("gives the messages of a client to the socket that asked last, then to the one that is left", () => {
    const { join } = start();
    const [app, first, second] = [join("app"), join("wallet"), join("wallet")];
    first.follow(T);
    app.publish("one");
    second.follow(T);
    app.publish("two");
    assert.deepStrictEqual(first.heard, ["one"]);
    assert.deepStrictEqual(second.heard, ["one", "two"]);
    // the first one says too late that it read it: it is of the other now
    assert.deepStrictEqual(first.read(), [false]);
    second.read();
    second.leave();
    assert.deepStrictEqual(first.heard, ["one", "two"]);
    app.publish("three");
    assert.deepStrictEqual(first.heard, ["one", "two", "three"]);
    // to ask again moves it to the end
    second.follow(T);
    first.follow(T);
    app.publish("four");
    assert.strictEqual(first.heard.at(-1), "four");
    assert.notInclude(second.heard, "four");
  });

  it("forgets a message when its time is over, or that of the relay", () => {
    const { clock, join } = start({ keptFor: HOUR });
    const [app, wallet] = [join("app"), join("wallet")];
    app.publish("short", { ttl: 300 });
    app.publish("long", { ttl: 30 * 24 * 3600 });
    clock.now += 299_999;
    wallet.follow(T);
    assert.deepStrictEqual(wallet.heard, ["short", "long"]);
    wallet.close();
    clock.now += 1;
    const next = join("wallet");
    next.follow(T);
    assert.deepStrictEqual(next.heard, ["long"]);
    next.close();
    clock.now += HOUR - 300_000;
    const last = join("wallet");
    last.follow(T);
    assert.deepStrictEqual(last.heard, []);
  });

  it("takes so many messages in a topic, and more once some are read or over", () => {
    const { clock, join } = start({ messagesPerTopic: 2 });
    const [app, wallet] = [join("app"), join("wallet")];
    assert.deepStrictEqual(
      ["one", "two", "three"].map((text) => app.publish(text)),
      ["done", "done", "MailboxFull"],
    );
    // another topic has room
    assert.strictEqual(app.publish("one", { topic: U }), "done");
    wallet.follow(T);
    wallet.read();
    assert.strictEqual(app.publish("three"), "done");
    assert.strictEqual(app.publish("four"), "MailboxFull");
    clock.now += 300_000;
    assert.strictEqual(app.publish("four"), "done");
  });

  it("keeps so much of one client, and so much in all", () => {
    // what one may leave: two messages of 1,000 characters, which count for 2,000 each
    const { clock, join, sweep } = start({ size: 80_000 });
    const text = "m".repeat(1000);
    const app = join("app");
    assert.deepStrictEqual(
      [1, 2, 3].map(() => app.publish(text)),
      ["done", "done", "MailboxFull"],
    );
    // 19 others leave as much
    const others = Array.from({ length: 20 }, (_, index) => join(`other ${index}`));
    const left = others.map((other, index) => {
      const topic = index.toString(16).padStart(64, "0");
      return [other.publish(text, { topic }), other.publish(text, { topic })];
    });
    assert.deepStrictEqual(left.flat().filter((one) => one === "MailboxFull").length, 2);
    assert.deepStrictEqual(left.at(-1), ["MailboxFull", "MailboxFull"]);
    // what is over is counted until the next round
    clock.now += 300_000;
    sweep();
    assert.strictEqual(others.at(-1)!.publish(text, { topic: U }), "done");
    assert.strictEqual(app.publish(text), "done");
  });

  it("counts an attestation, and a message that is short", () => {
    const { exchange, join } = start({ size: 40_000 });
    const app = join("app");
    const post = { topic: T, message: "", tag: 1, attestation: "a".repeat(1000) };
    assert.isUndefined(exchange.publish(app.peer, post, 300, 0));
    assert.strictEqual(exchange.publish(app.peer, post, 300, 0)?.data, "MailboxFull");
    const other = join("other");
    assert.deepStrictEqual(
      ["", "", ""].map((text) => other.publish(text, { topic: U })),
      ["done", "done", "MailboxFull"],
    );
  });

  it("gives a client a megabyte ahead, and goes on as it reads", () => {
    const { join } = start();
    const [app, wallet] = [join("app"), join("wallet")];
    const text = "m".repeat(99_000);
    wallet.follow(T, U);
    for (let index = 0; index < 25; index++) app.publish(text, { topic: index % 2 ? T : U });
    assert.lengthOf(wallet.heard, 10);
    wallet.read(4);
    // not before half of it is read
    assert.lengthOf(wallet.heard, 10);
    wallet.read(1);
    assert.lengthOf(wallet.heard, 15);
    wallet.read(10);
    wallet.read(10);
    assert.lengthOf(wallet.heard, 25);
  });

  it("gives a message that is longer than all it gives ahead", () => {
    const { join } = start();
    const [app, wallet] = [join("app"), join("wallet")];
    wallet.follow(T);
    app.publish("m".repeat(2_000_000));
    app.publish("next");
    assert.lengthOf(wallet.heard, 1);
    wallet.read();
    assert.lengthOf(wallet.heard, 2);
  });

  it("goes on with the other topics of a client that leaves the one it did not read", () => {
    const { join } = start();
    const [app, wallet, tab] = [join("app"), join("wallet"), join("wallet")];
    const text = "m".repeat(99_000);
    wallet.follow(T, U);
    for (let index = 0; index < 10; index++) app.publish(text);
    app.publish("other", { topic: U });
    assert.notInclude(wallet.heard, "other");
    // another socket of the same client takes the topic, so this one has room
    tab.follow(T);
    assert.include(wallet.heard, "other");
    assert.lengthOf(tab.heard, 10);

    app.publish("more", { topic: U });
    tab.follow(U);
    assert.notInclude(tab.heard, "more");
    tab.leave(T);
    assert.include(tab.heard, "more");
  });

  it("takes back what was not read of the topic that is left, and nothing of the others", () => {
    const { join } = start();
    const [app, wallet] = [join("app"), join("wallet")];
    wallet.follow(T, U);
    app.publish("of T");
    app.publish("of U", { topic: U });
    wallet.leave(T);
    wallet.follow(U);
    assert.deepStrictEqual(wallet.heard, ["of T", "of U"]);
    assert.deepStrictEqual(wallet.read(2), [false, true]);
  });

  it("gives nothing to a socket that is gone", () => {
    const { join } = start();
    const [app, wallet] = [join("app"), join("wallet")];
    const text = "m".repeat(99_000);
    wallet.follow(T, U);
    for (let index = 0; index < 10; index++) app.publish(text);
    app.publish("other", { topic: U });
    wallet.close();
    assert.lengthOf(wallet.heard, 10);
    app.publish("one more", { topic: U });
    assert.lengthOf(wallet.heard, 10);
  });

  it("follows so many topics on one socket", () => {
    const { join } = start({ topicsPerSocket: 2 });
    const wallet = join("wallet");
    assert.isUndefined(wallet.follow(T, U));
    // the same ones again are no more
    assert.isUndefined(wallet.follow(T, U, T));
    assert.strictEqual(wallet.follow("0c".repeat(32))?.data, "TopicLimitExceeded");
    wallet.leave();
    assert.isUndefined(wallet.follow("0c".repeat(32)));
  });

  it("forgets the topics nobody uses once there are many, the oldest first", () => {
    const { join, sweep } = start();
    const [app, wallet, third] = [join("app"), join("wallet"), join("third")];
    const name = (index: number) => index.toString(16).padStart(64, "0");
    // T is of two, U is followed, and the first of the others has a message
    for (const one of [app, wallet]) {
      one.follow(T);
      one.leave(T);
    }
    app.follow(U);
    wallet.follow(U);
    app.publish("kept", { topic: name(0) });
    sweep();
    for (let index = 1; index < 100_000; index++) {
      app.follow(name(index));
      app.leave(name(index));
    }
    // it is still of two
    third.follow(T);
    assert.include(third.publish("mine"), "NotParticipant");
    third.follow(name(1));
    app.follow(name(2));
    app.leave(name(2));
    sweep();
    // 100,002 were known, and these two were used last
    assert.include(third.publish("mine"), "NotParticipant");
    assert.include(third.publish("mine", { topic: U }), "NotParticipant");
    wallet.follow(name(0));
    assert.deepStrictEqual(wallet.heard, ["kept"]);
    // the one that was used longest ago is anybody's again
    for (const id of ["one", "two"])
      assert.strictEqual(join(id).publish("x", { topic: name(3) }), "done");
  });
});
