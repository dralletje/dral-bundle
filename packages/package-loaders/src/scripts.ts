/**
 * Loader flags in a shell command (a package.json script) or in NODE_OPTIONS.
 * Naive on purpose: split on whitespace, no quoting or variables.
 */

const SEPARATORS = new Set(["&&", "||", ";", "|", "&"]);

/**
 * The loader flags among `tokens`, as written: --import, --require,
 * --loader and --experimental-loader anywhere, and -r where `shortRequire`
 * says it means --require. Each comes with its value.
 */
function loaderFlags(
  tokens: string[],
  shortRequire: boolean,
): { flag: string; value: string | undefined; written: string }[] {
  let found: { flag: string; value: string | undefined; written: string }[] =
    [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token === undefined) continue;
    const [, matched, inline] =
      token.match(
        /^(--import|--require|-r|--loader|--experimental-loader)(?:=(.*))?$/,
      ) ?? [];
    if (matched === undefined || (matched === "-r" && !shortRequire)) continue;
    const flag = matched === "-r" ? "--require" : matched;
    if (inline !== undefined) {
      found.push({ flag, value: inline, written: token });
    } else {
      const value = tokens[i + 1];
      found.push({
        flag,
        value,
        written: value === undefined ? token : `${token} ${value}`,
      });
      i++;
    }
  }
  return found;
}

/**
 * The `--import` values in a command, in order, without repeats; and every
 * other loader flag (--require, --loader, --experimental-loader), as written,
 * which the caller may refuse.
 *
 * --import and the long flags count in any command (`tsx --import …`
 * passes them to Node). -r counts only in a `node …` command, since in
 * others it means something else (`rm -r dist`).
 */
export function scriptLoaders(command: string): {
  imports: string[];
  other: string[];
} {
  let imports: string[] = [];
  let other: string[] = [];

  let segment: string[] = [];
  const finish = () => {
    const command = segment[0]?.split("/").pop();
    for (const { flag, value, written } of loaderFlags(
      segment,
      command === "node",
    )) {
      if (flag !== "--import") other.push(written);
      else if (value !== undefined && !imports.includes(value))
        imports.push(value);
    }
    segment = [];
  };
  for (const token of command.trim().split(/\s+/)) {
    if (token === "") continue;
    if (SEPARATORS.has(token)) finish();
    else segment.push(token);
  }
  finish();

  return { imports, other };
}

/**
 * The loader flags in a NODE_OPTIONS string, as written: --import,
 * --require (-r), --loader and --experimental-loader, with their values.
 */
export function loaderFlagsIn(nodeOptions: string): string[] {
  const tokens = nodeOptions
    .trim()
    .split(/\s+/)
    .filter((token) => token !== "");
  return loaderFlags(tokens, true).map(({ written }) => written);
}
