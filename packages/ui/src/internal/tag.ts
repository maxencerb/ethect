/**
 * The tag `<ethect-wallet>` of a page.
 *
 * ```text
 * the tag       is defined once, and a page cannot take it back. It draws nothing by itself
 *               a copy of this module that is loaded again finds it
 *
 * the layers    each draws every element of the tag, for as long as it is built
 *               of several, the last one does. Released, it gives them back to the one before
 *
 * an element    is drawn in its shadow root once it is on the page
 *               taken away and put back at once, it was moved, and is as it was
 * ```
 */
import { Context, Effect, Exit, Scope } from "effect";
import { names } from "./attributes.ts";

/** An element that is drawn. */
interface Drawn {
  /** One of its attributes changed. */
  readonly read: () => void;
  readonly close: () => void;
}
type Draw = (element: Element, root: ShadowRoot) => Drawn;

/** Who draws the elements. */
interface Tag {
  readonly add: (draw: Draw) => void;
  readonly remove: (draw: Draw) => void;
}

export const NAME = "ethect-wallet";
const key = Symbol.for("@ethect/ui/ethect-wallet");

const define = (view: typeof globalThis): Tag => {
  const layers = new Set<Draw>();
  const elements = new Set<EthectWallet>();
  const drawAll = () => {
    for (const element of elements) element.draw();
  };

  class EthectWallet extends view.HTMLElement {
    static readonly [key]: Tag = {
      add: (draw) => {
        layers.add(draw);
        drawAll();
      },
      remove: (draw) => {
        layers.delete(draw);
        drawAll();
      },
    };
    static readonly observedAttributes = names;
    readonly #root = this.attachShadow({ mode: "open" });
    #by: Draw | undefined;
    #drawn: Drawn | undefined;

    draw() {
      const by = elements.has(this) ? [...layers].at(-1) : undefined;
      if (by === this.#by) return;
      this.#drawn?.close();
      this.#by = by;
      this.#drawn = by?.(this, this.#root);
    }
    connectedCallback() {
      elements.add(this);
      this.draw();
    }
    /** A page that moves it with `moveBefore` calls this one, and none of the others. */
    connectedMoveCallback() {}
    disconnectedCallback() {
      queueMicrotask(() => {
        if (this.isConnected) return;
        elements.delete(this);
        this.draw();
      });
    }
    attributeChangedCallback() {
      this.#drawn?.read();
    }
  }
  view.customElements.define(NAME, EthectWallet);
  return EthectWallet[key];
};

/**
 * Draws every element of the tag until the scope closes. `draw` is for one of them: it draws until its
 * own scope closes, and gives what reads the attributes again.
 */
export const drawAll = Effect.fnUntraced(function* <R>(
  draw: (element: Element, root: ShadowRoot) => Effect.Effect<() => void, never, R | Scope.Scope>,
) {
  const context = yield* Effect.context<R | Scope.Scope>();
  const view = document.defaultView!;
  const defined = view.customElements.get(NAME) as { readonly [key]?: Tag } | undefined;
  const tag = defined?.[key] ?? define(view);
  const mine: Draw = (element, root) => {
    const scope = Scope.forkUnsafe(Context.get(context, Scope.Scope));
    return {
      read: Effect.runSyncWith(Context.add(context, Scope.Scope, scope))(draw(element, root)),
      close: () => void Effect.runFork(Scope.close(scope, Exit.void)),
    };
  };
  yield* Effect.acquireRelease(
    Effect.sync(() => tag.add(mine)),
    () => Effect.sync(() => tag.remove(mine)),
  );
});
