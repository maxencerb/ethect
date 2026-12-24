/**
 * What a run of `publish.ts` does, by what it was started with:
 *
 * | Started with        | It                                                          |
 * | ------------------- | ----------------------------------------------------------- |
 * | `--plan`            | says what there is to publish, and changes nothing          |
 * | `--dry-run`         | packs, has npm check the tarball, and uploads and tags none |
 * | nothing, in GitHub's Actions | publishes and tags                                 |
 * | nothing, elsewhere  | refuses                                                     |
 */
export type Mode = "plan" | "dry-run" | "publish";

/** The mode of a run, or the reason why there is none. */
export const modeOf = (
  args: ReadonlyArray<string>,
  env: { readonly [name: string]: string | undefined },
): Mode | { readonly refused: string } => {
  const [flag, ...more] = args;
  if (more.length > 0 || (flag !== undefined && flag !== "--plan" && flag !== "--dry-run")) {
    return {
      refused: `Unknown arguments: ${args.join(" ")}. It takes \`--plan\`, \`--dry-run\`, or nothing.`,
    };
  }
  if (flag === "--plan") return "plan";
  if (flag === "--dry-run") return "dry-run";
  if (env["GITHUB_ACTIONS"] === "true") return "publish";
  return {
    refused:
      "This publishes to npm for real, and what is on npm cannot be taken back: it runs in `.github/workflows/release.yml` alone. Here, `--plan` says what would be published, and `--dry-run` has npm check it and uploads nothing.",
  };
};
