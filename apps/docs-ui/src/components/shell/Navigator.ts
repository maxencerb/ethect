/**
 * The navigation: the guides tree and the reference tree, then the social links, a shortcut to
 * JSON-RPC and the colour-scheme switch.
 *
 * On a wide screen it is the column on the left and shows the tree of the page's section. On a
 * phone it is a popover the header's menu button opens, with a switch between the two trees:
 * the tree picked there holds until the reader moves to another page.
 */
import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import { Icon } from "#components/Icon";
import { parts } from "#navigation/sidebar";
import { type Section, sectionOf } from "#navigation/tree";
import { pageHref } from "#routes";
import { Social } from "./Social.ts";
import { SidebarList } from "./SidebarList.ts";
import { ThemeSwitch } from "./ThemeSwitch.ts";

/** The id the header's menu button opens. */
export const MENU_ID = "site-menu";

const Tree = Schema.Literals(["guides", "reference"]);
type Tree = typeof Tree.Type;

const [guides, ...packages] = parts;

const NavigatorMessage = UiSchema.TaggedEnum({
  PickedTree: { tree: Tree, slug: Schema.String },
  ToggledMenu: { open: Schema.Boolean },
  FollowedLink: {},
});

/** A package opens when the page is in it; on a guide, the core API does. */
const opens = (title: string, section: Section | undefined) =>
  section === title || (title === "Reference" && section !== "JSON-RPC" && section !== "Reference");

const treeOf = (slug: string): Tree => (sectionOf(slug) === "Guides" ? "guides" : "reference");

export const Navigator = Html.component({
  name: "Navigator",
  props: Schema.Struct({ slug: Schema.String }),
  model: Schema.Struct({
    /** The tree picked on a phone, and the page it was picked on. */
    picked: Schema.NullOr(Schema.Struct({ tree: Tree, slug: Schema.String })),
    menu: Schema.Boolean,
  }),
  message: NavigatorMessage,
}).make({
  init: () => ({ picked: null, menu: false }),
  update: {
    PickedTree: ($, picked) => $.evolve({ picked: () => picked }),
    ToggledMenu: ($, { open }) => $.evolve({ menu: () => open }),
    FollowedLink: ($) => $.evolve({ menu: () => false }),
  },
  view: (h, model) => {
    const { slug } = h.props;
    const tree = model.picked?.slug === slug ? model.picked.tree : treeOf(slug);
    const followed = NavigatorMessage.FollowedLink();
    const TreeChoice = (value: Tree, label: string) =>
      h.label.children(
        h.input
          .class("sr-only")
          .attrs({ type: "radio", name: "docs-tree", value, "aria-controls": `${value}-tree` })
          .checked(tree === value)
          .on("change", NavigatorMessage.PickedTree({ tree: value, slug })),
        Icon(h, value === "guides" ? "guide" : "reference", 18),
        label,
      );
    return h.div
      .class("navigator")
      .attrs({ id: MENU_ID, "data-tree": tree })
      .popover("auto", model.menu)
      .on("toggle", ({ open }) => NavigatorMessage.ToggledMenu({ open }))
      .children(
        h.fieldset
          .class("tree-switch")
          .children(
            h.legend.class("sr-only").children("Browse the documentation"),
            TreeChoice("guides", "Guides"),
            TreeChoice("reference", "Reference"),
          ),
        h.nav
          .class("menu-tree")
          .attrs({ id: "guides-tree", "aria-label": "Guides" })
          .children(SidebarList(h, { items: guides?.groups ?? [], slug, followed })),
        h.nav
          .class("menu-tree")
          .attrs({ id: "reference-tree", "aria-label": "Reference" })
          .children(
            packages.map(({ title = "", note, groups }) =>
              h.details
                .key(title)
                .class("menu-package")
                .attr("open", opens(title, sectionOf(slug)) ? "" : undefined)
                .children(
                  h.summary.children(
                    h.span.children(title === "Reference" ? "Core API" : title),
                    h.code.attr("translate", "no").children(note ?? ""),
                    Icon(h, "chevron", 16),
                  ),
                  SidebarList(h, { items: groups, slug, followed }),
                ),
            ),
          ),
        h.div.class("menu-footer").children(
          Social(h),
          h.a
            .class("rpc-shortcut")
            .attr("href", pageHref("rpc"))
            .on("click", followed)
            .children("JSON-RPC", Icon(h, "arrow", 16)),
          ThemeSwitch(h, { key: "theme" }),
        ),
      );
  },
});
