const pending = new WeakMap<HTMLElement, number>();

function flash(button: HTMLElement, text: string): void {
  const label = button.querySelector<HTMLElement>(".copy-label") ?? button;
  const original = (label.dataset.original ??= label.textContent ?? "");
  clearTimeout(pending.get(button));
  label.textContent = text;
  button.setAttribute("data-copied", "");
  const timer = window.setTimeout(() => {
    label.textContent = original;
    button.removeAttribute("data-copied");
    pending.delete(button);
  }, 1600);
  pending.set(button, timer);
}

export async function copy(text: string, button: HTMLElement): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    flash(button, "Copied");
  } catch {
    flash(button, "Copy failed");
  }
}
