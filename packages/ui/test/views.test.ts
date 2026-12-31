// @vitest-environment happy-dom
/** What is read, and what is pressed, in every state of the gallery. */
import { afterEach, assert, describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import type { Wallets } from "@ethect/core";
import type { View } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import * as data from "../gallery/data.ts";
import * as frames from "../gallery/frames.ts";
import { Step } from "../src/headless/list.def.ts";
import { WalletCode } from "../src/headless/WalletCode.ts";
import type { Look } from "../src/internal/props.ts";
import * as locales from "../src/locales.ts";
import { WalletButton } from "../src/WalletButton.ts";
import { WalletList } from "../src/WalletList.ts";
import { page, showing } from "./app.ts";
import { draw } from "./drawn.ts";
import { reconnecting } from "./states.ts";

afterEach(() => {
  document.body.replaceChildren();
});

type Drawn = Readonly<Record<string, Locator.Node>>;

type Frames<Name extends keyof typeof frames> = (typeof frames)[Name] extends (
  frame: infer F,
  ...rest: any
) => unknown
  ? Readonly<Record<string, F>>
  : never;
/** States of each component, by a name for each. */
interface Moments {
  readonly buttons?: Frames<"button">;
  readonly lists?: Frames<"list">;
  readonly accounts?: Frames<"account">;
  readonly networks?: Frames<"network">;
  readonly requests?: Frames<"request">;
}

/** Every state, by the id of its frame, or others that no frame shows. */
const states = (
  look: Look = {},
  { buttons = {}, lists = {}, accounts = {}, networks = {}, requests = {} }: Moments = frames,
): Drawn => {
  const panel = { ...look, canClose: true };
  const all = <F extends { readonly on?: string }>(
    record: Readonly<Record<string, F>>,
    scene: (frame: F, device: typeof data.computer) => { readonly root: Locator.Node },
  ) =>
    Object.entries(record).map(([id, frame]) => [
      id,
      scene(frame, frame.on === "phone" ? data.iPhone : data.computer).root,
    ]);
  return Object.fromEntries([
    ...all(buttons, (frame, device) =>
      HtmlScene.start(frames.button(frame, device), Object.assign({}, look, frame.props)),
    ),
    ...all(lists, (frame, device) => {
      const scene = HtmlScene.start(frames.list(frame, device), { ...panel, ...frame.props });
      return frame.model.state?.waiting?.shows?._tag === "Code"
        ? scene.givenChild(WalletCode, { code: data.secret })
        : scene;
    }),
    ...all(accounts, (frame) =>
      HtmlScene.start(frames.account(frame), { ...panel, ...frame.props }),
    ),
    ...all(networks, (frame, device) =>
      HtmlScene.start(frames.network(frame, device), { ...panel, ...frame.props }),
    ),
    ...all(requests, (frame, device) => HtmlScene.start(frames.request(frame, device), look)),
  ]);
};
const inEnglish = states();

const textsOf = ({ children = [], text }: Locator.Node): ReadonlyArray<string> => {
  const texts = text === undefined ? children.flatMap(textsOf) : [text];
  // what may go on in the next line is one text
  return children.some(({ tag }) => tag === "wbr") ? [texts.join("")] : texts;
};
const isControl = ({ tag = "" }: Locator.Node) => ["a", "button", "input", "summary"].includes(tag);
/** What Tab goes through, in its order. */
const controlsOf = (state: Locator.Node) =>
  Locator.elements(state)
    .filter((node) => isControl(node) && node.attrs?.["disabled"] === undefined)
    .map((node) =>
      (node.attrs?.["aria-label"] ?? textsOf(node).join(" ")).replace(/\s+/g, " ").trim(),
    );

describe.each(Object.values(locales))("in $locale", (language) => {
  const all = Object.entries(states({ language }));

  it("each control has a name, and no two of a state have the same", () => {
    for (const [id, state] of all) {
      const names = controlsOf(state);
      expect([id, names.filter((name, at) => name === "" || names.indexOf(name) !== at)]).toEqual([
        id,
        [],
      ]);
    }
  });

  it("a panel has one title, and its name is that title", () => {
    for (const [id, state] of all) {
      const elements = HtmlLocator.accessibleElements(state);
      const named = (...roles: ReadonlyArray<string>) =>
        elements.filter(({ role }) => roles.includes(role)).map(({ name }) => name);
      expect([id, named("heading")]).toEqual([id, named("region", "dialog")]);
    }
  });

  it("the arrow back comes first, then the cross, then the rest", () => {
    const { "nav.back": back, "nav.close": close } = language;
    for (const [id, state] of all) {
      const names = controlsOf(state);
      const first = names.filter((name) => name === back || name === close);
      expect([id, names.slice(0, first.length)]).toEqual([
        id,
        [back, close].filter((name) => names.includes(name)),
      ]);
    }
  });

  it("a name that goes the other way stands apart from the words around it", () => {
    // "WalletConnect" is also what a wallet works with, in a sentence.
    const names = [...data.some, ...data.strange]
      .filter(({ id }) => id !== data.anyWallet.id)
      .map(({ name }) => name.replace(" (passkey)", ""))
      .concat(data.alice.name!, data.treasury.name!)
      .filter((name) => language === locales.ar || /\p{Script=Arabic}/u.test(name));
    const isIn = (text: string) => names.some((name) => text.includes(name));
    const loose = (node: Locator.Node): ReadonlyArray<string> =>
      node.text !== undefined
        ? isIn(node.text) || /0x|\bETH\b/.test(node.text)
          ? [node.text]
          : []
        : node.tag === "bdi" || node.attrs?.["class"]?.includes("ethect-sr") === true
          ? []
          : (node.children ?? []).flatMap(loose);
    for (const [id, state] of all)
      if (id !== "W10-unknown") expect([id, loose(state)]).toEqual([id, []]);
  });
});

it("an address and an amount are written from left to right, in Arabic too", () => {
  const isNumber = (node: Locator.Node) => /^(0x|<?[\d.,]+\s\w+$)/.test(Locator.textOf(node));
  const written = Object.values(states({ language: locales.ar }))
    .flatMap((state) => Locator.elements(state))
    .filter((node) => node.tag === "bdi" && isNumber(node));
  expect(written.length).toBeGreaterThan(10);
  for (const { attrs } of written) expect(attrs?.["dir"]).toBe("ltr");
});

it("a link to a page opens beside this one, and a link to an app opens nothing else", () => {
  const links = Object.values(inEnglish)
    .flatMap((state) => Locator.elements(state))
    .filter((node) => node.tag === "a");
  const opened = links.map(({ attrs }) => [attrs?.["href"]?.split(":")[0], attrs?.["target"]]);
  expect(new Set(opened.map(String))).toEqual(new Set(["https,_blank", "rainbow,", "metamask,"]));
  for (const { attrs } of links.filter(({ attrs }) => attrs?.["target"] !== undefined))
    expect(attrs?.["rel"]).toBe("noopener noreferrer");
});

it("the wallet of the last visit, asked with no window, has nobody wait for an answer", () => {
  const waiting = { id: 1, wallet: data.metaMask.id, for: "Connect", shows: null } as const;
  const state = data.changed(data.here, { connection: data.reconnecting, waiting });
  const { root } = HtmlScene.start(
    frames.button({ about: "", model: { state } }, data.computer),
    {},
  );
  expect(controlsOf(root).join(" ")).not.toContain("waits");
});

it("the address of an account of the last visit is not to copy before its wallet said yes", () => {
  const button = (state: string) =>
    Locator.elements(inEnglish[state]!)
      .filter(({ attrs, tag }) => tag === "button" && attrs?.["class"] === "ethect-link")
      .map((node) => [textsOf(node).join(" "), node.attrs?.["disabled"] !== undefined]);
  expect(button("A1-unsure")).toEqual([["0xf39F…2266 Checking your wallet", true]]);
  expect(button("A1")).toEqual([["0xf39F…2266 Copy address", false]]);
});

it("a picture has its words beside it, and says none itself, but for the code", () => {
  const said = (node: Locator.Node): ReadonlyArray<Locator.Node> =>
    node.attrs?.["aria-hidden"] === "true" ? [] : [node, ...(node.children ?? []).flatMap(said)];
  const pictures = Object.values(inEnglish)
    .flatMap(said)
    .filter(({ tag }) => tag === "img" || tag === "svg")
    .map(({ attrs }) => attrs?.["alt"] ?? attrs?.["aria-label"]);
  expect(new Set(pictures)).toEqual(new Set(["", locales.en["qr.alt"]]));
});

it("a page asks for the pictures of the whole list as they are seen, and for the first ones at once", () => {
  const asked = (state: Locator.Node) =>
    Locator.elements(state)
      .filter(({ tag }) => tag === "img")
      .map(({ attrs }) => attrs?.["loading"]);
  expect(asked(inEnglish["S5-many"]!).length).toBeGreaterThan(300);
  expect(new Set(asked(inEnglish["S5-many"]!))).toEqual(new Set(["lazy"]));
  expect(new Set(asked(inEnglish["S1"]!))).toEqual(new Set([undefined]));
});

it("the server of the picture of an account is not told which page shows it", () => {
  const { button } = states(
    {},
    {
      buttons: {
        button: {
          about: "",
          model: {
            state: data.changed(data.here, {
              profile: { address: data.address, picture: "https://pictures.example/1.png" },
            }),
          },
        },
      },
    },
  );
  const [picture] = Locator.elements(button!).filter(
    ({ attrs }) => attrs?.["src"] === "https://pictures.example/1.png",
  );
  expect(picture!.attrs!["referrerpolicy"]).toBe("no-referrer");
  // a browser may ask for the picture as soon as it has its `src`
  const names = Object.keys(picture!.attrs!);
  expect(names.indexOf("referrerpolicy")).toBeLessThan(names.indexOf("src"));
});

/** The order of the keyboard, and what each state offers. */
const offers: Record<string, ReadonlyArray<string>> = {
  B1: ["Connect wallet"],
  B2: ["Connecting…"],
  B3: ["Ethereum. Switch network", "alice.eth Checking your wallet"],
  B4: ["Ethereum. Switch network", "alice.eth"],
  "B4-named": ["Ethereum Switch network", "0xf39F…2266"],
  "B4-alone": ["View account"],
  B5: ["Network 100. Switch network This site doesn’t support your current network.", "alice.eth"],
  "B5-alone": ["alice.eth This site doesn’t support your current network."],
  "B6-alone": ["View account. A request waits in MetaMask"],
  S1: [
    "Close",
    "MetaMask Recent",
    "Rabby Wallet Installed",
    "Zerion Installed",
    "Rainbow QR code",
    "Trust Wallet QR code",
    "Coinbase Wallet Passkey",
    "All wallets",
    "WalletConnect",
    "I don’t have a wallet",
  ],
  S11: [
    "Close",
    "MetaMask Recent",
    "Rabby Wallet Installed",
    "Zerion Installed",
    "Rainbow Waiting",
    "Trust Wallet QR code",
    "Coinbase Wallet Passkey",
    "All wallets",
    "WalletConnect",
    "I don’t have a wallet",
  ],
  "S9-one": ["Close", "MetaMask Recent"],
  "S-same": [
    "Close",
    "MetaMask io.metamask Installed",
    "MetaMask com.example.wallet Installed",
    "Rainbow QR code",
    "I don’t have a wallet",
  ],
  S5: [
    "Back",
    "Close",
    "Search wallets",
    "Coinbase Wallet Passkey",
    "imToken QR code",
    "Ledger Wallet QR code",
    "MetaMask Recent",
    "Rabby Wallet Installed",
    "Rainbow QR code",
    "Safe QR code",
    "Trust Wallet QR code",
    "WalletConnect",
    "Zerion Installed",
  ],
  "S5-failed": [
    "Back",
    "Close",
    "Search wallets",
    "MetaMask Recent",
    "Rainbow QR code",
    "Try again",
  ],
  W1: ["Back", "Close", "Choose another wallet"],
  W3: ["Back", "Close", "Copy link"],
  W4: ["Back", "Close"],
  W6: ["Back", "Close", "Open Rainbow", "Get Rainbow", "Copy link", "Choose another wallet"],
  W8: ["Back", "Close", "Open Coinbase Wallet", "Choose another wallet"],
  W9: ["Back", "Close", "Try again", "Choose another wallet"],
  "W10-expired": ["Back", "Close", "New code", "Choose another wallet"],
  "W10-noAnswer": ["Back", "Close", "Try again", "Choose another wallet"],
  "W10-unsupported": ["Back", "Close", "Choose another wallet"],
  "W10-notSetUp": ["Back", "Close", "Choose another wallet"],
  "W10-unknown": ["Back", "Close", "What the wallet said", "Try again", "Choose another wallet"],
  G1: [
    "Back",
    "Close",
    "Use a passkey with Coinbase Wallet",
    "Get Rainbow",
    "Get Trust Wallet",
    "Get Safe",
    "Choose another wallet",
  ],
  A1: [
    "Close",
    "0xf39F…2266 Copy address",
    "Network Ethereum",
    "View on explorer",
    "Switch wallet",
    "Disconnect",
  ],
  "A1-one": [
    "Close",
    "0xf39F…2266 Copy address",
    "View on explorer",
    "Switch wallet",
    "Disconnect",
  ],
  "A1-elsewhere": [
    "Close",
    "0xf39F…2266 Copy address",
    "Network Network 100 This site doesn’t support your current network.",
    "Switch wallet",
    "Disconnect",
  ],
  A4: ["Close", "0xf39F…2266 Copy address", "Network Ethereum", "View on explorer", "Disconnect"],
  N1: [
    "Back",
    "Close",
    "Ethereum Current",
    "Base",
    "OP Mainnet",
    "Arbitrum One",
    "Polygon",
    "Sepolia Test network",
  ],
  N3: ["Back", "Close", "Try again", "Choose another network"],
  "N3-pending": ["Back", "Close", "Choose another network"],
  P1: ["Close"],
  P3: ["Close", "Open MetaMask"],
};

it.each(Object.entries(offers))("%s offers these, in this order", (id, names) => {
  expect(controlsOf(inEnglish[id]!)).toEqual(names);
});

/** What each state says beside what can be pressed: a sentence that is false of it is not there. */
const says: Record<string, ReadonlyArray<string>> = {
  "S-none": [
    "Connect wallet",
    "No wallet was found in this browser.",
    "A wallet holds your keys. It lets you sign in to sites and approve payments.",
  ],
  "S5-loading": ["All wallets", "One moment…"],
  W1: ["Confirm in MetaMask", "Review the connection request in your wallet."],
  "W1-long": [
    "Confirm in MetaMask",
    "Review the connection request in your wallet.",
    "Can’t see the request? Check your browser’s extensions menu.",
  ],
  "W3-copied": [
    "Scan with Rainbow",
    "Open Rainbow on your phone and scan this code.",
    "Link copied",
  ],
  "W3-any": ["Scan to connect", "Scan this code with a wallet that supports WalletConnect."],
  W7: ["Confirm in Coinbase Wallet", "Use your passkey in the Coinbase Wallet window."],
  W8: ["Coinbase Wallet", "Your browser stopped the window of Coinbase Wallet."],
  W2: ["MetaMask", "MetaMask still shows an earlier request. Answer that one first."],
  "W10-noAccount": ["MetaMask", "MetaMask gave no account. Open it, and choose one for this site."],
  "W10-expired": ["Rainbow", "This code is no longer valid."],
  "W10-noAnswer": ["Rainbow", "Rainbow did not answer."],
  "W10-unreachable": ["Rainbow", "You are offline, or WalletConnect is. Nothing was sent."],
  "W10-blocked": ["Coinbase Wallet", "Your browser stopped the window of Coinbase Wallet."],
  "W10-unsupported": ["MetaMask", "MetaMask has none of the networks of this site."],
  "W10-notSetUp": ["Rainbow", "WalletConnect is not set up for this site."],
  "W10-unknown": [
    "MetaMask",
    "MetaMask could not connect.",
    "Internal JSON-RPC error: the vault is not initialized (0x7b2a).",
  ],
  "S5-failed": ["All wallets", "The other wallets could not be loaded."],
  G1: [
    "What’s a wallet?",
    "A wallet holds your keys. It lets you sign in to sites and approve payments.",
  ],
  "A1-long": [
    "Account",
    "treasury.operations.a-very-long-company-name.eth",
    "Balance",
    "1,204,332 ETH",
    "Wallet",
    "MetaMask",
    "One approval for several steps",
    "Sites can pay the network fees",
    "Can use funds you keep elsewhere",
  ],
  "A2-unread": ["Account", "Balance", "Not available", "Wallet", "MetaMask"],
  A3: [
    "Account",
    "alice.eth",
    "Balance",
    "<0.000001 ETH",
    "Wallet",
    "MetaMask",
    "To use another account, choose it in MetaMask.",
  ],
  A5: ["Account", "alice.eth", "Address copied", "Balance", "1.2345 ETH", "Wallet", "MetaMask"],
  "N1-elsewhere": ["Switch network", "This site doesn’t support your current network."],
  N2: ["Base", "Confirm the network change in MetaMask."],
  "N2-window": ["Base", "Your browser stopped the window of MetaMask."],
  "N2-app": [
    "Base",
    "Confirm the network change in MetaMask.",
    "Open MetaMask on your phone to answer.",
  ],
  N3: ["Base", "The network change wasn’t approved in MetaMask."],
  "N3-pending": ["Base", "MetaMask still shows an earlier request. Answer that one first."],
  "N3-cannot": ["Base", "MetaMask can’t switch to this network."],
  "N3-unknown": ["Base", "MetaMask did not switch network."],
  P1: ["Review the payment in MetaMask"],
  "P1-long": [
    "Review the message in MetaMask",
    "Can’t see the request? Check your browser’s extensions menu.",
  ],
  P2: ["Review the payment in MetaMask", "Open MetaMask on your phone to answer."],
  P4: ["Review the message in MetaMask", "Your browser stopped the window of MetaMask."],
};

/** The sentences of a state, but for those on what can be pressed. */
const saidIn = (node: Locator.Node): ReadonlyArray<string> => {
  if (node.text !== undefined) return [node.text];
  if (isControl(node)) return [];
  const inner = (node.children ?? []).flatMap(saidIn);
  return ["h2", "p", "strong"].includes(node.tag ?? "") ? [inner.join("")] : inner;
};

it.each(Object.entries(says))("%s says these, and no more", (id, sentences) => {
  expect(saidIn(inEnglish[id]!)).toEqual(sentences);
});

/** What a screen reader tells by itself as it changes, wherever the focus is. */
const connected = { B4: { ...frames.buttons.B4, model: { status: "Connected with MetaMask" } } };
const tells: Record<string, ReadonlyArray<string>> = {
  B4: ["Connected with MetaMask"],
  "S5-loading": ["One moment…"],
  "S5-nothing": ["No wallet has this name."],
  "W3-copied": ["Scan with RainbowOpen Rainbow on your phone and scan this code.", "Link copied"],
  W9: ["MetaMaskNot approved in MetaMask."],
  A5: ["Address copied"],
  N3: ["BaseThe network change wasn’t approved in MetaMask."],
  P1: ["Review the payment in MetaMask"],
};

it.each(Object.entries(tells))("%s is told aloud", (id, told) => {
  const state = { ...inEnglish, ...states({}, { buttons: connected }) }[id]!;
  const live = Locator.elements(state).filter(({ attrs }) => attrs?.["role"] === "status");
  expect(live.map((node) => saidIn(node).join("")).filter((text) => text !== "")).toEqual(told);
  // Of a sentence that changes under a title that stays, the sentence alone is told.
  for (const { attrs, children = [] } of live)
    if (children.length > 1) expect(attrs?.["aria-atomic"]).toBe("false");
});

describe("beside what the gallery shows", () => {
  const hides = { networkButton: false } as const;
  const nobody = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8" as typeof data.address;
  const attributes = (state: Locator.Node, name: string) =>
    Locator.elements(state)
      .filter(isControl)
      .map(({ attrs }) => attrs?.[name]);

  it("a button says that it opens a panel, and whether that is open", () => {
    const { away, account, networks } = states(
      {},
      {
        buttons: {
          away: { about: "", model: {} },
          account: { about: "", model: { panel: "account" } },
          networks: { about: "", model: { panel: "networks" } },
        },
      },
    );
    for (const state of [away!, account!, networks!])
      expect(attributes(state, "aria-haspopup").slice(0, 2)).toEqual(["dialog", "dialog"]);
    expect(attributes(away!, "aria-expanded")).toEqual(["false", "false"]);
    expect(attributes(account!, "aria-expanded").slice(0, 2)).toEqual(["false", "true"]);
    expect(attributes(networks!, "aria-expanded")[0]).toBe("true");
  });

  it("a network with no name beside it has one for a mouse", () => {
    expect(attributes(inEnglish["B4"]!, "title")).toEqual(["Ethereum", undefined]);
    expect(attributes(inEnglish["B4-named"]!, "title")).toEqual([undefined, undefined]);
  });

  it("the one network of the site is a button too, for a wallet that is on another", () => {
    const networks = data.networks.slice(0, 1);
    const on = (connection: typeof data.connected) => ({
      about: "",
      model: { state: data.changed(data.here, { networks, connection }) },
    });
    const { here, left } = states(
      {},
      { buttons: { here: on(data.connected), left: on(data.elsewhere) } },
    );
    expect(controlsOf(here!)).toEqual(["alice.eth"]);
    expect(controlsOf(left!)[0]).toMatch(/^Network 100\. Switch network/);
  });

  it("one network of the list is the current one", () => {
    const pressed = attributes(inEnglish["N1"]!, "aria-pressed").filter((is) => is !== undefined);
    expect(pressed).toEqual(["true", "false", "false", "false", "false", "false"]);
  });

  it("the name of another account is not said to be of this one", () => {
    const state = data.changed(data.here, {
      profile: data.changed(data.alice, { address: nobody }),
    });
    const { button, panel } = states(
      {},
      {
        buttons: { button: { about: "", model: { state }, props: hides } },
        accounts: { panel: { about: "", model: { state } } },
      },
    );
    expect(controlsOf(button!)).toEqual(["0xf39F…2266"]);
    expect(saidIn(panel!)).toEqual(["Account", "Balance", "Wallet", "MetaMask"]);
  });

  it("what is on its way has its place, and is said to be", () => {
    const waits = (state: Locator.Node) =>
      Locator.elements(state)
        .filter(({ attrs }) => attrs?.["class"] === "ethect-coming")
        .map(({ attrs }) => attrs?.["aria-busy"]);
    expect(waits(inEnglish["B4-coming"]!)).toEqual([undefined]);
    expect(waits(inEnglish["A2"]!)).toEqual(["true"]);
    expect(waits(inEnglish["A1"]!)).toEqual([]);
  });

  it("the wallet that was pressed is busy, and its row does not say why", () => {
    const { list } = states(
      {},
      {
        lists: {
          list: {
            about: "",
            model: { state: data.asks(data.metaMask), pressed: data.metaMask.id },
          },
        },
      },
    );
    expect(controlsOf(list!).slice(1, 3)).toEqual(["MetaMask", "Rabby Wallet Installed"]);
    expect(attributes(list!, "aria-busy").slice(1, 3)).toEqual(["true", undefined]);
  });

  it("a wallet is found by its name, however it is written", () => {
    const wallets = [
      { id: "one", name: "Café Wallet" },
      { id: "two", name: "MetaMask" },
      { id: "three", name: "Decaf" },
    ];
    const found = (search: string) =>
      controlsOf(
        states(
          {},
          {
            lists: {
              list: {
                about: "",
                model: {
                  search,
                  step: Step.AllWallets(),
                  state: data.changed(data.away, { wallets }),
                },
              },
            },
          },
        )["list"]!,
      ).slice(3);
    expect(found("")).toEqual(["Café Wallet", "Decaf", "MetaMask"]);
    for (const text of ["cafe", " CAFÉ ", "Cafe\u0301"])
      expect(found(text)).toEqual(["Café Wallet"]);
    expect(found("métamask")).toEqual(["MetaMask"]);
  });

  it("two wallets that look the same say who they are, whatever else is said of them", () => {
    const listOf = (names: ReadonlyArray<string>, model: object = {}) => {
      const wallets = names.map((name, index) => ({
        id: `org.wallet${index}`,
        name,
        kind: "extension" as const,
      }));
      const state = data.changed(data.away, {
        wallets,
        connection: { _tag: "Disconnected", left: "org.wallet0" },
      });
      const list = { about: "", model: { step: Step.AllWallets(), state, ...model } };
      return states({}, { lists: { list } })["list"]!;
    };
    const rows = (...args: Parameters<typeof listOf>) => controlsOf(listOf(...args)).slice(3);
    const [recent, installed] = ["Recent", "Installed"];
    const both = [`One org.wallet0 ${recent}`, `One org.wallet1 ${installed}`];
    expect(rows(["One", "Two"])).toEqual([`One ${recent}`, `Two ${installed}`]);
    expect(rows(["One", "One"])).toEqual(both);
    expect(rows(["One", "One"], { pressed: "org.wallet1" })).toEqual([both[0], "One org.wallet1"]);
    for (const hidden of ["O\u{200B}ne", "One\u{2060}", "\u{FF2F}ne", "ONE"]) {
      const row = `${hidden} org.wallet1 ${installed}`;
      expect(new Set(rows(["One", hidden])), hidden).toEqual(new Set([both[0], row]));
    }
    const ids = Locator.elements(listOf(["One", "One"])).filter(
      ({ attrs }) => attrs?.["class"] === "ethect-id" && attrs["dir"] === "ltr",
    );
    expect(ids.map((id) => textsOf(id).join())).toEqual(["org.wallet0", "org.wallet1"]);
    // where a line is too short for it, it goes on after its dot
    expect(ids.map((id) => id.children?.map(({ tag, text }) => text ?? tag))).toEqual([
      ["org.", "wbr", "wallet0"],
      ["org.", "wbr", "wallet1"],
    ]);
    // one with nothing to read is called by its id
    expect(rows(["One", "\u{200B}\u{3164}"])).toContain(`org.wallet1 ${installed}`);
    // a page draws two spaces as one
    expect(new Set(rows(["Rabby Wallet", "Rabby  Wallet"]))).toEqual(
      new Set([`Rabby Wallet org.wallet0 ${recent}`, `Rabby Wallet org.wallet1 ${installed}`]),
    );
    // letters that are drawn alike: two capital i's, a one, a bar, a zero, and an "r" before an "n"
    for (const [name, other] of [
      ["Rabby Wallet", "Rabby WaIIet"],
      ["Rabby Wallet", "Rabby Wa1|et"],
      ["OKX Wallet", "0KX Wallet"],
      ["MetaMask", "Metarnask"],
    ] as const)
      expect(new Set(rows([name, other])), other).toEqual(
        new Set([`${name} org.wallet0 ${recent}`, `${other} org.wallet1 ${installed}`]),
      );
    expect(rows(["Wallet", "Pallet"])).toEqual(
      expect.arrayContaining([`Wallet ${recent}`, `Pallet ${installed}`]),
    );
  });

  describe("a name with a letter of another alphabet", () => {
    const fake = `Met${String.fromCodePoint(0x430)}Mask`; // the Cyrillic letter that looks like an "a"
    const listOf = (model: Frames<"list">[string]["model"]) =>
      states({}, { lists: { list: { about: "", on: "computer", model } } })["list"]!;

    it("has the id of its wallet under it, where that says something", () => {
      const rowOf = (
        name: string,
        id = "com.example.wallet",
        kind: Wallets.Info["kind"] = "extension",
      ) => {
        const state = data.changed(data.away, { wallets: [{ id, name, kind }] });
        return controlsOf(listOf({ state }))[1];
      };
      for (const name of [fake, "\u{5E01}\u{5B89}\u{94B1}\u{5305}", "Wallet \u{1F98A}"])
        expect(rowOf(name)).toBe(`${name} com.example.wallet Installed`);
      // an accent or a wide letter is one of our own alphabet
      for (const name of ["MetaMask", "M\u{E9}tamask", "\u{FF2D}etaMask"])
        expect(rowOf(name)).toBe(`${name} Installed`);
      // the id of `window.ethereum` names no wallet, and one with no name is called by its id
      expect(rowOf(fake, "injected")).toBe(`${fake} Installed`);
      expect(rowOf("", `com.${fake}`)).toBe(`com.${fake} Installed`);
      // an extension writes its own name: those of the others are in a list of the app, or of a directory
      expect(rowOf("\u{5E01}\u{5B89}", "8a0ee50d1f22f6651afcae7eb4253e52", "phone")).toBe(
        "\u{5E01}\u{5B89} QR code",
      );
    });

    it("is alone in a sentence", () => {
      const wallet = data.changed(data.metaMask, { name: fake });
      const state = data.changed(data.asks(wallet), { wallets: [wallet] });
      const [title] = saidIn(listOf({ ...frames.lists.W1.model, state }));
      expect(title).toBe(`Confirm in ${fake}`);
    });
  });

  it("a hint is for the wallet that it is true of", () => {
    const { passkey, inApp } = states(
      {},
      {
        lists: {
          passkey: { ...frames.lists.W7, model: { ...frames.lists.W7.model, isLong: true } },
          inApp: { ...frames.lists["W1-long"], on: "phone" },
        },
      },
    );
    for (const state of [passkey!, inApp!])
      expect(textsOf(state)).not.toContain(locales.en["screen.lookup"]);
  });

  it("a wallet that is an app is one of this phone, on a phone", () => {
    const { list } = states({}, { lists: { list: { about: "", on: "phone", model: {} } } });
    expect(controlsOf(list!)).toEqual(expect.arrayContaining(["Rainbow Mobile app"]));
    expect(controlsOf(list!).join()).not.toContain("QR code");
  });

  it("on a phone the link comes before the code, which it cannot scan, and an app has no link", () => {
    const { android, app, code } = states(
      {},
      {
        lists: {
          app: {
            about: "",
            on: "phone",
            model: {
              step: Step.Wallet({ id: data.rainbow.id }),
              state: data.asks(data.rainbow, data.app),
            },
          },
          code: frames.lists["W6-any"],
          android: {
            ...frames.lists["W6-any"],
            model: { ...frames.lists["W6-any"].model, device: data.android },
          },
        },
      },
    );
    expect(controlsOf(app!)).toEqual([
      "Back",
      "Close",
      "Open Rainbow",
      "Get Rainbow",
      "Choose another wallet",
    ]);
    // No code, no link of one: not even a button that waits for it.
    expect(textsOf(app!)).not.toContain(locales.en["qr.copy"]);
    const order = (state: Locator.Node) =>
      Locator.elements(state).flatMap(
        ({ attrs }) => /ethect-(code|action)/.exec(attrs?.["class"] ?? "")?.[1] ?? [],
      );
    expect(order(code!)).toEqual(["action", "code"]);
    expect(order(inEnglish["W3-any"]!)).toEqual(["code", "action"]);
    // Android asks which app opens it.
    expect(attributes(android!, "href").map((href) => href?.slice(0, 3))).toEqual([
      undefined,
      undefined,
      undefined,
      "wc:",
    ]);
  });

  it("the wallet that opens on this phone is a link there, and is no other phone", () => {
    const { asked, refused } = states(
      {},
      {
        networks: {
          asked: { ...frames.networks["N2-app"], on: "phone" },
          refused: {
            about: "",
            model: {
              picked: 8453,
              state: data.changed(data.waits("Sign", data.refused), {
                moving: { chainId: 8453, failure: { reason: "refused" } },
              }),
            },
          },
        },
      },
    );
    expect(controlsOf(asked!)).toEqual([
      "Back",
      "Close",
      "Open MetaMask",
      "Choose another network",
    ]);
    expect(saidIn(asked!)).toEqual(["Base", "Confirm the network change in MetaMask."]);
    // What waits is something else.
    expect(controlsOf(refused!)).toEqual(["Back", "Close", "Try again", "Choose another network"]);
    expect(saidIn(refused!)).toEqual(saidIn(inEnglish["N3"]!));
  });

  it("the words of a wallet go the way that they are written", () => {
    const words = Locator.elements(inEnglish["W10-unknown"]!).filter(
      ({ attrs }) => attrs?.["dir"] === "auto",
    );
    expect(words.map((node) => textsOf(node).join(""))).toEqual([
      "Internal JSON-RPC error: the vault is not initialized (0x7b2a).",
    ]);
  });

  it("a panel is in the language of the button, and so is what waits", () => {
    const props = { language: locales.fr, mascot: false };
    const given = (node: View.Node<unknown, unknown>): ReadonlyArray<unknown> =>
      node._tag === "Element"
        ? node.children.flatMap(given)
        : node._tag === "Child"
          ? [node.props]
          : [];
    for (const panel of ["account", "networks", "wallets"] as const) {
      const button = frames.button({ about: "", model: { panel } });
      expect(given(HtmlScene.start(button, props).view)).toEqual([
        expect.objectContaining({ ...props, canClose: true }),
        { language: locales.fr },
      ]);
    }
  });
});

it("no wallet has a name, once somebody looked for one", () => {
  const { "selector.empty": empty, "selector.none": none, "selector.unread": unread } = locales.en;
  const said = (id: string) =>
    textsOf(inEnglish[id]!).filter((text) => [empty, none, unread].includes(text));
  expect(said("S5-nothing")).toEqual([none]);
  expect(said("S5-alone")).toEqual([unread]);
});

it("the HTML of a server has the network too, where the app says which button it is", () => {
  const initial = reconnecting();
  const account = "0xf39F…2266 Checking your wallet";
  const drawn = (said: { networkButton?: "icon" | "name" }) =>
    controlsOf(HtmlScene.start(WalletButton, { initial, ...said }).root);
  expect(drawn({ networkButton: "icon" })).toEqual(["Ethereum. Switch network", account]);
  expect(drawn({ networkButton: "name" })).toEqual(["Ethereum Switch network", account]);
  expect(drawn({})).toEqual([account]);
});

it.effect("a button does not turn into another one when the wallet answers", () =>
  Effect.gen(function* () {
    const passkey = yield* showing("key", { kind: "passkey" });
    yield* Effect.gen(function* () {
      const list = yield* draw(WalletList, {});
      yield* list.press("key");
      yield* passkey.window;
      const open = list.find(".ethect-action")!;
      assert.strictEqual(open.textContent, "Open key");
      yield* passkey.hides;
      assert.isTrue(list.has("Choose another wallet"));
      assert.isFalse(open.isConnected);
    }).pipe(page({ wallets: [passkey.wallet] }));
  }),
);
