import { Effect, Schema } from "effect";
import { Command, Component, Head, UiSchema } from "effect/ui";
import { Html, HtmlHead } from "effect/ui/html";
import { Address, Connection } from "@ethect/core";
import { AddressAvatar, WalletButton } from "@ethect/ui";
import { version } from "@ethect/ui/package.json";
import "@ethect/ui/styles.css";
import { Action } from "./Action.ts";
import { Name, networkOf } from "./actions.ts";
import { Change, cssOf, languages, Look } from "./look.ts";
import { Icon, Landscape, Mark } from "./pictures.ts";
import "./style.css";
import "./scene.css";
import { Yours } from "./Yours.ts";

/** Who is connected, as far as the page needs to know. */
const Here = Schema.Struct({ address: Address.schema, chainId: Schema.Number });

const Message = UiSchema.TaggedEnum({
  Connected: { here: Here },
  Moved: { chainId: Schema.Number },
  Left: {},
  ChangedLook: { change: Change },
});

/** For the next visit: the server draws the page with it. */
const Keep = Command.make("Keep", { args: { look: Look } }, ({ look }) =>
  Effect.sync(() => {
    const text = encodeURIComponent(JSON.stringify(look));
    document.cookie = `look=${text}; path=/; max-age=31536000; samesite=lax; secure`;
    return Component.noop;
  }),
);

const DOCS = "https://ethect.dev";
const SOURCE = "https://github.com/maxencerb/ethect/tree/main/apps/app";
const RELEASES = "https://github.com/maxencerb/ethect/releases";
/** Opens this page in Safe{Wallet}. `vp dev` has a page that plays it. */
const IN_A_SAFE = import.meta.env.DEV
  ? "/stand-ins/safe.html"
  : "https://app.safe.global/share/safe-app?appUrl=https%3A%2F%2Fconnect.ethect.dev&chain=base";

const kinds = [
  {
    icon: "code",
    title: "Extensions",
    about: "MetaMask, Rabby and any other one that this browser has.",
  },
  {
    icon: "phone",
    title: "Phones",
    about: "A code to scan. On the phone itself, the app opens.",
  },
  {
    icon: "key",
    title: "Passkeys",
    about: "Coinbase Wallet, with a finger or a face. Nothing to install.",
  },
  {
    icon: "shield",
    title: "Safes",
    about: "Open the page inside Safe{Wallet}: it finds the Safe around it.",
    href: IN_A_SAFE,
  },
] as const;

const inShort = (address: Address.Address) => {
  const whole = Address.checksum(address);
  return `${whole.slice(0, 6)}…${whole.slice(-4)}`;
};

/** The account of the last visit, which the server read. */
const hereOf = (connection: Connection.State): typeof Here.Type | null => {
  if (connection._tag !== "Reconnecting") return null;
  const { accounts, chainId } = connection;
  return accounts[0] === undefined ? null : { address: accounts[0], chainId };
};

export const App = Html.component({
  name: "App",
  props: Schema.Struct({
    /** What the server knows from the last visit. */
    connection: Connection.State,
    look: Look,
  }),
  model: Schema.Struct({ here: Schema.NullOr(Here), look: Look }),
  message: Message,
}).make({
  init: ({ props: { connection, look } }) => ({ here: hereOf(connection), look }),
  update: {
    Connected: ($, { here }) => $.evolve({ here }),
    Moved: ($, { chainId }) => $.evolve({ here: (here) => here && { ...here, chainId } }),
    Left: ($) => $.evolve({ here: null }),
    ChangedLook: ($, { change }) => {
      const look = { ...$.model.look, ...change };
      return $.evolve({ look }).run(Keep.make({ look }));
    },
  },
  head: ({ model: { look } }) => [
    Head.title("ethect connect: every wallet, one button"),
    HtmlHead.lang("en"),
    HtmlHead.style(cssOf(look), { key: "look" }),
  ],
  view: (h, { here, look }) => {
    return h.div(
      h.header(
        h.div.class("wide").children(
          h.a
            .class("wordmark")
            .attrs({ href: DOCS, "aria-label": "ethect.dev" })
            .children(Mark(h, 32), h.span("ethect")),
          h.span.class("page").children("connect"),
          h.nav(
            h.a.attr("href", `${DOCS}/ui/guides/button/`).children("Docs"),
            h.a.attr("href", SOURCE).children("Source"),
          ),
          WalletButton(h, {
            props: {
              initial: h.props.connection,
              language: languages[look.language],
              show: look.show,
              networkButton: look.networkButton,
            },
            onEmit: {
              Connected: ({ accounts, chainId }) =>
                Message.Connected({ here: { address: accounts[0], chainId } }),
              SwitchedNetwork: ({ chainId }) => Message.Moved({ chainId }),
              Disconnected: () => Message.Left(),
            },
          }),
        ),
      ),
      h.main(
        h.section.class("hero").children(
          Landscape(h),
          h.div.class("wide").children(
            h.div(
              h.a
                .class("release")
                .attr("href", RELEASES)
                .children(`@ethect/ui ${version}`, Icon(h, "external", 13)),
              h.h1("Every wallet, ", h.span("one button.")),
              h.p(
                "Connect the wallet that you have. Then see what a page does with it, and the few lines that do it.",
              ),
              h.p
                .class("links")
                .children(
                  h.a
                    .attr("href", `${DOCS}/ui/guides/button/`)
                    .children("Add it to your page", Icon(h, "arrow", 16)),
                  h.a.attr("href", SOURCE).children("Source of this one", Icon(h, "external", 16)),
                ),
            ),
            h.aside(
              // Another account or network is another element: what it does when it comes starts again.
              h.div
                .key(here === null ? "nobody" : `${here.address} ${here.chainId}`)
                .class(here === null ? "peak" : "peak glad")
                .attr("aria-hidden", "true")
                .children(Icon(h, "spark", 21), Mark(h, 96), Icon(h, "spark", 13)),
              h.h2("What this page knows of you"),
              here === null
                ? h.p.class("who").children("Nobody is connected.")
                : h.div.class("who").children(
                    // The policy of the page refuses a `style` in its HTML: the CSS makes it round.
                    AddressAvatar(h, { address: here.address, size: 56 }).attr("style", undefined),
                    h.strong(inShort(here.address)),
                    h.span(
                      networkOf(here.chainId)?.name ?? "A network that this page does not have",
                    ),
                  ),
              h.p(
                here === null ? "Connect, then reload" : "Reload the page",
                ": the server draws your account before any script runs. It is in a cookie of your browser, and the server keeps nothing.",
              ),
            ),
          ),
        ),
        h.section(
          h.ul
            .class("wide kinds")
            .children(
              kinds.map((kind) =>
                h.li
                  .key(kind.title)
                  .children(
                    Icon(h, kind.icon, 22),
                    h.h3(kind.title),
                    h.p(kind.about),
                    "href" in kind &&
                      h.a
                        .attr("href", kind.href)
                        .children("Open it in a Safe", Icon(h, "external", 14)),
                  ),
              ),
            ),
        ),
        h.section.class("chapter first").children(
          h.div.class("wide").children(
            h.p.class("kicker").children("Use it"),
            h.h2("What a page does ", h.span("with a wallet.")),
            h.p
              .class("lead")
              .children("Each button runs the code next to it, on the wallet that you connect."),
            Name.literals.map((name) =>
              Action(h, {
                key: name,
                props: { name, chainId: here?.chainId },
              }),
            ),
          ),
        ),
        h.section.class("chapter mist").children(
          h.div.class("wide").children(
            h.p.class("kicker").children("Make it yours"),
            h.h2("The same button, ", h.span("your colours.")),
            h.p
              .class("lead")
              .children(
                "Watch the button at the top of the page, and what it opens. Your browser keeps the look in a cookie.",
              ),
            Yours(h, {
              props: { look },
              onEmit: { Changed: ({ change }) => Message.ChangedLook({ change }) },
            }),
          ),
        ),
      ),
      h.footer(
        h.div
          .class("wide")
          .children(
            h.a
              .class("wordmark")
              .attrs({ href: DOCS, "aria-label": "ethect.dev" })
              .children(Mark(h, 30), h.span("ethect")),
            h.nav(
              h.a.attr("href", `${DOCS}/ui/guides/button/`).children("Docs"),
              h.a.attr("href", SOURCE).children("GitHub"),
              h.a.attr("href", "https://www.npmjs.com/package/@ethect/ui").children("npm"),
            ),
            h.small("MIT license"),
          ),
      ),
    );
  },
});
