/**
 * Site pattern matching — mirror of `momentum_core::blocking` (Rust). Both run the cases in
 * `match.cases.json`, so a change on one side that is not made on the other fails a test.
 */

/** `*`-only glob. `whole`: the text must be consumed entirely; otherwise a prefix match. */
function glob(pattern: string, text: string, whole: boolean): boolean {
  const p = [...pattern];
  const t = [...text];
  let pi = 0;
  let ti = 0;
  let star: [number, number] | null = null;
  while (ti < t.length) {
    if (pi === p.length && !whole) return true;
    if (pi < p.length && p[pi] === "*") {
      star = [pi, ti];
      pi += 1;
    } else if (pi < p.length && p[pi] === t[ti]) {
      pi += 1;
      ti += 1;
    } else if (star) {
      pi = star[0] + 1;
      ti = star[1] + 1;
      star = [star[0], star[1] + 1];
    } else {
      return false;
    }
  }
  return p.slice(pi).every((c) => c === "*");
}

/** `[host without www., lowercase path + query]` of an http(s) URL, or null. */
function splitUrl(url: string): [string, string] | null {
  const lower = url.trim().toLowerCase();
  let rest: string;
  if (lower.startsWith("https://")) rest = lower.slice(8);
  else if (lower.startsWith("http://")) rest = lower.slice(7);
  else return null;
  const endMatch = rest.search(/[/?#]/);
  const end = endMatch === -1 ? rest.length : endMatch;
  const authority = rest.slice(0, end);
  let host = authority.split("@").pop() ?? authority;
  host = host.split(":")[0] ?? host;
  if (host.startsWith("www.")) host = host.slice(4);
  host = host.replace(/\.+$/, "");
  let path = rest.slice(end).split("#")[0] ?? "";
  if (path.startsWith("?")) path = `/${path}`;
  else if (path === "") path = "/";
  return [host, path];
}

/** Whether a normalized pattern (`host[/path]`, `*` wildcards) matches a URL. */
export function siteMatches(pattern: string, url: string): boolean {
  const parts = splitUrl(url);
  if (!parts) return false;
  const [host, path] = parts;
  const slash = pattern.indexOf("/");
  const pHost = slash === -1 ? pattern : pattern.slice(0, slash);
  const pPath = slash === -1 ? "" : pattern.slice(slash);
  const hostOk = pHost.includes("*")
    ? glob(pHost, host, true)
    : host === pHost || host.endsWith(`.${pHost}`);
  return hostOk && (pPath === "" || glob(pPath.toLowerCase(), path, false));
}

/** Normalizes user input the way the app stores it (used by tests; the app normalizes). */
export function normalizeSitePattern(input: string): string | null {
  let s = input.trim();
  if (!s) return null;
  const scheme = s.indexOf("://");
  if (scheme !== -1 && /^[a-z]+$/i.test(s.slice(0, scheme))) s = s.slice(scheme + 3);
  const slash = s.indexOf("/");
  let host = slash === -1 ? s : s.slice(0, slash);
  const path = (slash === -1 ? "" : s.slice(slash)).replace(/\/+$/, "");
  host = host.split("@").pop() ?? host;
  host = (host.split(":")[0] ?? host).toLowerCase();
  if (host.startsWith("www.")) host = host.slice(4);
  host = host.replace(/^\.+|\.+$/g, "");
  if (!host || !/^[a-z0-9.*_-]+$/.test(host)) return null;
  return `${host}${path}`;
}

/** Only regular web pages can be blocked (never browser or extension pages). */
export function isWebUrl(url: string | undefined): url is string {
  return !!url && /^https?:\/\//i.test(url);
}
