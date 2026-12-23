/**
 * The landing page: the hero, then the Markdown of `content/index.md` with its islands.
 *
 * Made from the page's module when it loads, as a documentation page is (`App.ts`). Its state
 * is what the reader did on it: the package manager picked (kept for the next visit), the
 * button just copied, the example shown and whether its steps are open.
 */
import { Duration, Effect, Queue, Schema, Stream } from "effect";
import { Command, Component, Mount, UiSchema } from "effect/ui";
import { Html, HtmlCommand, Markdown } from "effect/ui/html";

import { Hero } from "#components/landing/Hero";
import { Landing } from "#components/landing/Landing";
import { Tab, tabFor } from "#components/landing/Runs";
import { Seo } from "#components/Seo";
import type { LandingModule } from "#content";
import { codeBlocks } from "#domain/Document";
import { agentPrompt, installCommand, managers } from "#landing/content";

/** Where the package manager picked is kept. */
const STORAGE_KEY = "ethect:manager";

const stored = (): string | null => {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
};

export const HomePageMessage = UiSchema.TaggedEnum({
  PickedManager: { manager: Schema.String },
  ReadManager: { manager: Schema.String },
  ClickedCopy: { id: Schema.String, text: Schema.String },
  Copied: { id: Schema.String, ok: Schema.Boolean },
  Settled: { id: Schema.String },
  SelectedExample: { index: Schema.Number },
  PressedTabKey: { index: Schema.Number, key: Schema.String },
  ToggledSteps: { open: Schema.Boolean },
});

/** Keeps the pick. Without storage (a private window) it lasts for this page only. */
const SaveManager = Command.make(
  "SaveManager",
  { args: { manager: Schema.String } },
  ({ manager }) =>
    Effect.sync(() => {
      try {
        localStorage.setItem(STORAGE_KEY, manager);
      } catch {}
    }),
);

/** Reports the pick kept from an earlier visit, then each one made in another tab. */
const FollowManager = Mount.makeStream("FollowManager", {}, (_node: Element) =>
  Stream.callback<string>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const onStorage = (event: StorageEvent) => {
          if (event.key === STORAGE_KEY && event.newValue !== null)
            Queue.offerUnsafe(queue, event.newValue);
        };
        addEventListener("storage", onStorage);
        const manager = stored();
        if (manager !== null) Queue.offerUnsafe(queue, manager);
        return () => removeEventListener("storage", onStorage);
      }),
      (stop) => Effect.sync(stop),
    ),
  ),
);

/** Writes `text` to the clipboard and says how it went; the label comes back after a moment. */
const CopyText = Command.make(
  "CopyText",
  { args: { id: Schema.String, text: Schema.String } },
  ({ id, text }) =>
    Effect.tryPromise(() => navigator.clipboard.writeText(text)).pipe(
      Effect.match({
        onSuccess: () => HomePageMessage.Copied({ id, ok: true }),
        onFailure: () => HomePageMessage.Copied({ id, ok: false }),
      }),
    ),
);

const Settle = Command.make("Settle", { args: { id: Schema.String } }, ({ id }) =>
  Effect.sleep(Duration.millis(1600)).pipe(Effect.as(HomePageMessage.Settled({ id }))),
);

/** Focus moved or not, there is nothing to report. */
const silent = () => Component.noop;

/** The id of fence `block`'s copy button. */
const fenceId = (block: number) => `fence-${block}`;

export const homePage = (module: LandingModule) => {
  const document = Markdown.decodeDocument(module.default);
  const fences = codeBlocks(document);
  const { title, description, hero, tagline } = module.frontmatter;
  return Html.component({
    name: "HomePage",
    model: Schema.Struct({
      manager: Schema.String,
      copied: Schema.NullOr(Schema.Struct({ id: Schema.String, ok: Schema.Boolean })),
      example: Schema.Number,
      steps: Schema.Boolean,
    }),
    message: HomePageMessage,
  }).make({
    init: () => ({ manager: managers[0]!.id, copied: null, example: 0, steps: false }),
    update: {
      PickedManager: ($, { manager }) =>
        $.evolve({ manager: () => manager }).run(
          SaveManager.make({ manager }).pipe(Command.asNoop),
        ),
      ReadManager: ($, { manager }) => $.evolve({ manager: () => manager }),
      ClickedCopy: ($, { id, text }) => $.run(CopyText.make({ id, text })),
      Copied: ($, { id, ok }) => $.evolve({ copied: () => ({ id, ok }) }).run(Settle.make({ id })),
      Settled: ($, { id }) => $.evolve({ copied: (copied) => (copied?.id === id ? null : copied) }),
      SelectedExample: ($, { index }) => $.evolve({ example: () => index }),
      PressedTabKey: ($, { index, key }) => {
        const next = tabFor(index, key) ?? index;
        return $.evolve({ example: () => next }).run(HtmlCommand.focus(Tab.at(next), silent));
      },
      ToggledSteps: ($, { open }) => $.evolve({ steps: () => open }),
    },
    head: () => Seo({ title, description, path: "/" }),
    view: (h, model) => {
      const flash = (id: string) =>
        model.copied?.id === id ? (model.copied.ok ? "Copied" : "Copy failed") : undefined;
      const copy = (id: string, text: string) => HomePageMessage.ClickedCopy({ id, text });
      const install = {
        manager: model.manager,
        pick: (manager: string) => HomePageMessage.PickedManager({ manager }),
        copy: (text: string) => copy("install", text),
        flash: flash("install"),
      };
      return h.div
        .class("home")
        .onMount(
          FollowManager().pipe(Mount.map((manager) => HomePageMessage.ReadManager({ manager }))),
        )
        .children(
          Hero(h, {
            title: hero,
            tagline,
            transfer: module.landing.transfer,
            install,
            prompt: agentPrompt(installCommand(model.manager)),
            copy,
            flash,
          }),
          Landing(h, {
            document,
            code: module.code,
            copied: fences.findIndex((_, block) => flash(fenceId(block)) !== undefined),
            copyFence: (block) => copy(fenceId(block), fences[block]?.value ?? ""),
            install,
            runs: {
              code: module.landing.runs,
              active: model.example,
              select: (index) => HomePageMessage.SelectedExample({ index }),
              press: (index, key) =>
                tabFor(index, key) === undefined
                  ? undefined
                  : HomePageMessage.PressedTabKey({ index, key }),
              steps: model.steps,
              toggleSteps: (open) => HomePageMessage.ToggledSteps({ open }),
              copy,
              flash,
            },
          }),
        );
    },
  });
};
