/**
 * A wallet of a test in the list of a page, as an extension is there (EIP-6963): it announces
 * itself, and again each time the page asks.
 */
import { Effect, type Scope } from "effect";
import * as SecureRandom from "effect/crypto/SecureRandom";
import type { Announcement, TestWallet } from "./TestWallet.ts";

const uuids = new WeakMap<TestWallet, string>();
const random = SecureRandom.make(SecureRandom.randomBytesUnsafe);

/**
 * One id for the session of a wallet, however often it is announced, as EIP-6963 wants it. A page
 * over HTTP has no `crypto.randomUUID`.
 */
const uuidOf = (wallet: TestWallet) => {
  const known = uuids.get(wallet);
  if (known !== undefined) return Effect.succeed(known);
  return Effect.tap(random.uuidV4(), (uuid) => Effect.sync(() => uuids.set(wallet, uuid)));
};

const ICON = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><rect width="96" height="96" rx="24" fill="#6b7280"/><path d="M22 32h52v34H22z" fill="#fff"/><circle cx="62" cy="49" r="5" fill="#6b7280"/></svg>',
)}`;

/**
 * Announces a wallet to the page, as one that is installed does (EIP-6963): at once, and each
 * time the page asks for its wallets, until the scope closes. `Wallets.browser` lists it, and so
 * does any other library. Where there is no page, it does nothing.
 */
export const announce = (
  wallet: TestWallet,
  { id = wallet.wallet.id, name = wallet.wallet.name, icon = ICON }: Announcement = {},
): Effect.Effect<void, never, Scope.Scope> =>
  Effect.gen(function* () {
    if (typeof window === "undefined") return;
    const page = window;
    const info = Object.freeze({ uuid: yield* uuidOf(wallet), name, icon, rdns: id });
    const detail = Object.freeze({ info, provider: wallet.provider });
    const say = () =>
      void page.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail }));
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        page.addEventListener("eip6963:requestProvider", say);
        say();
      }),
      () => Effect.sync(() => page.removeEventListener("eip6963:requestProvider", say)),
    );
  });
