/**
 * The wallets of Reown's directory, in a list that is short until somebody asks for all of them:
 *
 * ```text
 * at first       the apps that have a session or a code: a page that was loaded again, and another tab,
 *                find the wallet that was picked. The directory is asked for nothing
 * more           a page of the directory after the other, in its order. What was loaded stays, and the
 *                next `more` goes on where one failed
 * a wallet       left out with no name, with no link that opens its app, and when it reads no code of
 *                version 2. Its id is the one that its extension announces, or else the one it has here
 * the project    its id is in the address of each request and of each picture. No failure has it, no
 *                log, no span and no store
 * ```
 */
import { ByteSize, Effect, Layer, Option, Redacted, Schema, Semaphore, Stream } from "effect";
import * as HttpClient from "effect/http/HttpClient";
import type { HttpClientError } from "effect/http/HttpClientError";
import * as Wallets from "@ethect/core/Wallets";
import * as Read from "../protocol/read.ts";
import type { App } from "./app.ts";
import * as List from "./list.ts";
import { Project, WalletConnect } from "./service.ts";

const DIRECTORY = "https://explorer-api.walletconnect.com/v3";
/** Where the picture of a wallet is, before its id. */
const PICTURES = `${DIRECTORY}/logo/md/`;
/** How many wallets a page has. */
const ENTRIES = 100;
/** The most pages that are asked for, whatever the server says: it has six of them. */
const PAGES = 50;
/** The most wallets that are read: a server may put more on a page than it was asked for. */
const MOST = PAGES * ENTRIES;

/** The most that is read of a page: one has 300 kB. A server may never end its answer. */
const SIZE = ByteSize.mebibytes(8);

/** A page of the directory. What is `Unknown` may be anything, and is read as such. */
const Page = Schema.Struct({
  listings: Schema.Record(Schema.String, Schema.Unknown),
  count: Schema.optionalKey(Schema.Unknown),
  total: Schema.optionalKey(Schema.Unknown),
});

/** An id: what a store, an address or a list can hold as it is. */
const Id = Schema.String.check(Schema.isPattern(/^[\w.-]{1,100}$/));

const Listing = Schema.Struct({
  id: Id,
  name: Schema.String,
  rdns: Schema.optionalKey(Schema.Unknown),
  image_id: Schema.optionalKey(Schema.Unknown),
  homepage: Schema.optionalKey(Schema.Unknown),
  app: Schema.optionalKey(Schema.Unknown),
  mobile: Schema.optionalKey(Schema.Unknown),
  sdks: Schema.optionalKey(Schema.Unknown),
});

const pageOf = Schema.decodeUnknownOption(Schema.fromJsonString(Page));
const listingOf = Schema.decodeUnknownOption(Listing);
const isId = Schema.is(Id);

/**
 * The ids of `@ethect/walletconnect/apps` that the directory does not say, by its own: Uniswap,
 * Ledger and imToken. An app that is in both is there once.
 */
const IDS = new Map([
  ["c03dfee351b6fcc421b4494ea33b9d4b92a984f87aa76d1663bb28705e95034a", "org.uniswap.app"],
  ["19177a98252e07ddfc9af2083ba8e07ef627cb6103467ffebb3f8f4205fd7927", "com.ledger.live"],
  ["ef333840daf915aafdc4a004525502d6d49d77bd9c65e0642dbaefb3c2893bef", "im.token.app"],
]);

/** A wallet of the directory as an app to list, or nothing when a person could do nothing with it. */
const appOf = (listing: unknown): ReadonlyArray<App> => {
  const read = Option.getOrUndefined(listingOf(listing));
  const link = Read.appLink(read?.mobile);
  if (read === undefined || link === undefined) return [];
  const { app, homepage, id, image_id: image, rdns, sdks } = read;
  const { name } = Read.metadata({ name: read.name });
  if (name.trim() === "") return [];
  // the first version of the protocol is over: its relay is gone
  if (Array.isArray(sdks) && !sdks.includes("sign_v2")) return [];
  const { android, ios } = Read.fields(app);
  const get = Object.entries({
    ios: Read.site(ios),
    android: Read.site(android),
    site: Read.site(homepage),
  }).filter(([, address]) => address !== "");
  return [
    {
      id: IDS.get(id) ?? (isId(rdns) ? rdns : id),
      name: name.trim(),
      link,
      ...(isId(image) && { icon: `${PICTURES}${image}` }),
      ...(get.length > 0 && { get: Object.fromEntries(get) }),
    },
  ];
};

/**
 * An app as a wallet to list. The server wants the project in the address of a picture: it is in the
 * one that is shown, and not in the app, which a store keeps with its session. One of an earlier page
 * may have it still.
 */
const listed =
  (project: string) =>
  (app: App): List.Listed => {
    if (!app.icon?.startsWith(PICTURES)) return List.phone(app);
    const icon = app.icon.replace(/\?.*$/, "");
    const [face] = List.phone(app);
    return [
      { ...face, icon: `${icon}?projectId=${project}` },
      { ...app, icon },
    ];
  };

const unreachable = (message: string) =>
  new Wallets.Error({ reason: { _tag: "Unreachable" }, message });

/** What came is no page of the directory. It says the status alone: the rest may repeat the address. */
const unexpected = (status: number) =>
  new Wallets.Error({
    reason: { _tag: "Unexpected" },
    message:
      status >= 200 && status < 300
        ? "The directory of WalletConnect answered something else than a list of wallets"
        : status >= 400 && status < 404
          ? `The directory of WalletConnect refused to answer, with HTTP status ${status}. The project id may be wrong, or not allow this site: see https://dashboard.reown.com`
          : `The directory of WalletConnect answered with HTTP status ${status}`,
  });

/** What the client says holds the request, and its address the id of the project: none of it is kept. */
const failed = ({ response }: HttpClientError) =>
  response === undefined
    ? unreachable("The directory of WalletConnect did not answer. The network may be away")
    : unexpected(response.status);

/**
 * The wallets of WalletConnect's directory, hundreds of them, as the last source of a list:
 * `Wallets.all([Wallets.browser, WalletConnect.apps(popular), WalletConnect.directory()])`. It has the
 * wallets that are connected, and loads the others when `Wallets.more` is run. Each is one like
 * those of `WalletConnect.apps`.
 *
 * It asks Reown's server, with the project id of `WalletConnect.layer`, which gives it as
 * `WalletConnect.Project`, and with the `HttpClient` in context.
 */
export const directory = (): Layer.Layer<
  Wallets.Wallets,
  never,
  WalletConnect | Project | HttpClient.HttpClient
> =>
  Layer.effect(Wallets.Wallets)(
    Effect.gen(function* () {
      const service = yield* WalletConnect;
      const project = Redacted.value((yield* Project).id);
      const phone = listed(project);
      const client = yield* HttpClient.HttpClient;
      const scope = yield* Effect.scope;
      const { add, changes, get } = yield* List.make;

      // Looked for each time the list is read, for another tab may have made a session. Nobody waits
      // for a store that is slow: a wallet that is found later is one more change of the list.
      const picked = service.picked.pipe(
        Effect.flatMap((apps) => add(apps.map(phone))),
        Effect.catch(({ message }) => Effect.logDebug(message)),
        Effect.forkIn(scope, { startImmediately: true }),
      );

      const load = (page: number) =>
        Effect.gen(function* () {
          const response = yield* client.get(`${DIRECTORY}/wallets`, {
            urlParams: { projectId: project, entries: ENTRIES, page, chains: "eip155:1" },
          });
          const wrong = unexpected(response.status);
          const text = yield* response.stream.pipe(
            Stream.mapError(failed),
            Stream.limitBytes(SIZE, () => Stream.fail(wrong)),
            Stream.decodeText,
            Stream.mkString,
          );
          const read = pageOf(text);
          return Option.isSome(read) ? read.value : yield* wrong;
        }).pipe(
          Effect.catchTag("HttpClientError", (error) => Effect.fail(failed(error))),
          Effect.timeoutOrElse({
            duration: "10 seconds",
            orElse: () =>
              Effect.fail(
                unreachable("The directory of WalletConnect did not answer in 10 seconds"),
              ),
          }),
          // the address of a request is in its span, and the id of the project in the address
          Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
        );

      const loading = yield* Semaphore.make(1);
      /** The page to ask for next, and none once the last one is there. */
      let next: number | undefined = 1;
      let left = MOST;
      const more = Effect.gen(function* () {
        while (next !== undefined) {
          const { count, listings, total } = yield* load(next);
          const found = Object.values(listings).slice(0, left);
          left -= found.length;
          yield* add(found.flatMap((listing) => appOf(listing).map(phone)));
          // How many there are is in one of these two, and how many this page has may be in the
          // other. When neither says more than the page, a page that is full may have one after it.
          const all = Math.max(Read.count(count) ?? 0, Read.count(total) ?? 0);
          const isLast =
            next === PAGES ||
            left === 0 ||
            found.length === 0 ||
            (all > found.length ? next * ENTRIES >= all : found.length < ENTRIES);
          next = isLast ? undefined : next + 1;
        }
      }).pipe(Semaphore.withPermit(loading));

      return {
        get: Effect.andThen(picked, get),
        changes: Stream.unwrap(Effect.as(picked, changes)),
        more,
      };
    }),
  );
