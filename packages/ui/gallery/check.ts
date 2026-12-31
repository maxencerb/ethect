/**
 * Holds the gallery to what people need of it, in a browser: what is read, what is pressed, what has
 * the focus, what moves, and a code that a camera reads. `vp run @ethect/ui#check:gallery` builds the
 * gallery and runs it. It needs the Chromium of Playwright, and no network. With `--shard=1/2` it opens
 * every second page: a machine with few cores takes minutes for all of them.
 */
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { extname } from "node:path";
import { parseArgs } from "node:util";
import type jsqr from "jsqr";
import { type BrowserContextOptions, chromium, type Page } from "playwright";

const built = new URL("../node_modules/.gallery/", import.meta.url);
const host = "http://gallery.test/";
const types: Record<string, string> = {
  ".css": "text/css",
  ".html": "text/html",
  ".js": "text/javascript",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};

const computer: BrowserContextOptions = { viewport: { width: 1280, height: 900 } };
/** The same, with the page twice as large. */
const zoomed: BrowserContextOptions = { viewport: { width: 640, height: 450 } };
const moving: BrowserContextOptions = { ...computer, reducedMotion: "no-preference" };
const phone = (width: number): BrowserContextOptions => ({
  viewport: { width, height: 844 },
  hasTouch: true,
  isMobile: true,
});

const faults = new Set<string>();
const browser = await chromium.launch();

/** Runs with the page of the frames, once they are drawn. What it returns are faults. */
const see = async (
  query: string,
  options: BrowserContextOptions,
  run: (page: Page) => Promise<ReadonlyArray<string>>,
): Promise<void> => {
  const context = await browser.newContext({ reducedMotion: "reduce", ...options });
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  const fault = (what: string) => faults.add(`${what} (${query}, ${options.viewport?.width} px)`);
  page.on("pageerror", (error) => fault(String(error)));
  await page.route("**", async (route) => {
    const url = route.request().url();
    const file = new URL(url.slice(host.length).replace(/\?.*/, ""), built);
    if (!url.startsWith(host) || !existsSync(file)) {
      fault(`asks for ${url}`);
      return route.abort();
    }
    const contentType = types[extname(file.pathname)] ?? "text/plain";
    return route.fulfill({ body: readFileSync(file), contentType });
  });
  await page.goto(`${host}frames.html?${query}`);
  // the pages in it are all there once it is drawn itself
  await page.waitForSelector("html[data-ready]");
  for (const frame of page.frames()) await frame.waitForSelector("html[data-ready]");
  for (const what of await run(page)) fault(what);
  await context.close();
};

const base64 = async (picture: Promise<Buffer>) => (await picture).toString("base64");

// --- what is read, and what is pressed -------------------------------------------------------------

/** What one picture shows of a page, from top to bottom. */
const TALL = 8000;

/**
 * In the page, with the pictures of it: text that is hard to read or cut, icons that are hard to see,
 * controls that a finger misses. What is behind a text is the color that most of its place has.
 */
const readable = async ({
  pictures,
  tall,
}: {
  readonly pictures: ReadonlyArray<string>;
  readonly tall: number;
}) => {
  const found: Array<string> = [];
  const images = await Promise.all(
    pictures.map(async (picture) =>
      createImageBitmap(await (await fetch(`data:image/png;base64,${picture}`)).blob()),
    ),
  );
  const one = new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true })!;
  type Color = readonly [number, number, number];

  /** A color of CSS, over another one. */
  const over = (color: string, opacity: number, behind: Color): Color => {
    one.globalAlpha = 1;
    one.fillStyle = `rgb(${behind.join()})`;
    one.fillRect(0, 0, 1, 1);
    one.globalAlpha = opacity;
    one.fillStyle = color;
    one.fillRect(0, 0, 1, 1);
    const [red, green, blue] = one.getImageData(0, 0, 1, 1).data;
    return [red!, green!, blue!];
  };
  const light = (color: Color) => {
    const [red, green, blue] = color.map((part) =>
      part <= 10 ? part / 3294.6 : ((part / 255 + 0.055) / 1.055) ** 2.4,
    );
    return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
  };
  const contrast = (one: Color, other: Color) => {
    const [least, most] = [light(one), light(other)].toSorted((a, b) => a - b);
    return (most! + 0.05) / (least! + 0.05);
  };
  const behind = ({ height, width, x, y }: DOMRect): Color => {
    const drawn = new OffscreenCanvas(Math.max(width, 1), Math.max(height, 1)).getContext("2d")!;
    for (const [at, image] of images.entries())
      drawn.drawImage(image, -x - scrollX, at * tall - y - scrollY);
    const { data } = drawn.getImageData(0, 0, drawn.canvas.width, drawn.canvas.height);
    const counts = new Map<number, number>();
    for (let at = 0; at < data.length; at += 4) {
      const color = (data[at]! << 16) | (data[at + 1]! << 8) | data[at + 2]!;
      counts.set(color, (counts.get(color) ?? 0) + 1);
    }
    const [most] = [...counts].toSorted((a, b) => b[1] - a[1])[0]!;
    return [most >> 16, (most >> 8) & 255, most & 255];
  };
  const parent = (each: Node) => each.parentElement ?? (each.getRootNode() as ShadowRoot).host;

  for (const figure of document.querySelectorAll("figure")) {
    const place = figure.lastElementChild!;
    const root = place.shadowRoot ?? place;
    const around = (element: Element): ReadonlyArray<Element> =>
      element === figure ? [] : [element, ...around(parent(element))];
    const isSeen = (element: Element) =>
      element.checkVisibility({ visibilityProperty: true }) &&
      element.closest(":disabled") === null &&
      !around(element).some((each) => getComputedStyle(each).clipPath === "inset(50%)");
    /** Whether a place is cut away, and whether it is scrolled away. */
    const lost = (element: Element, { bottom, left, right, top }: DOMRect) => {
      let isCut = false;
      let isAway = false;
      let isScrolled = false;
      for (const each of around(element)) {
        const { overflowX, overflowY } = getComputedStyle(each);
        if (overflowX === "visible") continue;
        const clip = each.getBoundingClientRect();
        const isOver = top < clip.top - 1 || bottom > clip.bottom + 1;
        isScrolled ||= overflowY === "auto";
        isAway ||= isOver;
        isCut ||= left < clip.left - 1 || right > clip.right + 1 || (isOver && !isScrolled);
      }
      return { isCut, isAway };
    };
    const check = (what: string, element: Element, color: string, on: DOMRect, least: number) => {
      const opacity = around(element).reduce((all, at) => all * +getComputedStyle(at).opacity, 1);
      const back = behind(on);
      const ratio = contrast(over(color, opacity, back), back);
      if (ratio < least) found.push(`${figure.id}: ${what} has a contrast of ${ratio.toFixed(2)}`);
    };

    const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) {
      const text = texts.currentNode as Text;
      const element = parent(text);
      if (text.data.trim() === "" || !isSeen(element)) continue;
      const range = document.createRange();
      range.selectNodeContents(text);
      const what = `"${text.data.slice(0, 40)}"`;
      for (const line of range.getClientRects()) {
        const { isAway, isCut } = lost(element, line);
        // The names are somebody else's: they alone are cut.
        if (isCut && element.closest("bdi, .ethect-id") === null)
          found.push(`${figure.id}: ${what} is cut`);
        // A line may be one thin letter: what is beside it is behind it too.
        const { height, width, x, y } = line;
        const around = new DOMRect(x - 4, y, width + 8, height);
        if (!isAway && !isCut) check(what, element, getComputedStyle(element).color, around, 4.5);
      }
    }
    for (const input of root.querySelectorAll("input")) {
      const { color } = getComputedStyle(input, "::placeholder");
      check("the placeholder", input, color, input.getBoundingClientRect(), 4.5);
      const field = input.closest(".ethect-field")!;
      const edge = getComputedStyle(field).borderTopColor;
      check("the edge of the field", field, edge, field.getBoundingClientRect(), 3);
    }
    for (const icon of root.querySelectorAll(".ethect-icon")) {
      const on = icon.getBoundingClientRect();
      if (!isSeen(icon) || lost(icon, on).isAway) continue;
      const what = `the icon "${icon.getAttribute("data-icon")}"`;
      check(what, icon, getComputedStyle(icon).stroke, on, 3);
      const row = parent(icon);
      const { bottom, top } = row.getBoundingClientRect();
      if (row.matches("button, a") && Math.abs(on.top + on.bottom - top - bottom) > 4)
        found.push(`${figure.id}: ${what} is not in the middle of its row`);
    }
    for (const id of root.querySelectorAll(".ethect-id")) {
      const { bottom } = id.parentElement!.firstElementChild!.getBoundingClientRect();
      if (id.getBoundingClientRect().top < bottom - 1)
        found.push(`${figure.id}: the id "${id.textContent}" is not under the name`);
    }
    for (const control of root.querySelectorAll("button, a, summary, .ethect-field")) {
      const { height, width } = control.getBoundingClientRect();
      if (matchMedia("(pointer: coarse)").matches && Math.min(height, width) < 47.9)
        found.push(
          `${figure.id}: "${control.textContent}" is ${Math.round(width)} by ${Math.round(height)}`,
        );
    }
    for (const element of root.querySelectorAll("*"))
      if (
        getComputedStyle(element).overflowX === "auto" &&
        element.scrollWidth > element.clientWidth
      )
        found.push(`${figure.id}: .${element.className} scrolls to the side`);
  }
  const { clientWidth, scrollWidth } = document.documentElement;
  return scrollWidth > clientWidth ? [...found, "the page scrolls to the side"] : found;
};

/** The page, and the pages in it: what is over a page has one of its own. */
const read = async (page: Page) => {
  const { height, width } = await page.evaluate(() => {
    const { clientWidth, scrollHeight } = document.documentElement;
    return { height: scrollHeight, width: clientWidth };
  });
  const pictures: Array<string> = [];
  for (let y = 0; y < height; y += TALL) {
    const clip = { x: 0, y, width, height: Math.min(TALL, height - y) };
    pictures.push(await base64(page.screenshot({ fullPage: true, clip })));
  }
  const found = await page.evaluate(readable, { pictures, tall: TALL });
  for (const frame of page.mainFrame().childFrames()) {
    const picture = await base64((await frame.frameElement()).screenshot());
    found.push(...(await frame.evaluate(readable, { pictures: [picture], tall: TALL })));
  }
  return found;
};

// --- the keyboard ------------------------------------------------------------------------------------

/** In the page, after each press of Tab: what has the focus, whether that shows, and where it is. */
const focused = () => {
  let element = document.activeElement;
  while (element?.shadowRoot?.activeElement != null) element = element.shadowRoot.activeElement;
  if (element === null || element === document.body) return undefined;
  const parent = (each: Element) =>
    each.parentElement ?? (each.getRootNode() as ShadowRoot).host ?? null;
  const frame = (each: Element | null): string =>
    each === null ? "" : each.tagName === "FIGURE" ? each.id : frame(parent(each));
  const ringed = element.closest(".ethect-field") ?? element;
  const { outlineOffset, outlineStyle, outlineWidth } = getComputedStyle(ringed);
  const { bottom, left, right, top } = ringed.getBoundingClientRect();
  const room = Number.parseFloat(outlineWidth) + Number.parseFloat(outlineOffset);
  let isCut = false;
  let scrolled = 0;
  for (let each = parent(ringed); each !== null; each = parent(each)) {
    scrolled += each.scrollTop;
    if (getComputedStyle(each).overflowX === "visible" || each === document.documentElement)
      continue;
    const clip = each.getBoundingClientRect();
    isCut ||= left - room < clip.left - 0.5 || right + room > clip.right + 0.5;
    isCut ||= top - room < clip.top - 0.5 || bottom + room > clip.bottom + 0.5;
  }
  return {
    frame: frame(element),
    name: element.getAttribute("aria-label") ?? element.textContent ?? "",
    hasRing: outlineStyle === "solid" && Number.parseFloat(outlineWidth) >= 3,
    isCut,
    isRightToLeft: getComputedStyle(element).direction === "rtl",
    left,
    right,
    top: top + scrolled,
    bottom: bottom + scrolled,
  };
};

const tab = async (page: Page) => {
  const found: Array<string> = [];
  const count = await page.evaluate(
    () =>
      [...document.querySelectorAll("figure > div")]
        .flatMap((each) => [
          ...(each.shadowRoot ?? each).querySelectorAll("button:enabled, a[href], input, summary"),
        ])
        .filter((control) => control.checkVisibility()).length,
  );
  // The first press goes to the page, and not to what is around it.
  await page.mouse.click(1, 1);
  let before: Awaited<ReturnType<typeof focused>>;
  for (let at = 0; at < count; at++) {
    await page.keyboard.press("Tab");
    const now = await page.evaluate(focused);
    if (now === undefined) return [...found, `Tab leaves the page after ${at} of ${count}`];
    const what = `${now.frame}: "${now.name}"`;
    if (!now.hasRing) found.push(`${what} does not show the focus`);
    if (now.isCut) found.push(`${what} has a ring that is cut`);
    if (before?.frame === now.frame) {
      const isBeside = now.top < before.bottom - 4 && now.bottom > before.top + 4;
      const isAfter = now.isRightToLeft
        ? now.right <= before.left + 4
        : now.left >= before.right - 4;
      if (isBeside ? !isAfter : now.top < before.top)
        found.push(`${what} has the focus after "${before.name}", which comes later on the screen`);
    }
    before = now;
  }
  return found;
};

// --- a code, as a camera sees it ----------------------------------------------------------------------

declare const jsQR: typeof jsqr.default;

/** In the page, with the picture of a code. A camera has more points than the screen: 900 each way. */
const decoded = async (picture: string) => {
  const image = await createImageBitmap(
    await (await fetch(`data:image/png;base64,${picture}`)).blob(),
  );
  const drawn = new OffscreenCanvas(900, 900).getContext("2d")!;
  drawn.drawImage(image, 0, 0, 900, 900);
  const { data } = drawn.getImageData(0, 0, 900, 900);
  return jsQR(data, 900, 900, { inversionAttempts: "dontInvert" })?.data ?? "";
};

const link = /^wc:[0-9a-f]{64}@2\?expiryTimestamp=\d+&relay-protocol=irn&symKey=[0-9a-f]{64}$/;

const scan = async (page: Page) => {
  const found: Array<string> = [];
  await page.addScriptTag({ path: createRequire(import.meta.url).resolve("jsqr") });
  const logos = await page.evaluate(() => [
    ...new Set([...document.querySelectorAll<HTMLImageElement>("#S5 img")].map(({ src }) => src)),
  ]);
  if (logos.length < 10) found.push(`only ${logos.length} logos to put on a code`);
  for (const logo of ["", ...logos]) {
    await page.evaluate(async (src) => {
      const image = document.querySelector<HTMLImageElement>("#W3 .ethect-code img")!;
      image.style.display = src === "" ? "none" : "";
      image.src = src;
      if (src !== "") await image.decode();
    }, logo);
    const picture = await base64(page.locator("#W3 .ethect-code").screenshot());
    if (!link.test(await page.evaluate(decoded, picture)))
      found.push(`W3: no camera reads the code with "${logo.slice(-60)}"`);
  }
  return found;
};

/** What a header leaves to the button, beside the mark of the site: the end of the address is read. */
const inHeader = (room: number) => (page: Page) =>
  page.evaluate((room) => {
    const figure = document.querySelector("figure")!;
    figure.style.width = `${room}px`;
    const { right } = figure.getBoundingClientRect();
    const address = figure.querySelector("bdi[dir]")!;
    const text = document.createRange();
    text.selectNodeContents(address);
    // a part of a pixel is enough for the browser to cut it, and `scrollWidth` has none
    const isCut =
      text.getBoundingClientRect().width > address.getBoundingClientRect().width + 0.001;
    const isOut = [...figure.querySelectorAll("button, button > *")].some(
      (part) => !part.matches(".ethect-sr") && part.getBoundingClientRect().right > right + 0.5,
    );
    return [
      ...(isCut ? [`the address is cut in ${room} px`] : []),
      ...(isOut ? [`the button is wider than ${room} px`] : []),
    ];
  }, room);

// --- the page around it, and what somebody asked of the system --------------------------------------------------------------------------------

/** In a page with the hostile styles: what they change of ours, in shadow roots and beside them. */
const changed = () => {
  const [hostile] = document.adoptedStyleSheets;
  const ours = [...document.querySelectorAll("figure > div")].flatMap((place) =>
    [...(place.shadowRoot ?? place).querySelectorAll(".ethect-part")].flatMap((part) => [
      part,
      ...part.querySelectorAll("*"),
    ]),
  );
  const look = () =>
    ours.flatMap((element) => {
      const { height, width } = element.getBoundingClientRect();
      const name = `${element.tagName}.${element.getAttribute("class")}`;
      const parts = ["", "::before", "::after", "::placeholder"].filter(
        (part) =>
          part === "" ||
          (part === "::placeholder"
            ? element.tagName === "INPUT"
            : getComputedStyle(element, part).content !== "none"),
      );
      return [
        [name, "width", width],
        [name, "height", height],
        [name, "parts", parts.join(" ")],
        ...parts.flatMap((part) => {
          const style = getComputedStyle(element, part);
          return Array.from(style, (property) => [
            name + part,
            property,
            style.getPropertyValue(property),
          ]);
        }),
      ];
    });
  hostile!.disabled = true;
  const calm = look();
  hostile!.disabled = false;
  return look().flatMap(([name, property, value], at) => {
    const before = calm[at]![2];
    // these styles move all of the page, and a size has other last digits at another place
    const isSame =
      typeof value === "number" && typeof before === "number"
        ? Math.abs(value - before) < 0.05
        : value === before;
    return isSame
      ? []
      : [`the styles of a page change ${property} of ${name}: ${value}, not ${before}`];
  });
};

const moves = () =>
  document.getAnimations().map(() => "something moves, for somebody who asked for no motion");

const goesOn = () =>
  document
    .getAnimations()
    .filter(({ effect }) => effect?.getComputedTiming().endTime === Infinity)
    .map(() => "something moves without end");

/** With the colors of the system there are no backgrounds: a control needs an edge. */
const edgeless = () =>
  [...document.querySelectorAll("figure button, figure a, .ethect-field")]
    .filter((control) => getComputedStyle(control).borderTopStyle === "none")
    .map((control) => `"${control.textContent}" has no edge in the colors of the system`);

/** Asks the page, and the pages in it. */
const ask = (look: () => ReadonlyArray<string>) => async (page: Page) =>
  (await Promise.all(page.frames().map((frame) => frame.evaluate(look)))).flat();

// --- all of it --------------------------------------------------------------------------------------------

const themes = ["light", "dark"];
const languages = ["en", "de", "fr", "ja", "ar"];
const looks = themes.flatMap((theme) =>
  languages.map((language) => `theme=${theme}&language=${language}`),
);

const { values } = parseArgs({ options: { shard: { type: "string", default: "1/1" } } });
const [shard, shards] = values.shard.split("/").map(Number) as [number, number];

const work = [
  ...looks.flatMap((look) => [
    () => see(look, computer, read),
    () => see(`${look}&system=ios`, phone(390), read),
    () => see(`${look}&system=android`, phone(320), read),
  ]),
  ...languages.map((language) => () => see(`language=${language}`, zoomed, read)),
  ...["orchard", "sun", "ink"].flatMap((site) =>
    themes.map((theme) => () => see(`theme=${theme}&site=${site}`, computer, read)),
  ),
  () => see("mascot=off", computer, read),
  () => see("alone=on", computer, read),
  () => see("alone=on&system=android", phone(320), read),
  ...["B4-header", "B4-named"].flatMap((frame) => [
    () => see(`only=${frame}&system=ios`, phone(390), inHeader(309)),
    () => see(`only=${frame}&system=android`, phone(320), inHeader(240)),
  ]),
  ...["en", "ar"].flatMap((language) => [
    () => see(`language=${language}`, computer, tab),
    () => see(`language=${language}&system=ios&root=shadow`, phone(320), tab),
  ]),
  ...themes.flatMap((theme) =>
    [1, 2].map(
      (deviceScaleFactor) => () => see(`theme=${theme}`, { ...computer, deviceScaleFactor }, scan),
    ),
  ),
  // The colors of the system would have it dark on dark.
  () => see("", { ...computer, forcedColors: "active", colorScheme: "dark" }, scan),
  () => see("hostile=on", moving, ask(changed)),
  () => see("hostile=on&root=shadow", moving, ask(changed)),
  () => see("", moving, ask(goesOn)),
  () => see("", computer, ask(moves)),
  () => see("", { ...computer, forcedColors: "active" }, ask(edgeless)),
].filter((_, at) => at % shards === shard - 1);
const count = work.length;
const next = async (): Promise<void> => {
  const one = work.shift();
  if (one === undefined) return;
  await one();
  return next();
};
await Promise.all(Array.from({ length: 6 }, next));
await browser.close();

for (const fault of [...faults].toSorted()) console.error(fault);
console.log(`${count} pages of frames, ${faults.size} faults`);
process.exitCode = faults.size === 0 ? 0 : 1;
