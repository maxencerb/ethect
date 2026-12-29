---
"@ethect/core": minor
---

**`Connection.waiting` says what waits for the person in their wallet, and what the page has to show for it.**

**What breaks**

| Before | Now |
| --- | --- |
| A `Connection.Connection` of your own had `get`, `changes`, `connect`, … | It has `waiting` too: `Stream.make(Option.none())` when it has nothing to say |

**New**

- **[`Connection.waiting`](https://ethect.dev/reference/connection/waiting/)** is a stream: the wallet is asked to connect, to sign a message, to pay, to change chain, or to show a token. A request that the program gave up is not in it.

  ```ts
  // `for` is "Connect", "Sign", "Send", "Switch" or "Watch"
  const banner = Connection.waiting.pipe(
    Stream.map(Option.match({ onNone: () => "", onSome: (waiting) => words[waiting.for] })),
    Stream.runForEach((text) => Effect.sync(() => render(text))),
  );
  ```

- **[`shows`](https://ethect.dev/reference/wallets/#what-the-page-shows-for-a-wallet)** of a wallet is what the page has to draw: a code to scan, the button of a window that the browser refused, or the link of an app. `Connection.waiting` gives it with the request it is for.
