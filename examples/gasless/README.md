# gasless

An account made with a finger or a face, that deposits USDC in a vault. No wallet to install, and no
ether to hold: the app pays the gas, or the person does in USDC. A second device can join the
account later. React, and a small server.

```sh
vp install
cd examples/gasless && vp run dev
```

You need [Foundry](https://getfoundry.sh). `dev` builds the library, then starts a local chain, the
page, its server, and a gas service that stands in for the one you would buy. Nothing leaves your
machine. "A friend sends me 100 USDC", at the bottom of the page, gives you something to deposit.

Open `http://localhost:…`, and not `127.0.0.1`: a passkey is for a domain, and an IP address is none.

To see a second device on one machine, open the page in another browser.

## What to look at

| File                                     | Shows                                                                                          |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------- |
| [`src/operation.ts`](src/operation.ts)   | what a deposit costs before it is signed, the gas in USDC, and what is sent                    |
| [`src/device.ts`](src/device.ts)         | a passkey that is made, kept, and found again                                                  |
| [`src/activity.ts`](src/activity.ts)     | what was signed, kept until it is known how it ended: a reload goes on                         |
| [`src/Devices.tsx`](src/Devices.tsx)     | the first device, that lets another one in                                                     |
| [`src/Joining.tsx`](src/Joining.tsx)     | the second device, that waits with a code                                                      |
| [`src/errors.ts`](src/errors.ts)         | each failure, in words                                                                         |
| [`src/server/gas.ts`](src/server/gas.ts) | what the app pays for: the calls of its own page, for its own accounts, up to three limits     |
| [`src/server/api.ts`](src/server/api.ts) | the passkeys, which the browser says once, and who joined, which the server reads on the chain |

`dev/` and `contracts/` are the local chain and its gas service. You can skip them.

## How a second device gets in

1. It makes a passkey of its own, and shows a code. The code comes from the public key.
2. The person types the code on the first device, which signs that the new passkey is an owner.
3. The second device shows the address of the account that let it in. The person says it is theirs.

Nobody has to trust the server in between: a passkey put in place of the other has another code.
Each device can then spend everything on its own.

## What a real deployment needs

- **A domain and HTTPS.** Passkeys made on one domain never work on another. Choose it before your
  first user, and give `rpId` to `Passkey.create` if the app is to move between subdomains.
- **A gas service** that sends and pays on your chain, for entry point 0.6, and that takes USDC as
  Pimlico does (`pimlico_getTokenQuotes`). Its URL holds your key: it stays on the server.
- **Limits.** `src/server/main.ts` has three: 10 operations a day for each account, 0.02 ether for one,
  and 0.5 ether a day for everybody. Above them, a person pays in USDC. Set the same in the policy of
  the service: it holds when your server is wrong, and it alone bounds what the service signs before
  the gas is known (`isFinal`). Such an operation is counted as the dearest.
- **One header, if another server gives the page:** `Content-Security-Policy: frame-ancestors 'none'`.
  This one sends it. Without it, another site can show the page under its own.
- **A backup of the database.** The browser says a public key once. Without it, an account cannot be
  found again.
- **A chain with cheap gas.** The page is for Ethereum, whose addresses the local chain has. On Base
  a deposit costs a cent or less: change the chain in `src/ethect.ts` and in `src/server/main.ts`,
  the two addresses in `src/contracts.ts`, and the word "Ethereum" in `src/AccountPage.tsx`.

```sh
VITE_RPC_URL=https://… vp build        # a node that the page may ask: its URL is public
RPC_URL=https://… GAS_SERVICE_URL=https://… GAS_POLICY=sp_… node src/server/main.ts
```

`PORT` is 3000 and `DATABASE` is `data/gasless.db` when you leave them out.

## What it leaves out

- **Removing a device**, as one that was lost. The contract has `removeOwnerAtIndex`, which any other
  device can sign.
- **A sign-in.** The server knows an account by its passkey, and keeps nothing else about anybody.
  A page that shows private data needs a session: see [`sign-in`](../sign-in).
- **A limit on how many accounts one visitor makes.** Each has its operations a day, so somebody can
  make many, and spend the budget of the day alone. A session, or a limit by address of the visitor
  (`HttpMiddleware.rateLimit`), ends that.
- **A fork of mainnet** in the tests, which the other pages have.

## Tests

```sh
vp test                                # the server, then what a person does, in a headless Chromium
```

Chromium plays the passkeys too, with its virtual authenticator. It is installed once:
`bunx playwright install chromium`.
