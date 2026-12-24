import { Option, Predicate } from "effect";

/**
 * Whether the page is open in the browser of Coinbase's own app: its provider says so, or the
 * browser names itself. A getter of the page or of the wallet may throw: that says nothing.
 */
export const inApp = (
  page: Window | undefined = globalThis.window as Window | undefined,
  provider?: unknown,
): boolean =>
  Option.getOrElse(
    Option.liftThrowable(() => {
      if (page === undefined) return false;
      const asked = provider ?? (page as { readonly ethereum?: unknown }).ethereum;
      return (
        (Predicate.isObjectOrArray(asked) && Reflect.get(asked, "isCoinbaseBrowser") === true) ||
        (page.navigator?.userAgent ?? "").includes("CoinbaseWalletRN/")
      );
    })(),
    () => false,
  );
