/** What a relay keeps, for whom, and for how long: with no socket and no clock. */
import { assert, describe, it } from "@effect/vitest";
import { vi } from "vite-plus/test";
import { cases } from "../../../core/test/harness/night.ts";
import * as Exchange from "../../src/server/exchange.ts";

const HOUR = 3_600_000;
const limits = {
  keptFor: 24 * HOUR,
  messagesPerTopic: 100,
  size: 1e9,
  topics: 500_000,
  topicsPerSocket: 1000,
  unacknowledged: 1e9,
};
const T = "0a".repeat(32);
const U = "0b".repeat(32);

/** A topic for each number. */
const nameOf = (index: number) => index.toString(16).padStart(64, "0");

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
    const state = { isLetGo: false };
    const peer = exchange.join(
      id,
      (number, { message }) => {
        heard.push(message);
        numbers.push(number);
      },
      () => (state.isLetGo = true),
    );
    return {
      peer,
      heard,
      state,
      follow: (...topics: ReadonlyArray<string>) => exchange.follow(peer, topics, clock.now),
      publish: (message: string, { topic = T, ttl = 300 } = {}) =>
        outcomeOf(exchange.publish(peer, { topic, message, tag: 1108 }, ttl, clock.now)),
      /** Says that it read the next `count` messages it was given. */
      read: (count = 1) =>
        numbers.splice(0, count).map((number) => exchange.read(peer, number, clock.now)),
      leave: (topic = T) => exchange.leave(peer, [topic], clock.now),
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

  it("gives no number again after a restart: a late answer would be for another message", () => {
    const numbersOf = (later: number) => {
      const { clock, join } = start();
      clock.now += later;
      const [app, wallet] = [join("app"), join("wallet")];
      wallet.follow(T);
      for (let count = 0; count < 50; count++) app.publish("one");
      return [...wallet.peer.given.keys()];
    };
    const [before, after] = [numbersOf(0), numbersOf(1000)];
    assert.lengthOf(new Set([...before, ...after]), 100);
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

  it("goes back to the socket that asked last of those that are left, also when it asked twice", () => {
    const { join } = start();
    const app = join("app");
    const [one, two, three] = [join("wallet"), join("wallet"), join("wallet")];
    for (const socket of [one, two, one, three]) socket.follow(T);
    three.close();
    assert.strictEqual(app.publish("next"), "done");
    assert.deepStrictEqual([one.heard, two.heard], [["next"], []]);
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
    wallet.close();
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
    join("wallet").follow(T);
    // 19 others leave as much, each for someone who is away
    const others = Array.from({ length: 20 }, (_, index) => join(`other ${index}`));
    const left = others.map((other, index) => {
      const topic = nameOf(index);
      other.follow(topic);
      const reader = join(`reader ${index}`);
      reader.follow(topic);
      reader.close();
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

  it("looks through what waits for a socket once a request, however many topics it names", () => {
    const { clock, exchange, join } = start();
    const [app, wallet, tab] = [join("app"), join("wallet"), join("wallet")];
    const names = Array.from({ length: 60 }, (_, index) => nameOf(index));
    wallet.follow(T, ...names);
    // the second one waits: the socket is behind
    app.publish("m".repeat(400_000));
    app.publish("m".repeat(900_000));
    const looked = vi.spyOn(wallet.peer.topics, Symbol.iterator);
    exchange.leave(wallet.peer, names.slice(0, 30), clock.now);
    assert.isAtMost(looked.mock.calls.length, 1);
    looked.mockClear();
    tab.follow(...names.slice(30));
    assert.isAtMost(looked.mock.calls.length, 1);
    assert.lengthOf(wallet.heard, 1);
    wallet.read();
    assert.lengthOf(wallet.heard, 2);
  });

  it("takes back what was not read of the topic that is left, and nothing of the others", () => {
    const { join } = start();
    const [app, wallet] = [join("app"), join("wallet")];
    wallet.follow(T, U);
    app.publish("of T");
    app.publish("of U", { topic: U });
    wallet.leave(T);
    assert.deepStrictEqual(wallet.heard, ["of T", "of U"]);
    assert.deepStrictEqual(wallet.read(2), [false, true]);
  });

  it("gives what was not read again when its topic is followed again", () => {
    const { join } = start();
    const [app, wallet] = [join("app"), join("wallet")];
    wallet.follow(T);
    app.publish("read");
    app.publish("not read");
    wallet.read();
    wallet.follow(T);
    wallet.leave(T);
    wallet.follow(T);
    assert.deepStrictEqual(wallet.heard, ["read", "not read", "not read", "not read"]);
    // under a new number each time: the ones before are of nothing now
    assert.deepStrictEqual(wallet.read(3), [false, false, true]);
    wallet.follow(T);
    assert.lengthOf(wallet.heard, 4);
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

  it("gives a socket nothing of a topic that is on a later one", () => {
    const { join } = start();
    const [app, asleep, awake] = [join("app"), join("wallet"), join("wallet")];
    asleep.follow(T);
    const all = ["1", "2", "3", "4", "5", "6", "7", "8"];
    for (const one of all) app.publish(one.repeat(299_000));
    // the phone is back on another socket, and the first one is not closed yet
    awake.follow(T);
    while (awake.read().length > 0);
    assert.deepStrictEqual(
      awake.heard.map(([one]) => one),
      all,
    );
    assert.lengthOf(asleep.heard, 3);
  });

  it("gives a socket the place of what is over, though it was never read", () => {
    const { clock, join, sweep } = start();
    const [app, wallet] = [join("app"), join("wallet")];
    wallet.follow(T);
    for (let count = 0; count < 12; count++) app.publish("m".repeat(99_000), { ttl: 30 });
    app.publish("next");
    assert.lengthOf(wallet.heard, 10);
    clock.now += 30_000;
    sweep();
    assert.strictEqual(wallet.heard.at(-1), "next");
    assert.lengthOf(wallet.heard, 11);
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

  it("has so many topics, and goes on with those it has", () => {
    const { join } = start({ topics: 3 });
    const [app, wallet] = [join("app"), join("wallet")];
    app.follow(T, U);
    assert.strictEqual(wallet.follow(nameOf(1), nameOf(2))?.data, "RelayFull");
    assert.isUndefined(wallet.follow(T, U, nameOf(1), nameOf(1)));
    assert.strictEqual(app.publish("a", { topic: nameOf(2) }), "RelayFull");
    assert.strictEqual(app.publish("a"), "done");
    assert.deepStrictEqual(wallet.heard, ["a"]);
    wallet.leave(nameOf(1));
    assert.isUndefined(app.follow(nameOf(2)));
  });

  // a fifth of all the topics there may be is remembered: a hundred here
  it("forgets a topic nobody uses when it is left, once there are many", () => {
    const { join } = start({ topics: 500 });
    const [app, wallet, third] = [join("app"), join("wallet"), join("third")];
    // T is of two, and the first of the others has a message
    for (const one of [app, wallet]) {
      one.follow(T);
      one.leave(T);
    }
    app.publish("kept", { topic: nameOf(0) });
    for (let index = 1; index < 110; index++) {
      app.follow(nameOf(index));
      app.leave(nameOf(index));
    }
    // it is still of two
    third.follow(T);
    assert.include(third.publish("mine"), "NotParticipant");
    wallet.follow(nameOf(0));
    assert.deepStrictEqual(wallet.heard, ["kept"]);
    // of the many, the last ones are anybody's again
    for (const id of ["one", "two"])
      assert.strictEqual(join(id).publish("x", { topic: nameOf(109) }), "done");
    assert.strictEqual(join("one").publish("x", { topic: nameOf(3) }), "done");
    assert.include(join("two").publish("x", { topic: nameOf(3) }), "NotParticipant");
  });

  it("forgets the topics nobody uses at each round, those used longest ago first", () => {
    const { clock, join, sweep } = start({ topics: 500 });
    const [app, wallet, third] = [join("app"), join("wallet"), join("third")];
    for (const one of [app, wallet]) {
      one.follow(T);
      one.leave(T);
    }
    app.follow(U);
    wallet.follow(U);
    for (let index = 0; index < 101; index++) {
      const [text, ttl] = index === 1 ? ["kept", 300] : ["over soon", 30];
      app.publish(text, { topic: nameOf(index), ttl });
    }
    app.follow(nameOf(2));
    app.leave(nameOf(2));
    clock.now += 30_000;
    sweep();
    // U is followed, 1 has a message, and T was there before all others
    assert.include(third.publish("mine", { topic: U }), "NotParticipant");
    wallet.follow(nameOf(1));
    assert.deepStrictEqual(wallet.heard, ["kept"]);
    // three were too many: T, and the first two of the others that nobody uses. 2 was used again
    const claimed = (topic: string) => ["one", "two"].map((id) => join(id).publish("x", { topic }));
    for (const topic of [T, nameOf(0), nameOf(3)]) {
      assert.deepStrictEqual(claimed(topic), ["done", "done"]);
    }
    for (const topic of [nameOf(2), nameOf(4)]) {
      assert.include(claimed(topic)[1], "NotParticipant");
    }
  });
});

describe("a relay that is full", () => {
  const text = "m".repeat(1000);
  /** Two clients of a topic, one of them away, so that its messages wait. */
  const waiting = (join: ReturnType<typeof start>["join"], index: number, count = 2) => {
    const topic = nameOf(index);
    const [from, to] = [join(`from ${index}`), join(`to ${index}`)];
    to.follow(topic);
    to.close();
    return Array.from({ length: count }, () => from.publish(text, { topic }));
  };

  it("forgets first what was left where nobody else ever was, the oldest first", () => {
    const { join } = start({ size: 80_000 });
    assert.deepStrictEqual(waiting(join, 100), ["done", "done"]);
    // strangers take the rest, 38 messages of 2,000 each
    for (let index = 0; index < 19; index++) {
      const stranger = join(`stranger ${index}`);
      for (const one of ["first", "second"])
        assert.strictEqual(stranger.publish(one.padEnd(1000), { topic: nameOf(index) }), "done");
    }
    assert.deepStrictEqual(waiting(join, 101, 1), ["done"]);
    const heardBy = (id: string, index: number) => {
      const late = join(id);
      late.follow(nameOf(index));
      return late.heard.map((message) => message.trim());
    };
    // it took the place of one, and of no more
    assert.deepStrictEqual(heardBy("late", 0), ["second"]);
    assert.deepStrictEqual(heardBy("late", 1), ["first", "second"]);
    assert.deepStrictEqual(heardBy("to 100", 100), [text, text]);
    assert.deepStrictEqual(heardBy("to 101", 101), [text]);
  });

  it("keeps what was left where a second client came since", () => {
    const { join } = start({ size: 80_000 });
    const app = join("app");
    assert.strictEqual(app.publish(text), "done");
    const wallet = join("wallet");
    wallet.follow(T);
    wallet.close();
    const strangers = Array.from({ length: 40 }, (_, index) => join(`stranger ${index}`));
    strangers.forEach((one, index) => {
      assert.strictEqual(one.publish(text, { topic: nameOf(index) }), "done");
    });
    const again = join("wallet");
    again.follow(T);
    assert.deepStrictEqual(again.heard, [text]);
  });

  it("passes a message to a side that is there, and refuses one for a side that is away", () => {
    const { join, clock, sweep } = start({ size: 80_000, messagesPerTopic: 2 });
    const all = Array.from({ length: 20 }, (_, index) => waiting(join, index));
    assert.deepStrictEqual([...new Set(all.flat())], ["done"]);
    const [app, wallet] = [join("app"), join("wallet")];
    wallet.follow(T);
    app.follow(U);
    for (let count = 0; count < 5; count++) assert.strictEqual(app.publish(text), "done");
    assert.lengthOf(wallet.heard, 5);
    wallet.read(3);
    wallet.close();
    assert.strictEqual(app.publish(text), "MailboxFull");
    // there was no room for the two it did not read once it was gone
    const again = join("wallet");
    again.follow(T);
    assert.lengthOf(again.heard, 0);
    // with room, they stay
    assert.strictEqual(app.publish("one"), "done");
    clock.now += 299_000;
    assert.strictEqual(app.publish("two"), "done");
    assert.strictEqual(app.publish("three"), "done");
    assert.strictEqual(app.publish("four"), "done");
    clock.now += 1000;
    sweep();
    again.close();
    const last = join("wallet");
    last.follow(T);
    // two in a topic, as for any other
    assert.deepStrictEqual(last.heard, ["two", "three"]);
  });

  it("passes no message to a side that is there and does not read", () => {
    const { join } = start({ size: 4_000_000 });
    const [app, other, wallet] = [join("app"), join("other"), join("wallet")];
    wallet.follow(T, U);
    const long = "m".repeat(99_000);
    // a twentieth of it all is two of these. The others are on the socket, and count for nobody
    for (let count = 0; count < 10; count++) assert.strictEqual(app.publish(long), "done");
    assert.strictEqual(app.publish(long), "MailboxFull");
    // one that waits keeps those after it waiting, however short
    assert.strictEqual(other.publish(long, { topic: U }), "done");
    assert.lengthOf(wallet.heard, 10);
    assert.strictEqual(app.publish("short"), "MailboxFull");
    wallet.read(5);
    assert.strictEqual(wallet.heard.at(-1), long);
    assert.strictEqual(app.publish("short"), "done");
    assert.strictEqual(wallet.heard.at(-1), "short");
  });

  it("passes no message before those that wait for the same side", () => {
    // one client may leave two millions of characters
    const { join } = start({ size: 40_000_000 });
    const [app, wallet] = [join("app"), join("wallet")];
    wallet.follow(T);
    const publish = (thousands: number) => app.publish("m".repeat(thousands * 1000 - 1000));
    for (let count = 0; count < 8; count++) assert.strictEqual(publish(100), "done");
    // too long for what the socket still takes, so it waits, and the rest behind it
    assert.strictEqual(publish(300), "done");
    assert.strictEqual(publish(900), "done");
    assert.lengthOf(wallet.heard, 8);
    // the socket would take this one
    assert.strictEqual(app.publish("short"), "MailboxFull");
  });

  it("counts a message once, however often its reader comes and goes", () => {
    const { join } = start({ size: 80_000 });
    const app = join("app");
    assert.strictEqual(app.publish(text), "done");
    for (let count = 0; count < 3; count++) {
      const wallet = join("wallet");
      wallet.follow(T);
      assert.deepStrictEqual(wallet.heard, [text]);
      wallet.close();
    }
    assert.strictEqual(app.publish(text), "done");
    assert.strictEqual(app.publish(text), "MailboxFull");
  });

  it("keeps what passed without room for as long as a socket has it", () => {
    const { join } = start({ size: 80_000 });
    const [app, wallet, reader] = [join("app"), join("wallet"), join("reader")];
    app.follow(T);
    wallet.follow(T);
    for (let count = 0; count < 2; count++) app.publish(text, { topic: U });
    assert.strictEqual(app.publish("passed"), "done");
    app.leave();
    // there is room by the time the socket closes
    reader.follow(U);
    reader.read(2);
    wallet.close();
    const again = join("wallet");
    again.follow(T);
    assert.deepStrictEqual(again.heard, ["passed"]);
  });

  it("forgets what passed without room when the next socket of its reader does not take it", () => {
    const { join } = start({ size: 4_000_000 });
    const [app, first, second] = [join("app"), join("wallet"), join("wallet")];
    first.follow(T);
    second.follow(U);
    for (let count = 0; count < 10; count++) app.publish("m".repeat(99_000), { topic: U });
    assert.strictEqual(app.publish("passed"), "done");
    assert.deepStrictEqual(first.heard, ["passed"]);
    second.follow(T);
    second.read(10);
    assert.notInclude(second.heard, "passed");
    // and the next one stays
    assert.strictEqual(app.publish("next"), "done");
    assert.include(second.heard, "next");
  });
});

describe("readers that do not say that they read", () => {
  const text = "m".repeat(9000);
  /** A relay with no room left, and one that passes ten messages of ten thousand to readers. */
  const full = () => {
    const it = start({ size: 20_000, unacknowledged: 100_000 });
    const app = it.join("app");
    const reader = (index: number, id = `reader ${index}`) => {
      const socket = it.join(id);
      socket.follow(nameOf(index));
      return socket;
    };
    return {
      ...it,
      app,
      reader,
      pass: (index: number) => app.publish(text, { topic: nameOf(index) }),
    };
  };

  it("are let go when so much has passed, who has a message for the longest time first", () => {
    const { pass, reader } = full();
    const readers = Array.from({ length: 10 }, (_, index) => reader(index));
    for (const index of readers.keys()) assert.strictEqual(pass(index), "done");
    // the first one says so, and the second one does not
    readers[0]!.read();
    assert.strictEqual(pass(0), "done");
    assert.strictEqual(pass(0), "done");
    assert.deepStrictEqual(
      readers.map(({ state }) => state.isLetGo),
      readers.map((_, index) => index === 1),
    );
    // it is there no more, and there was no room for what it had
    assert.strictEqual(pass(1), "MailboxFull");
    const again = reader(1);
    assert.lengthOf(again.heard, 0);
    assert.strictEqual(pass(1), "done");
  });

  it("have what they were given on their next socket, when there is room", () => {
    const { join } = start({ size: 4_000_000, unacknowledged: 250_000 });
    const publish = (id: string, topic: string) => {
      const from = join(id);
      return (count: number) =>
        Array.from({ length: count }, (_, at) => from.publish(`${at}`.padEnd(99_000), { topic }));
    };
    const [one, two] = [join("one"), join("two")];
    one.follow(T);
    two.follow(U);
    // two of a client are counted, a twentieth of it all. Two more pass
    publish("a", T)(4);
    one.read(2);
    assert.deepStrictEqual(publish("b", U)(3), ["done", "done", "done"]);
    assert.deepStrictEqual([one.state.isLetGo, two.state.isLetGo], [true, false]);
    const next = join("one");
    next.follow(T);
    assert.deepStrictEqual(
      next.heard.map((text) => text.trim()),
      ["2", "3"],
    );
  });

  it("are given no message that they are let go for: it is refused, and not kept", () => {
    const { pass, reader } = full();
    const one = reader(1);
    for (let count = 0; count < 10; count++) assert.strictEqual(pass(1), "done");
    assert.strictEqual(pass(1), "MailboxFull");
    assert.isTrue(one.state.isLetGo);
    assert.lengthOf(reader(1).heard, 0);
  });

  it("keep no message out that is longer than all that may pass: it is refused", () => {
    const { app, reader } = full();
    const [one, two] = [reader(1), reader(2)];
    assert.strictEqual(app.publish(text, { topic: nameOf(1) }), "done");
    assert.strictEqual(app.publish("m".repeat(200_000), { topic: nameOf(2) }), "MailboxFull");
    assert.deepStrictEqual([one.state.isLetGo, two.state.isLetGo], [false, false]);
  });
});

describe("two clients that come and go", () => {
  /** Numbers that are the same for a seed (mulberry32). */
  const randomOf = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let next = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    next = (next + Math.imul(next ^ (next >>> 7), 61 | next)) ^ next;
    return ((next ^ (next >>> 14)) >>> 0) / 2 ** 32;
  };

  /** By day, enough of them for each fault that was put in. */
  const ROUNDS = cases({ day: 300, night: 10_000 });
  const seed = Number(process.env["SEED"] ?? Math.floor(Math.random() * 2 ** 31));

  it(`read each message once and in order, whatever they do (SEED=${seed})`, () => {
    const random = randomOf(seed);
    const pick = <A>(list: ReadonlyArray<A>) => list[Math.floor(random() * list.length)]!;
    for (let round = 0; round < ROUNDS; round++) {
      const { exchange, clock, join } = start();
      const [app, topics] = [join("app"), [T, U]];
      /** The sockets of the wallet, and those that read: the others are dead, and not closed yet. */
      let sockets: ReadonlyArray<ReturnType<typeof join>> = [];
      const read = new Map<string, Array<number>>(topics.map((topic) => [topic, []]));
      const sent = new Map<string, number>(topics.map((topic) => [topic, 0]));
      /** The latest socket reads one message. The topics it follows are on no later one. */
      const step = (socket: ReturnType<typeof join>) => {
        const [first] = socket.peer.given;
        if (first === undefined) return false;
        const [number, message] = first;
        read.get(message.topic)!.push(Number.parseInt(message.message, 10));
        return exchange.read(socket.peer, number, clock.now);
      };
      for (let turn = 0; turn < 30; turn++) {
        const [what, topic] = [random(), pick(topics)];
        if (what < 0.5) {
          const count = sent.get(topic)! + 1;
          sent.set(topic, count);
          const text = String(count).padEnd(pick([10, 90_000, 390_000]));
          assert.strictEqual(app.publish(text, { topic }), "done");
        } else if (what < 0.65) {
          const socket = join("wallet");
          sockets = [...sockets, socket];
          socket.follow(...pick([[T], [U], [T, U], [U, T]]));
        } else if (what < 0.75 && sockets.length > 0) {
          pick(sockets).follow(topic);
        } else if (what < 0.8 && sockets.length > 0) {
          pick(sockets).leave(topic);
        } else if (what < 0.9 && sockets.length > 0) {
          const gone = pick(sockets);
          sockets = sockets.filter((socket) => socket !== gone);
          gone.close();
        } else if (sockets.length > 0) step(pick(sockets));
      }
      const last = join("wallet");
      last.follow(T, U);
      while (step(last));
      for (const topic of topics) {
        const all = Array.from({ length: sent.get(topic)! }, (_, index) => index + 1);
        assert.deepStrictEqual(read.get(topic), all, `round ${round}`);
      }
    }
  }, 60_000);
});
