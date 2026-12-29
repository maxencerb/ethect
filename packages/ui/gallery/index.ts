/** The switches: they are the query of the page that draws the frames. */
import * as locales from "../src/locales.ts";
import { sites } from "./sites.ts";

const form = document.querySelector("form")!;
const frames = document.querySelector("iframe")!;

const offer = (name: string, values: ReadonlyArray<string>) =>
  form.querySelector(`[name=${name}]`)!.append(...values.map((value) => new Option(value, value)));
offer("language", Object.keys(locales));
offer("site", Object.keys(sites));

const show = () => {
  const { width, ...query } = Object.fromEntries(new FormData(form)) as Record<string, string>;
  if (width === "100%") delete query["system"];
  frames.style.width = width!;
  frames.src = `./frames.html?${new URLSearchParams(query)}`;
  document.documentElement.dataset["theme"] = query["theme"];
};
form.addEventListener("change", show);
show();
