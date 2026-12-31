/**
 * What writes the changelogs, as `.changeset/config.json` says: `@changesets/changelog-github`, but for
 * its line on the dependencies, which names each commit once. A squashed pull request is one commit
 * with many changesets, and the line had its link once for each of them.
 */
import github from "@changesets/changelog-github";
import { Array } from "effect";

const lines: typeof github = {
  ...github,
  getDependencyReleaseLine: (changesets, ...rest) =>
    github.getDependencyReleaseLine(
      Array.dedupeWith(changesets, (one, other) => one.commit === other.commit),
      ...rest,
    ),
};

export default lines;
