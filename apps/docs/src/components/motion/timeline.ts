// What the scenes draw with. They are here because each page with a scene has this file already.
/** A part of a move, from 0 before it starts to 1 once it has ended. */
export const clamp = (part: number) => Math.max(0, Math.min(1, part));
export const ease = (step: number) => step * step * (3 - 2 * step);
export const arc = (step: number) => Math.sin(Math.PI * step);

export function write(element: Element, value: string) {
  if (element.textContent !== value) element.textContent = value;
}

export function createTimeline(
  element: HTMLElement,
  duration: number,
  render: (time: number, playing: boolean) => void,
) {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const life = new AbortController();
  const options = { signal: life.signal };
  let time = reduced.matches ? duration : 0;
  let boundary = duration;
  let speed = 1;
  let playing = false;
  let visible = false;
  let previous = 0;
  let frame = 0;

  function draw() {
    render(time, playing);
    const active = playing && visible && !document.hidden;
    if (active !== element.hasAttribute("data-peak-playing")) {
      element.toggleAttribute("data-peak-playing", active);
    }
    if (active) frame = requestAnimationFrame(tick);
  }

  function tick(now: number) {
    if (!element.isConnected) return destroy();
    time = Math.min(boundary, time + (Math.max(0, now - previous) * speed) / 1000);
    previous = now;
    if (time >= boundary) playing = false;
    draw();
  }

  function sync() {
    cancelAnimationFrame(frame);
    previous = performance.now();
    draw();
  }

  function seek(position: number) {
    playing = false;
    time = Math.max(0, Math.min(position, duration));
    sync();
  }

  function destroy() {
    cancelAnimationFrame(frame);
    life.abort();
    observer.disconnect();
    if (element.hasAttribute("data-peak-playing")) {
      element.removeAttribute("data-peak-playing");
    }
  }

  const observer = new IntersectionObserver(([entry]) => {
    if (life.signal.aborted) return;
    visible = entry.isIntersecting;
    sync();
  });
  observer.observe(element);
  document.addEventListener("visibilitychange", sync, options);
  reduced.addEventListener("change", () => reduced.matches && seek(duration), options);
  draw();

  return {
    play(until = duration) {
      boundary = Math.min(duration, until);
      if (reduced.matches) return seek(boundary);
      if (time >= boundary) time = 0;
      playing = true;
      sync();
    },
    pause: () => seek(time),
    seek,
    setSpeed(rate: number) {
      speed = rate;
    },
    destroy,
    get time() {
      return time;
    },
    get playing() {
      return playing;
    },
  };
}
