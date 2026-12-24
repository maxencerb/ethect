// The page of a Safe: it passes on what the app in its frame asks to `TestSafe`.
addEventListener("message", async ({ data, source }) => {
  if (typeof data?.id !== "string" || typeof data.method !== "string") return;
  const response = await fetch("/__stand-ins/safe", { method: "POST", body: JSON.stringify(data) });
  const answer = await response.json();
  (source as Window).postMessage({ id: data.id, ...answer }, location.origin);
});
