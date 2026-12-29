import { Schema } from "effect";
import { Command, Component, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { WalletUi } from "@ethect/ui";
import { Code } from "./Code.ts";
import { Change, codeOf, Look, parts, plain } from "./look.ts";
import { Icon } from "./pictures.ts";

const Message = UiSchema.TaggedEnum({
  Picked: { change: Change },
  PressedOpen: {},
});
const Events = UiSchema.TaggedEnum({ Changed: { change: Change } });

/** Opens the panel of the button: the account, or the list of wallets with nobody connected. */
class Open extends Command.Service<Open>()("app/Open", {}) {
  static readonly layer = this.toLayer(WalletUi.WalletUi.useSync((ui) => () => ui.open("account")));
}

const accents = [
  { name: "Violet", accent: null },
  { name: "Blue", accent: "#2563eb" },
  { name: "Teal", accent: "#0f766e" },
  { name: "Orange", accent: "#d9480f" },
  { name: "Pink", accent: "#d6336c" },
];
const corners = [
  { name: "Sharp", value: "sharp" },
  { name: "Soft", value: "soft" },
  { name: "Round", value: "round" },
] as const;
const schemes = [
  { name: "System", value: "light dark", icon: "system" },
  { name: "Light", value: "light", icon: "sun" },
  { name: "Dark", value: "dark", icon: "moon" },
] as const;
const shown = { avatar: "Picture", name: "Name", balance: "Balance" };
const networkButtons = [
  { name: "Icon", value: "icon" },
  { name: "Icon and name", value: "name" },
  { name: "None", value: false },
] as const;
const languages = [
  { name: "English", value: "en" },
  { name: "Deutsch", value: "de" },
  { name: "Français", value: "fr" },
  { name: "日本語", value: "ja" },
  { name: "العربية", value: "ar" },
] as const;

/** Changes the look of the button of the page, and gives the code of that look. */
export const Yours = Html.component({
  name: "Yours",
  props: Schema.Struct({ look: Look }),
  model: Schema.Null,
  message: Message,
  events: Events,
})
  .make({
    init: () => null,
    update: {
      Picked: ($, { change }) => $.emit(Events.Changed({ change })),
      PressedOpen: ($) => $.run(Open.make()),
    },
    view: (h) => {
      const { look } = h.props;
      const pick = (change: typeof Change.Type) => Message.Picked({ change });
      const radio = (name: string, isPicked: boolean, change: typeof Change.Type) =>
        h.input
          .attrs({ type: "radio", name })
          .checked(isPicked)
          .on("change", () => pick(change));
      const swatch = (fill: string | null) =>
        h.svg
          .attrs({ viewBox: "0 0 24 24", "aria-hidden": "true" })
          .children(h.rect.attrs({ width: "24", height: "24", rx: "6", fill: fill ?? undefined }));
      const isListed = accents.some(({ accent }) => accent === look.accent);

      return h.div.class("yours").children(
        h.div.class("choices").children(
          h.fieldset(
            h.legend("Accent"),
            h.div.class("swatches").children(
              accents.map(({ name, accent }) =>
                h.label
                  .key(name)
                  .children(
                    radio("accent", look.accent === accent, { accent }),
                    swatch(accent),
                    h.span.class("hidden").children(name),
                  ),
              ),
              h.label.class("own", !isListed && "picked").children(
                h.input
                  .attr("type", "color")
                  .value(look.accent ?? "#633ee7")
                  .on("input", ({ value }) => pick({ accent: value })),
                isListed ? Icon(h, "plus", 16) : swatch(look.accent),
                h.span.class("hidden").children("Your own"),
              ),
            ),
          ),
          h.fieldset(
            h.legend("Corners"),
            h.div
              .class("track")
              .children(
                corners.map(({ name, value }) =>
                  h.label
                    .key(value)
                    .children(
                      radio("corners", look.corners === value, { corners: value }),
                      Icon(h, value, 14),
                      name,
                    ),
                ),
              ),
          ),
          h.fieldset(
            h.legend("Light or dark"),
            h.div
              .class("track")
              .children(
                schemes.map(({ name, value, icon }) =>
                  h.label
                    .key(value)
                    .children(
                      radio("scheme", look.scheme === value, { scheme: value }),
                      Icon(h, icon, 16),
                      name,
                    ),
                ),
              ),
          ),
          h.fieldset(
            h.legend("What it shows"),
            h.div.class("track").children(
              parts.map((part) => {
                const isShown = look.show.includes(part);
                const show = parts.filter((one) => look.show.includes(one) !== (one === part));
                return h.label.key(part).children(
                  h.input
                    .attr("type", "checkbox")
                    .checked(isShown)
                    .disabled(show.length === 0) // the last one stays
                    .on("change", () => pick({ show })),
                  Icon(h, isShown ? "check" : "plus", 14),
                  shown[part],
                );
              }),
            ),
          ),
          h.fieldset(
            h.legend("Network"),
            h.div
              .class("track")
              .children(
                networkButtons.map(({ name, value }) =>
                  h.label
                    .key(name)
                    .children(
                      radio("network", look.networkButton === value, { networkButton: value }),
                      name,
                    ),
                ),
              ),
          ),
          h.label.class("language").children(
            "Language",
            h.span.class("select").children(
              h.select
                .value(look.language)
                .on("change", ({ value }) => pick({ language: value as Look["language"] }))
                .children(
                  languages.map(({ name, value }) => h.option.attr("value", value).children(name)),
                ),
              Icon(h, "down", 16),
            ),
          ),
          h.div.class("buttons").children(
            h.button
              .class("button")
              .attr("type", "button")
              .on("click", Message.PressedOpen())
              .children("See what it opens"),
            h.button
              .class("button")
              .attr("type", "button")
              .on("click", pick(plain))
              .children(Icon(h, "retry", 16), "As it comes"),
          ),
        ),
        Code(h, { props: { files: [{ name: "index.html", text: codeOf(look) }] } }),
      );
    },
  })
  .pipe(Component.provide(Open.layer));
