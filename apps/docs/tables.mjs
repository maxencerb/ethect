// @ts-check
// Every table of a Markdown page goes inside a `<div class="table-scroll">`: the table keeps the
// full width of its column, and the box around it scrolls when the table is wider than that.
// `theme.css` styles both, and `MarkdownContent.astro` lets the keyboard reach a box that scrolls.

/** A name such as `--ethect-accent`. A browser breaks a line after each hyphen: a cell keeps it whole. */
const HYPHENATED = /^-*\w+(-\w+)+$/;

/** @returns {import('satteri').HastPluginDefinition} */
const wrapTables = () => ({
  name: "ethect:table-scroll",
  element: [
    {
      filter: ["table"],
      visit(table, context) {
        context.wrapNode(table, {
          type: "element",
          tagName: "div",
          properties: { className: ["table-scroll"] },
          children: [],
        });
      },
    },
    {
      filter: ["code"],
      visit(code, context) {
        if (HYPHENATED.test(context.textContent(code)))
          context.setProperty(code, "className", ["hyphenated"]);
      },
    },
  ],
});

/** @returns {import('astro').AstroIntegration} */
export const tables = () => ({
  name: "ethect:tables",
  hooks: {
    "astro:config:setup": ({ config }) => {
      // The processor is Astro's own: Starlight adds its plugins to it the same way.
      const { hastPlugins } = /** @type {{ hastPlugins: Array<unknown> }} */ (
        config.markdown.processor.options
      );
      hastPlugins.push(wrapTables());
    },
  },
});
