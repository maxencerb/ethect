/**
 * Three wallets and two networks that exist on this page alone. Nobody answers for the wallets: they
 * say yes, or no, by themselves after a second or two. The nodes answer from memory. No request
 * leaves the page.
 */
import { Effect, Layer, Option, Stream, SubscriptionRef } from "effect";
import { type Chain, Eip1193, Transport, Wallets } from "@ethect/core";
import { base, mainnet } from "@ethect/core/chains";

const hex = (value: number | bigint) => `0x${value.toString(16)}`;

const icon = (colour: string, drawing: string) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><path fill="${colour}" d="M0 0h32v32H0z"/>${drawing}</svg>`,
  )}`;

// --- the wallets -------------------------------------------------------------------------------

interface Refusal {
  readonly code: number;
  readonly message: string;
}

const no = Effect.fail<Refusal>({ code: 4001, message: "The user rejected the request" });

/** A wallet, and how it answers: when it is asked to connect, and for all that comes after. */
const wallet = Effect.fnUntraced(function* ({
  account,
  answer,
  can = {},
  connect,
  ...face
}: Omit<Wallets.Wallet, "provider"> & {
  readonly account: string;
  /** What it says that it can do, on every network (EIP-5792). */
  readonly can?: object;
  readonly connect: Effect.Effect<void, Refusal>;
  readonly answer: Effect.Effect<void, Refusal>;
}) {
  let accounts: ReadonlyArray<string> = [];
  let chainId: string = hex(mainnet.id);
  const { emit, provider } = yield* Eip1193.make((method, params) => {
    switch (method) {
      case "eth_accounts":
        return Effect.succeed(accounts);
      case "eth_chainId":
        return Effect.succeed(chainId);
      case "eth_requestAccounts":
        return Effect.map(connect, () => (accounts = [account]));
      case "wallet_getCapabilities":
        return Effect.succeed({ "0x0": can });
      case "personal_sign":
        return Effect.as(answer, `0x${"5a".repeat(65)}`);
      case "wallet_switchEthereumChain":
        return Effect.map(answer, () => {
          [{ chainId }] = params as [{ chainId: string }];
          emit("chainChanged", chainId);
          return null;
        });
      default:
        return Effect.fail({ code: 4200, message: `${face.name} has no ${method}` });
    }
  });
  const made: Wallets.Wallet = {
    ...face,
    provider: Effect.succeed(provider),
    disconnect: Effect.sync(() => {
      accounts = [];
    }),
  };
  return made;
});

const yesWallet = wallet({
  id: "yes",
  name: "Yes Wallet",
  icon: icon("#107155", '<path fill="none" stroke="#fff" stroke-width="4" d="m8 17 6 6L25 10"/>'),
  kind: "extension",
  account: "0xc0ffee00000000000000000000000000000000ee",
  can: { atomic: { status: "supported" }, paymasterService: { supported: true } },
  connect: Effect.sleep("1500 millis"),
  // long enough for the page to say which wallet to look at
  answer: Effect.sleep("3 seconds"),
});

const nopeWallet = wallet({
  id: "nope",
  name: "Nope Wallet",
  icon: icon(
    "#bd284d",
    '<path fill="none" stroke="#fff" stroke-width="4" d="m9 9 14 14M23 9 9 23"/>',
  ),
  kind: "extension",
  account: "0xbad000000000000000000000000000000000bad0",
  connect: Effect.andThen(Effect.sleep("1500 millis"), no),
  answer: no,
});

/** The app of a phone, which scans the code of the page after a while. */
const phoneWallet = Effect.gen(function* () {
  const shows = yield* SubscriptionRef.make(Option.none<Wallets.Shown>());
  const hide = SubscriptionRef.set(shows, Option.none());
  const isClosed = SubscriptionRef.changes(shows).pipe(
    Stream.filter(Option.isNone),
    Stream.runHead,
  );
  const code: Wallets.Shown = {
    _tag: "Code",
    // a phone that really scans it finds this page
    uri: location.origin + location.pathname,
    cancel: hide,
  };
  const made = yield* wallet({
    id: "phone",
    name: "Phone Wallet",
    icon: icon(
      "#1168a6",
      '<path fill="none" stroke="#fff" stroke-width="3" d="M10.500 5.500h11v21h-11zM14 22h4"/>',
    ),
    kind: "phone",
    account: "0xfacade0000000000000000000000000000facade",
    connect: SubscriptionRef.set(shows, Option.some(code)).pipe(
      Effect.andThen(Effect.raceFirst(Effect.sleep("6 seconds"), Effect.andThen(isClosed, no))),
      Effect.ensuring(hide),
    ),
    answer: Effect.sleep("3 seconds"),
  });
  return { ...made, shows: SubscriptionRef.changes(shows), cancel: hide } satisfies Wallets.Wallet;
});

/** Layer: the wallets of the page. */
export const MadeUpWallets = Layer.unwrap(
  Effect.map(Effect.all([yesWallet, phoneWallet, nopeWallet]), Wallets.of),
);

// --- the networks ------------------------------------------------------------------------------

/** A network where every account has the same balance. */
const network = <C extends Chain.Chain>(chain: C, balance: bigint) =>
  Effect.map(
    Eip1193.make((method) => {
      switch (method) {
        case "eth_chainId":
          return Effect.succeed(hex(chain.id));
        case "eth_getBalance":
          return Effect.succeed(hex(balance));
        default:
          return Effect.fail({ code: -32601, message: `This node has no ${method}` });
      }
    }),
    ({ provider }) => chain.pipe(Transport.eip1193(provider)),
  );

/** Layer: the networks of the page, each with its node. */
export const MadeUpNetworks = Layer.unwrap(
  Effect.map(
    Effect.all([network(mainnet, 1_840000000000000000n), network(base, 52000000000000000n)]),
    Transport.chains,
  ),
);
