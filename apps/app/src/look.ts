import { Schema, Struct } from "effect";
import { ar, de, en, fr, ja } from "@ethect/ui/locales";

/** The languages of the button. The page has them all: a site takes those of its visitors. */
export const languages = { en, de, fr, ja, ar };

/** What the button can show of an account. */
export const parts = ["avatar", "name", "balance"] as const;

/**
 * How the button looks. A cookie keeps it, and what it says ends in the CSS of the page: each part is
 * one of a few, and the accent is a colour and nothing else.
 */
export const Look = Schema.Struct({
  /** `null` is the one that the button has by itself. */
  accent: Schema.NullOr(Schema.String.check(Schema.isPattern(/^#[0-9a-f]{6}$/))),
  corners: Schema.Literals(["sharp", "soft", "round"]),
  scheme: Schema.Literals(["light dark", "light", "dark"]),
  /** One at least: with none there is no button. */
  show: Schema.Array(Schema.Literals(parts)).check(Schema.isMinLength(1), Schema.isUnique()),
  networkButton: Schema.Literals(["icon", "name", false]),
  language: Schema.Literals(["en", "de", "fr", "ja", "ar"]),
});
export type Look = typeof Look.Type;

/** What somebody picks of it. */
export const Change = Look.mapFields(Struct.map(Schema.optionalKey));

/** As it comes. */
export const plain: Look = {
  accent: null,
  corners: "soft",
  scheme: "light dark",
  show: ["avatar", "name"],
  networkButton: "icon",
  language: "en",
};

/** The CSS of a look, which the page has in its head. */
export const cssOf = ({ accent, corners, scheme }: Look) =>
  [
    ":root {",
    `  color-scheme: ${scheme};`,
    accent !== null && `  --ethect-accent: ${accent};`,
    corners === "sharp" && "  --ethect-radius: 4px;\n  --ethect-button-radius: 4px;",
    corners === "round" && "  --ethect-radius: 32px;\n  --ethect-button-radius: 24px;",
    "}",
  ]
    .filter((line) => line !== false)
    .join("\n");

/** What gives the same look on another page. */
export const codeOf = (look: Look) => {
  const { language, networkButton, show } = look;
  const isPlain = show.length === 2 && show.includes("avatar") && show.includes("name");
  const attributes = [
    "",
    !isPlain && `show="${show.join(" ")}"`,
    networkButton !== "icon" && `network-button="${networkButton}"`,
    language !== "en" && `locale="${language}"`,
  ].filter((attribute) => attribute !== false);
  const setup = `<!-- In wallet.ts:
  import { ${language} } from "@ethect/ui/locales";
  WalletUi.element({ locales: [${language}] }) -->
`;
  return `<style>
${cssOf(look).replace(/^/gm, "  ")}
</style>

${language === "en" ? "" : setup}<ethect-wallet${attributes.join(" ")}></ethect-wallet>`;
};
