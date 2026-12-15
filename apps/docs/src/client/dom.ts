/**
 * Small DOM helpers for programs that render on every frame: each write is skipped when the
 * element already shows the value, so a render that changes nothing costs only the reads.
 */
import { Stream } from "effect";

/** The events of `type` on `target`, for as long as the stream is read. */
export const events = <K extends keyof HTMLElementEventMap>(target: EventTarget, type: K) =>
  Stream.fromEventListener<HTMLElementEventMap[K]>(target, type);

export function text(element: Element, value: string) {
  if (element.textContent !== value) element.textContent = value;
}

export function attribute(element: Element, name: string, value: string) {
  if (element.getAttribute(name) !== value) element.setAttribute(name, value);
}

export function flag(element: Element, name: string, on: boolean) {
  if (element.hasAttribute(name) !== on) element.toggleAttribute(name, on);
}

export function style(element: HTMLElement, property: string, value: string) {
  if (element.style.getPropertyValue(property) !== value)
    element.style.setProperty(property, value);
}
