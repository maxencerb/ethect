import { Effect, Schema } from "effect";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Tabs } from "effect/ui/kit";
import { Icon } from "./pictures.ts";

/** What has a colour of its own: a comment, a text, a word of the language, a module, a function. */
const PATTERN = new RegExp(
  [
    /(?<comment>\/\*[^]*?\*\/|\/\/[^\n]*|<!--[^]*?-->)/,
    /(?<text>"[^"\n]*"|`[^`]*`)/,
    /(?<word>\b(?:import|export|from|type|const|function|return|yield|typeof|new)\b|(?<!\w)<\/?[\w-]+>?)/,
    /(?<module>\b[A-Z]\w+)/,
    /(?<call>[\w-]+(?=\(|: ))/,
  ]
    .map(({ source }) => source)
    .join("|"),
  "g",
);

const coloured = <M>(h: Html.H<M>, code: string) => {
  let last = 0;
  return [...code.matchAll(PATTERN), undefined].flatMap((match) => {
    if (match === undefined) return [code.slice(last)];
    const before = code.slice(last, match.index);
    last = match.index + match[0].length;
    const kind = Object.keys(match.groups!).find((name) => match.groups![name] !== undefined);
    return [before, h.span.class(kind).children(match[0])];
  });
};

const Message = UiSchema.TaggedEnum({
  PickedFile: { name: Schema.String },
  ClickedCopy: { text: Schema.String },
  Copied: { isCopied: Schema.Boolean },
});

const Copy = Command.make("Copy", { args: { text: Schema.String } }, ({ text }) =>
  Effect.tryPromise(() => navigator.clipboard.writeText(text)).pipe(
    Effect.match({
      onSuccess: () => Message.Copied({ isCopied: true }),
      onFailure: () => Message.Copied({ isCopied: false }),
    }),
  ),
);

export const Files = Schema.NonEmptyArray(
  Schema.Struct({ name: Schema.String, text: Schema.String }),
);

/** Code to read and to copy. Several files are tabs. */
export const Code = Html.component({
  name: "Code",
  props: Schema.Struct({ files: Files }),
  model: Schema.Struct({ file: Schema.String, isCopied: Schema.NullOr(Schema.Boolean) }),
  message: Message,
}).make({
  init: ($) => ({ file: $.props.files[0].name, isCopied: null }),
  update: {
    PickedFile: ($, { name }) => $.evolve({ file: name, isCopied: null }),
    ClickedCopy: ($, { text }) => $.run(Copy.make({ text })),
    Copied: ($, { isCopied }) => $.evolve({ isCopied }),
  },
  view: (h, { file, isCopied }) => {
    const { files } = h.props;
    const { text } = files.find(({ name }) => name === file) ?? files[0];
    return Tabs(h, {
      props: { value: file, tabs: files.map(({ name }) => ({ value: name })) },
      onEmit: { Selected: ({ value }) => Message.PickedFile({ name: value }) },
      view: (tabs) =>
        tabs.root(h.div.class("code")).children(
          h.div.class("bar").children(
            tabs
              .list(h.div.class("files").attr("aria-label", "Files"))
              .children(
                files.map(({ name }) =>
                  tabs.tab({ element: h.button.key(name), value: name }).children(name),
                ),
              ),
            h.span
              .attr("role", "status")
              .children(isCopied === null ? "" : isCopied ? "Copied" : "Not copied"),
            h.button
              .class("copy")
              .attrs({ type: "button", "aria-label": `Copy ${file}` })
              .on("click", Message.ClickedCopy({ text }))
              .children(Icon(h, isCopied === true ? "check" : "copy", 16)),
          ),
          tabs
            .panel({ element: h.pre, value: file })
            ?.children(h.code.children(coloured(h, text.trim()))),
        ),
    });
  },
});
