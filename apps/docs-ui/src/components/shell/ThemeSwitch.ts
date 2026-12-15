/**
 * The colour-scheme switch: light, dark, or the system's, in one pill.
 *
 * The choice is kept in `localStorage`, which the server cannot read, so the server renders
 * "system" pressed and the script in `index.html` sets the scheme and `data-theme-choice` on
 * `<html>` before the first paint. The pressed look is drawn from that attribute (see
 * `styles/shell.css`), so it is right before this component hydrates; `aria-pressed` follows
 * once the mount below has read the choice.
 */
import { Effect, Queue, Schema, Stream } from "effect";
import { Command, Mount, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import { Icon } from "#components/Icon";

export const Theme = Schema.Literals(["light", "dark", "auto"]);
export type Theme = typeof Theme.Type;

/** The key `index.html` reads too. */
const STORAGE_KEY = "ethect:theme";

const options = [
  { theme: "light", icon: "sun", label: "Light" },
  { theme: "dark", icon: "moon", label: "Dark" },
  { theme: "auto", icon: "system", label: "System" },
] as const;

const stored = (): Theme => {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    return value === "light" || value === "dark" ? value : "auto";
  } catch {
    return "auto";
  }
};

/** Shows `theme` on the page, as the script in `index.html` does before the first paint. */
const show = (theme: Theme) => {
  const light =
    theme === "auto" ? matchMedia("(prefers-color-scheme: light)").matches : theme === "light";
  document.documentElement.dataset.theme = light ? "light" : "dark";
  document.documentElement.dataset.themeChoice = theme;
};

/** Keeps the reader's pick. Without storage (a private window) it lasts for this page only. */
const SaveTheme = Command.make("SaveTheme", { args: { theme: Theme } }, ({ theme }) =>
  Effect.sync(() => {
    show(theme);
    try {
      localStorage.setItem(STORAGE_KEY, theme);
    } catch {}
  }),
);

/**
 * Reports the stored choice, then each change made in another tab, and follows the system's
 * scheme while the choice is "system".
 */
const FollowTheme = Mount.makeStream("FollowTheme", {}, (_node: Element) =>
  Stream.callback<Theme>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const system = matchMedia("(prefers-color-scheme: light)");
        const onSystem = () => show(stored());
        const onStorage = (event: StorageEvent) => {
          if (event.key !== STORAGE_KEY) return;
          show(stored());
          Queue.offerUnsafe(queue, stored());
        };
        system.addEventListener("change", onSystem);
        addEventListener("storage", onStorage);
        Queue.offerUnsafe(queue, stored());
        return () => {
          system.removeEventListener("change", onSystem);
          removeEventListener("storage", onStorage);
        };
      }),
      (stop) => Effect.sync(stop),
    ),
  ),
);

const ThemeSwitchMessage = UiSchema.TaggedEnum({
  PickedTheme: { theme: Theme },
  ReadTheme: { theme: Theme },
});

export const ThemeSwitch = Html.component({
  name: "ThemeSwitch",
  model: Schema.Struct({ theme: Theme }),
  message: ThemeSwitchMessage,
}).make({
  init: () => ({ theme: "auto" as const }),
  update: {
    PickedTheme: ($, { theme }) =>
      $.evolve({ theme: () => theme }).run(SaveTheme.make({ theme }).pipe(Command.asNoop)),
    ReadTheme: ($, { theme }) => $.evolve({ theme: () => theme }),
  },
  view: (h, model) =>
    h.div
      .class("theme-switch")
      .attrs({ role: "group", "aria-label": "Colour scheme" })
      .onMount(FollowTheme().pipe(Mount.map((theme) => ThemeSwitchMessage.ReadTheme({ theme }))))
      .children(
        options.map(({ theme, icon, label }) =>
          h.button
            .key(theme)
            .attrs({
              type: "button",
              title: label,
              "data-theme-value": theme,
              "aria-pressed": model.theme === theme ? "true" : "false",
            })
            .on("click", ThemeSwitchMessage.PickedTheme({ theme }))
            .children(Icon(h, icon, 17), h.span.class("sr-only").children(label)),
        ),
      ),
});
