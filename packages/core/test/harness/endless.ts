/**
 * An answer that does not end by itself: 64 MiB of it, for a test that fails to end too. `sent` says
 * how many bytes were taken of it, and `isLeft` whether nobody reads it any more.
 */
export const endless = () => {
  const chunk = new Uint8Array(1024 * 1024).fill(0x20);
  const seen = { sent: 0, isLeft: false };
  const body = new ReadableStream<Uint8Array>({
    pull: (controller) => {
      if (seen.sent >= 64 * chunk.length) return controller.close();
      seen.sent += chunk.length;
      controller.enqueue(chunk);
    },
    cancel: () => {
      seen.isLeft = true;
    },
  });
  return { response: new Response(body), seen };
};
