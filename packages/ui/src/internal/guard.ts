/**
 * What is pressed over the page is for what is over the page.
 *
 * ```text
 * Escape            closes the panel, or the request, that it is pressed in, and the page does not hear
 *                   of it: the button may be in a dialog of the page, that the same key closes
 * a double press    the first one opens a panel, or makes it smaller, and the second one falls beside
 *                   it. A press beside a panel closes it: not that one
 * a dialog          that the page opens over a panel closes it: a wallet may ask in one. The panel takes
 *                   the presses of the whole page: nothing in the dialog could be pressed, nor in the
 *                   panel under it. One that is a live region can be, and the panel stays. In a shadow
 *                   root it is not heard as it opens, but it takes the focus
 * a popover         that is over a panel closes it once the mouse is on it. The panel makes it `inert`:
 *                   a press on "Approve" would go through it, to "Disconnect" under it
 * the focus         goes to the button of the wallet as a panel closes. When a program opened the panel,
 *                   that button gives it to what had it, if it is still there and can take it
 *                   a page that gives it to a field of its own as the panel closes is not robbed of it
 * ```
 */
import { Effect } from "effect";

/** What a panel leaves the presses of, wherever it is in the page. */
const LEFT =
  '[aria-live], [role="alert"], [role="status"], [role="log"], output, [data-effect-ui-devtools]';

/** What the kit marks the button with that it gives the focus to, as a panel closes. */
const MARK = "data-final-focus";

/** How soon after another one a press is the second of a double one, in milliseconds. */
const DOUBLE = 500;

/**
 * Hears what is pressed before the page and the panel do, until the scope closes. `element` is around
 * all that is drawn at a place of the page. What it gives is called as a program opens the panel.
 */
export const guard = (
  element: Element,
  panel: { readonly isOpen: () => boolean; readonly close: () => void },
) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      /** Whether a panel is there to see: until the transition is over, for one that closes. */
      const isDrawn = () => element.querySelector(".ethect-popup") !== null;

      /** What had the focus as a program opened the panel. */
      let had: Element | null = null;
      const onReturn = ({ target }: Event) => {
        if (had === null || !(target instanceof Element && target.matches(`[${MARK}]`))) return;
        const last = had;
        had = null;
        // with no panel to see, a person brought the focus here
        if (isDrawn() && last instanceof HTMLElement) last.focus({ preventScroll: true });
      };

      const hearing = new AbortController();
      const options = { capture: true, signal: hearing.signal };
      /** What was pressed and what is around it, up to `element`. None when it is somewhere else. */
      const pressed = (event: Event) => {
        const path = event.composedPath();
        return path.slice(0, path.indexOf(element) + 1).filter((one) => one instanceof Element);
      };

      const onKey = (event: KeyboardEvent) => {
        // the key that ends a word of a Japanese or a Chinese keyboard
        const isWriting = event.isComposing || event.keyCode === 229;
        if (event.key !== "Escape" || isWriting) return;
        const path = pressed(event);
        // The browser closes that one by itself. The page may have its focus: a press on its text gives it
        // to the page in Safari before 18.2, and a script of the page may take it.
        const isRequest =
          path.some(({ localName }) => localName === "dialog") ||
          (event.target === document.body && element.querySelector("dialog:modal") !== null);
        if (!isRequest && (path.length === 0 || !panel.isOpen())) return;
        event.stopPropagation();
        if (isRequest) return;
        event.preventDefault();
        panel.close();
      };

      /** Whether it is of something else in the page, whose presses an open panel takes. */
      const isBlocked = (event: Event) =>
        panel.isOpen() &&
        pressed(event).length === 0 &&
        event.target instanceof Element &&
        event.target.closest(LEFT) === null;

      let last = -Infinity;
      const onPress = (event: PointerEvent) => {
        const path = pressed(event);
        const isBeside =
          panel.isOpen() &&
          path.length > 0 &&
          !path.some((one) => one.matches('dialog, [role="dialog"]'));
        const isDouble = event.timeStamp - last < DOUBLE;
        if (isBeside && isDouble) return event.stopPropagation();
        last = event.timeStamp;
      };

      const onOver = (event: PointerEvent) => {
        const box = element.querySelector('[role="dialog"]')?.getBoundingClientRect();
        const { clientX: x, clientY: y } = event;
        const isOver =
          box !== undefined && x > box.left && x < box.right && y > box.top && y < box.bottom;
        if (isOver && isBlocked(event)) panel.close();
      };
      /**
       * The kit gives the focus to what has its mark a frame after the panel closed, wherever the focus is
       * by then. With no mark, it leaves the focus to the page that took it.
       */
      const stay = () => {
        had = null;
        const button = element.querySelector(`[${MARK}]`);
        const mark = button?.getAttribute(MARK);
        if (button == null || mark == null) return;
        button.removeAttribute(MARK);
        requestAnimationFrame(() => button.setAttribute(MARK, mark));
      };
      const onFocus = (event: FocusEvent) => {
        // while the panel is open it takes the focus back before it is heard here: not from a dialog
        if (pressed(event).length === 0 && isDrawn()) stay();
        if (isBlocked(event)) panel.close();
      };

      const onToggle = (event: Event) => {
        const { target } = event;
        const isModal = target instanceof Element && target.matches("dialog:modal");
        // the marks of the panel do not say it: they move with the mouse, and go inside a dialog that
        // has a live region
        if (isModal && isBlocked(event)) panel.close();
      };

      window.addEventListener("keydown", onKey, options);
      window.addEventListener("toggle", onToggle, options);
      window.addEventListener("pointerdown", onPress, options);
      window.addEventListener("pointerover", onOver, options);
      window.addEventListener("focusin", onFocus, options);
      // heard here: what moves in a shadow root is not told to what is around it
      element.addEventListener("focusin", onReturn, options);
      return {
        hearing,
        opens: () => {
          had = document.activeElement;
          while (had?.shadowRoot?.activeElement) had = had.shadowRoot.activeElement;
        },
      };
    }),
    ({ hearing }) => Effect.sync(() => hearing.abort()),
  ).pipe(Effect.map(({ opens }) => opens));
