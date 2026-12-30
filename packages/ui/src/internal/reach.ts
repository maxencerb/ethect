/**
 * What the person can reach of a page. An app may have one button in its header and another in the menu
 * of a phone, and a program opens the one they see.
 *
 * ```text
 * cannot be reached    out of the page, not drawn, invisible
 *                      in something inert, or hidden from a screen reader
 *                      out of the modal dialog that is open
 *
 * is not shown         what is over the page all the same, a panel for one: when it is drawn in something
 *                      that is not drawn, or is inert
 * ```
 */

/** The element around another one, out of its shadow root too. */
export const around = (element: Element): Element | null => {
  const { assignedSlot, parentElement, parentNode } = element;
  // `host` is a property of a link as well: the kind of node says that it is a shadow root
  return (
    assignedSlot ??
    parentElement ??
    (parentNode?.nodeType === 11 ? (parentNode as ShadowRoot).host : null)
  );
};

/**
 * Whether an element is drawn, and with `isSeen` whether it is visible too. Safari says so since 17.4.
 * Before that its box and its style do: a page that threw here had no button. Chrome knows the names
 * `opacityProperty` and `visibilityProperty` since 121 only, and passes over a name that it does not know.
 */
const isDrawn = (element: Element, isSeen = false): boolean =>
  "checkVisibility" in element
    ? element.checkVisibility({ checkOpacity: isSeen, checkVisibilityCSS: isSeen })
    : (element as Element).getClientRects().length > 0 &&
      (!isSeen || getComputedStyle(element).visibility === "visible");

const isHidden = (element: Element): boolean =>
  element.hasAttribute("inert") || element.getAttribute("aria-hidden") === "true";

/**
 * The modal dialog that is over the page: the one that has the focus, else the last. One that is
 * closing is there until it is gone from the screen, and is inert.
 */
const modalOf = (page: Document): Element | undefined => {
  const open = [...page.querySelectorAll('dialog:modal, [aria-modal="true"]')].filter(
    (dialog) => isDrawn(dialog) && dialog.closest("[inert]") === null,
  );
  return open.findLast((dialog) => dialog.contains(page.activeElement)) ?? open.at(-1);
};

export const canReach = (element: Element): boolean => {
  if (!isDrawn(element, true)) return false;
  const modal = modalOf(element.ownerDocument);
  for (let at: Element | null = element; at !== null; at = around(at)) {
    if (at === modal) return true;
    if (isHidden(at)) return false;
  }
  // the dialog may be its own
  return modal === undefined || element.contains(modal);
};

export const isShown = (element: Element): boolean => {
  if (!isDrawn(element)) return false;
  for (let at: Element | null = element; at !== null; at = around(at)) {
    if (at.hasAttribute("inert")) return false;
  }
  return true;
};

/**
 * Where something that is added to a page can be reached: its end, or that of the modal dialog that is
 * open. One that does not say that it is modal, as those of Radix, hides the rest of the page.
 */
export const endOf = (page: Document): Element => {
  const dialog =
    modalOf(page) ?? page.activeElement?.closest('[role="dialog"], [role="alertdialog"]');
  const isModal =
    dialog?.matches('dialog, [aria-modal="true"]') === true ||
    [...page.body.children].some((child) => isHidden(child) && !child.contains(dialog ?? null));
  return dialog && isModal ? dialog : page.body;
};
