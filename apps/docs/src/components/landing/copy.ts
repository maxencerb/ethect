// Copies a text and says so on the button for 1.6s: "Copied", or how to copy by hand.
export function flash(button: HTMLElement, text: string): void {
  const label = button.querySelector<HTMLElement>(".copy-label") ?? button;
  const original = label.textContent;
  label.textContent = text;
  button.setAttribute("data-copied", "");
  window.setTimeout(() => {
    label.textContent = original;
    button.removeAttribute("data-copied");
  }, 1600);
}

export async function copy(text: string, button: HTMLElement): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    flash(button, "Copied");
  } catch {
    flash(button, "Press ⌘C");
  }
}

/** Whether the reader asked for less motion: every animation then shows its last frame. */
export const reducedMotion = (): boolean =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;
