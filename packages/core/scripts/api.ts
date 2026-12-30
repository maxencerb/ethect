/**
 * What each published package exports, with its types, as one text: the `api.d.ts` beside its
 * `package.json`. A change of the public API is a change of that file, so a pull request shows it.
 *
 *   vp run api          builds the packages, and writes the three files
 *   vp run check:api    says which one differs from what the packages export, and shows how
 *
 * The text is made of the declarations that the build writes: those of each path in `exports`, then
 * what these name in other files. The documentation and the imports are left out.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

/** A declaration, or a list of names that a file exports. */
interface Statement {
  readonly text: string;
  readonly names: ReadonlyArray<string>;
  readonly words: ReadonlySet<string>;
}

interface Declarations {
  readonly statements: ReadonlyArray<Statement>;
  /** Where a name of the file comes from. The name `*` is all of a file. */
  readonly from: ReadonlyMap<string, { readonly file: string; readonly name: string }>;
  /** The files that it exports whole. */
  readonly all: ReadonlyArray<string>;
}

const withoutComments = (text: string) =>
  text.replace(
    /("(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`)|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,
    (_, quoted?: string) => quoted ?? "",
  );

/** The statements of a file. One starts at the margin; what follows is indented, or closes it. */
const split = (text: string): ReadonlyArray<string> => {
  const statements: Array<string> = [];
  for (const line of withoutComments(text).split("\n")) {
    if (line.trim() === "") continue;
    if (/^[\w@]/.test(line) || statements.length === 0) statements.push(line.trimEnd());
    else statements.push(`${statements.pop()}\n${line.trimEnd()}`);
  }
  return statements;
};

/** The names between the braces of an `import` or an `export`: what each is, and is called here. */
const listed = (text: string) =>
  (/\{([^}]*)\}/.exec(text)?.[1] ?? "").split(",").flatMap((one) => {
    const [name, as = name] = one
      .trim()
      .replace(/^type /, "")
      .split(" as ");
    return name ? [{ name, as: as! }] : [];
  });

const DECLARED =
  /^(?:export )?(?:declare )?(?:abstract )?(?:const|let|function|class|interface|type|namespace|enum) ([\w$]+)/;

const parse = (path: string, source: string): Declarations => {
  const from = new Map<string, { file: string; name: string }>();
  const all: Array<string> = [];
  const statements: Array<Statement> = [];
  for (const text of split(source)) {
    const module = /^(?:import|export) .*\bfrom "([^"]+)"/s.exec(text)?.[1];
    if (module === undefined) {
      if (text.startsWith("import ") || text === "export {};") continue;
      const declared = DECLARED.exec(text)?.[1];
      const names = declared === undefined ? listed(text).map(({ as }) => as) : [declared];
      statements.push({ text, names, words: new Set(text.match(/[\w$]+/g)) });
      continue;
    }
    const names = listed(text);
    if (module.startsWith(".")) {
      const file = normalize(join(dirname(path), module)).replace(/\.mjs$/, ".d.mts");
      const whole = /\* as ([\w$]+)/.exec(text)?.[1];
      if (whole !== undefined) from.set(whole, { file, name: "*" });
      else if (text.startsWith("export *")) all.push(file);
      for (const { name, as } of names) from.set(as, { file, name });
    }
    if (text.startsWith("export ")) {
      const exported = names.map(({ as }) => as);
      statements.push({ text, names: exported, words: new Set(exported) });
    }
  }
  return { statements, from, all };
};

/** What the package in a folder exports. */
const apiOf = (root: string): string => {
  const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
    readonly name: string;
    readonly exports: Record<string, unknown>;
  };
  const files = new Map<string, Declarations | undefined>();
  const read = (path: string) => {
    if (!files.has(path)) {
      const file = join(root, path);
      files.set(path, existsSync(file) ? parse(path, readFileSync(file, "utf8")) : undefined);
    }
    return files.get(path);
  };

  const kept = new Map<string, Set<Statement>>();
  const keep = (path: string, statement: Statement) => {
    const those = kept.get(path) ?? new Set();
    kept.set(path, those);
    if (those.has(statement)) return;
    those.add(statement);
    for (const word of statement.words) follow(path, word, statement.text);
  };
  /** Keeps what a name stands for in a file. `text` is where it was read. */
  const follow = (path: string, name: string, text: string): void => {
    const file = read(path);
    if (file === undefined) return;
    const origin = file.from.get(name);
    if (origin?.name === "*") {
      const members = new RegExp(`\\b${name.replaceAll("$", "\\$")}\\.([\\w$]+)`, "g");
      for (const [, member] of text.matchAll(members)) follow(origin.file, member!, "");
    } else if (origin !== undefined) follow(origin.file, origin.name, "");
    for (const one of file.statements) if (one.names.includes(name)) keep(path, one);
    if (origin === undefined) for (const other of file.all) follow(other, name, "");
  };
  const keepAll = (path: string): void => {
    const file = read(path);
    if (file === undefined) throw new Error(`${join(root, path)} is not built`);
    for (const one of file.statements) keep(path, one);
    file.all.forEach(keepAll);
  };

  const exported = new Map<string, Array<string>>();
  for (const [path, file] of Object.entries(manifest.exports)) {
    if (typeof file !== "string" || !file.endsWith(".mjs")) continue;
    const declarations = normalize(file).replace(/\.mjs$/, ".d.mts");
    exported.set(declarations, [
      ...(exported.get(declarations) ?? []),
      join(manifest.name, path).replaceAll("\\", "/"),
    ]);
  }
  for (const file of exported.keys()) keepAll(file);

  const parts = [...kept]
    .sort(([a], [b]) => Number(!exported.has(a)) - Number(!exported.has(b)) || (a < b ? -1 : 1))
    .map(([file, statements]) => {
      const title =
        exported.get(file)?.join(", ") ??
        `named above: ${file.replace(/^dist\//, "").replace(/\.d\.mts$/, "")}`;
      const inOrder = read(file)!.statements.filter((one) => statements.has(one));
      return `// ${title}\n${inOrder.map(({ text }) => text).join("\n")}\n`;
    });
  return [`// What ${manifest.name} exports. Written by \`vp run api\`.\n`, ...parts].join("\n");
};

const packages = fileURLToPath(new URL("../../", import.meta.url));
const writes = process.argv.includes("--write");
for (const name of ["core", "walletconnect", "ui"]) {
  const file = join(packages, name, "api.d.ts");
  const text = apiOf(join(packages, name));
  if (existsSync(file) && readFileSync(file, "utf8") === text) continue;
  if (writes) writeFileSync(file, text);
  else {
    console.error(`The API of packages/${name} changed. If you want that: \`vp run api\`.\n`);
    const diff = ["--no-pager", "diff", "--no-index", "--", file, "-"];
    spawnSync("git", diff, { input: text, stdio: ["pipe", "inherit", "inherit"] });
    process.exitCode = 1;
  }
}
