/** Draws the frames, each as a component of its own whose Model never changes. */
import { Effect, Layer, Stream } from "effect";
import { BrowserHost } from "effect/ui/html";
import { commands } from "../src/internal/commands.ts";
import type { Device } from "../src/internal/data.ts";
import { part } from "../src/internal/look/part.ts";
import { WalletUi } from "../src/internal/service.ts";
import { sheet } from "../src/internal/sheet.ts";
import * as locales from "../src/locales.ts";
import * as data from "./data.ts";
import * as frames from "./frames.ts";
import { sites } from "./sites.ts";

const query = new URLSearchParams(location.search);
const only = query.get("only")?.split(",");
const isShadow = query.get("root") === "shadow";
/** Panels in the page itself, and not in the dialog of a button. */
const isAlone = query.has("alone");
document.documentElement.dataset["theme"] = query.get("theme") ?? "light";

const styled = (css: string) => {
  const made = new CSSStyleSheet();
  made.replaceSync(css);
  return made;
};
const ours = styled(sheet);
// The page of an app has the sheet once, for all the components that it draws.
if (!isShadow) document.adoptedStyleSheets.push(ours);
if (query.has("hostile")) {
  const { default: hostile } = await import("./hostile.css?inline");
  document.adoptedStyleSheets.unshift(styled(hostile));
}

const device: Device = {
  system: (query.get("system") ?? "other") as Device["system"],
  isNarrow: matchMedia("(width <= 580px)").matches,
};
const look = {
  language: locales[(query.get("language") ?? "en") as "en"],
  theme: sites[query.get("site") ?? "none"]!,
  mascot: query.get("mascot") !== "off",
};
const panel = { ...look, canClose: true };

/** The panels in a frame are the real ones: what they hear never changes, and what they do is nothing. */
const still = WalletUi.of({
  connect: Effect.never,
  open: () => Effect.void,
  close: Effect.void,
  get: Effect.succeed(data.here),
  changes: Stream.never,
  code: Stream.succeed(data.secret),
  pick: () => Effect.void,
  leave: Effect.void,
  handOver: Effect.void,
  openApp: Effect.void,
  openWindow: Effect.void,
  dismiss: Effect.void,
  remind: Effect.void,
  move: () => Effect.void,
  settle: Effect.void,
  disconnect: Effect.void,
  loadMore: Effect.void,
  place: () => Stream.never,
});

/** Where one frame is drawn. */
const stage = (id: string, about: string, isDialog: boolean): Element => {
  const figure = document.createElement("figure");
  const caption = document.createElement("figcaption");
  const place = document.createElement("div");
  figure.id = id;
  caption.append(`${id}. ${about}`);
  if (only === undefined) figure.append(caption);
  figure.append(place);
  document.querySelector("main")!.append(figure);
  let root: Element | ShadowRoot = place;
  if (isShadow) {
    root = place.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [ours];
  }
  if (!isDialog || isAlone) {
    const plain = document.createElement("div");
    root.append(plain);
    return plain;
  }
  // What a panel is in, once a button opened it: the dialog of the button, which has its look.
  place.className = "dialog";
  const button = document.createElement("div");
  const popup = document.createElement("div");
  for (const [name, value] of Object.entries(part(look)))
    if (value !== undefined) button.setAttribute(name, value);
  button.className = "ethect-part";
  button.style.display = "contents";
  popup.className = "ethect-popup";
  popup.toggleAttribute("data-sheet", device.isNarrow);
  button.append(popup);
  root.append(button);
  return popup;
};

const isHere = ([id, { on }]: [string, { readonly on?: "computer" | "phone" }]) =>
  (only === undefined || only.includes(id)) &&
  (on === undefined || on === (device.system === "other" ? "computer" : "phone"));
const all = <F extends { readonly about: string; readonly on?: "computer" | "phone" }>(
  record: Record<string, F>,
) => Object.entries(record).filter(isHere);

/** Whether a frame shows what was read in it: that is drawn a moment after the rest. */
const isRead = (place: Element, { balance, can }: frames.Reads = {}) =>
  (balance === undefined || place.querySelector(".ethect-coming") === null) &&
  (can === undefined || place.querySelector(".ethect-can") !== null);

const program = Effect.gen(function* () {
  const reading: Array<() => boolean> = [];
  for (const [id, frame] of all<Parameters<typeof frames.button>[0]>(frames.buttons)) {
    const props = Object.assign({}, look, frame.props);
    const place = stage(id, frame.about, false);
    const reads = yield* Layer.build(frames.reads(frame.reads));
    yield* BrowserHost.mountEffect(frames.button(frame, device), props, place).pipe(
      Effect.provideContext(reads),
    );
    reading.push(() => !isRead(place, frame.reads));
  }
  for (const [id, frame] of all<Parameters<typeof frames.list>[0]>(frames.lists)) {
    const props = { ...panel, ...frame.props };
    yield* BrowserHost.mountEffect(frames.list(frame, device), props, stage(id, frame.about, true));
  }
  for (const [id, frame] of all<Parameters<typeof frames.account>[0]>(frames.accounts)) {
    const props = { ...panel, ...frame.props };
    const place = stage(id, frame.about, true);
    const reads = yield* Layer.build(frames.reads(frame.reads));
    yield* BrowserHost.mountEffect(frames.account(frame), props, place).pipe(
      Effect.provideContext(reads),
    );
    reading.push(() => !isRead(place, frame.reads));
  }
  for (const [id, frame] of all<Parameters<typeof frames.network>[0]>(frames.networks)) {
    const props = { ...panel, ...frame.props };
    yield* BrowserHost.mountEffect(
      frames.network(frame, device),
      props,
      stage(id, frame.about, true),
    );
  }
  for (const [id, frame] of all<Parameters<typeof frames.request>[0]>(frames.requests)) {
    const place = stage(id, frame.about, false);
    if (only !== undefined) {
      yield* BrowserHost.mountEffect(frames.request(frame, device), look, place);
      continue;
    }
    // It is over the page, wherever it is drawn: each has a page of its own here.
    const page = document.createElement("iframe");
    const its = new URLSearchParams(query);
    its.set("only", id);
    page.title = frame.about;
    page.src = `?${its}`;
    place.append(page);
  }
  while (reading.some((isReading) => isReading())) yield* Effect.sleep("10 millis");
  yield* Effect.promise(() => document.fonts.ready);
  document.documentElement.dataset["ready"] = "";
  yield* Effect.never;
});
Effect.runFork(
  program.pipe(Effect.scoped, Effect.provide(commands), Effect.provideService(WalletUi, still)),
);
