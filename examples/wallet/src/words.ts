import { Result } from "effect";
import { Address, type Chain } from "@ethect/core";
import { Siwe } from "@ethect/core/siwe";
import { Wallet } from "@ethect/walletconnect/wallet";
import { chains } from "./ethect.ts";

/** A question, as the person reads it before they say yes. */
export interface Words {
  /** The largest line of the screen. It has no word of the app in it: an app may write anything. */
  readonly title: string;
  readonly warnings: ReadonlyArray<string>;
  readonly facts: ReadonlyArray<readonly [name: string, value: string]>;
  /** What the app wrote, for the box that says so. */
  readonly quote?: string;
  /** The button to say yes with. There is none when a yes could do nothing. */
  readonly yes?: string;
}

export const chainOf = (chainId: number): Chain.Chain | undefined =>
  chains.find(({ id }) => id === chainId);

/** `0x7099…79C8`. Two addresses can look the same this way: the whole one is always beside it. */
export const short = (address: Address.Address) =>
  Address.checksum(address).replace(/^(.{6}).*(.{4})$/, "$1…$2");

/** What an app says of itself, cut to a line. */
const cut = (text: string) => (text.length > 60 ? `${text.slice(0, 60)}…` : text);

/** Who asks. Nobody has checked a word of it, and the page has to say so. */
export const who = ({ name, url }: Wallet.Metadata) => {
  const site = Wallet.visible(url);
  return { name: `“${cut(name) || "no name"}”`, site: cut(site) || "it does not say" };
};

/** The host of an address, in letters nobody can mistake: `xn--…` for one in another alphabet. */
const hostOf = (url: string) => Result.getOrUndefined(Result.try(() => new URL(url).host));

/** An app that wants to connect, and what it would get. It gets nothing when the two share no chain. */
export const connecting = (
  { app, optional, required }: Wallet.Proposal,
  session: Wallet.Approved | undefined,
): Words => {
  const { name, site } = who(app);
  const others = [...required.chainIds, ...optional.chainIds]
    .filter((id) => chainOf(id) === undefined)
    .join(", ");
  const facts = [
    ["It calls itself", name],
    ["It says its site is", site],
  ] as const;
  if (session === undefined) {
    return {
      title: "This app cannot use your wallet",
      warnings: [
        others
          ? `It asks for a chain this wallet does not have: ${others}`
          : "It needs something this wallet does not do",
      ],
      facts,
    };
  }
  const shared = chains.filter(({ id }) => session.accounts.some(({ chainId }) => chainId === id));
  return {
    title: "Connect an app to your wallet?",
    warnings: [
      "Nobody has checked who it is. Say yes only if this is the page you took the link from",
    ],
    facts: [
      ...facts,
      ["It will see", "your address, and what it holds"],
      [
        "It may ask you",
        `to sign and to pay on ${shared.map((chain) => chain.name).join(" and ")}. You are asked each time`,
      ],
      ...(others ? [["Not on this wallet", `chain ${others}`] as const] : []),
    ],
    yes: "Connect",
  };
};

/** A message to sign: a text, a sign-in, or bytes that are no text. */
export const message = (
  { from, message, text }: Extract<Wallet.Ask, { readonly _tag: "Message" }>,
  app: Wallet.Metadata,
): Words => {
  if (text === undefined || text.trim() === "") {
    return {
      title: "Sign something nobody can read",
      warnings: ["These bytes are no text. Say yes only if you know what they are for"],
      facts: [],
      quote: message,
      yes: "Sign anyway",
    };
  }
  const signIn = Siwe.parseResult(text);
  if (Result.isFailure(signIn)) {
    return {
      title: "Sign a message",
      warnings: ["Whoever has the signature can show that you agreed to this text"],
      facts: [],
      quote: text,
      yes: "Sign",
    };
  }
  const { address, domain } = signIn.success;
  const host = hostOf(`https://${domain}`) ?? "a site with no name";
  const warnings: Array<string> = [];
  // The signature opens an account there, whoever asked for it.
  if (host !== hostOf(app.url)) {
    warnings.push(`The app says it is another site: ${who(app).site}. It could sign in as you`);
  }
  if (address.toLowerCase() !== from) warnings.push("It is for another account than yours");
  return {
    title: `Sign in to ${host}`,
    warnings,
    facts: [],
    quote: text,
    yes: warnings.length > 0 ? "Sign in anyway" : "Sign in",
  };
};
