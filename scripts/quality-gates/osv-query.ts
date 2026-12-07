/**
 * Ask the OSV advisory service whether one npm package version has known
 * advisories, and fail closed on anything that is not a clear answer.
 *
 * Usage: bun scripts/quality-gates/osv-query.ts <name> <version> [--endpoint <url>]
 *
 * Prints one line and exits 0 for `clean`, 1 for `advisories`, and 2 for
 * `error`. Bun built-ins only.
 */

export const OSV_ENDPOINT = "https://api.osv.dev/v1/query";
export const MAX_PAGE_REQUESTS = 5;
const REQUEST_TIMEOUT_MS = 30_000;

export type OsvVerdict =
  | { verdict: "clean" }
  | { verdict: "advisories"; ids: string[] }
  | { verdict: "more"; token: string }
  | { verdict: "error"; reason: string };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function advisoryId(entry: unknown): string {
  if (isPlainObject(entry) && typeof entry.id === "string" && entry.id.length > 0) {
    return entry.id;
  }
  return "(advisory without id)";
}

/** Classify one answer of the OSV query endpoint. */
export function osvVerdict(status: number, body: string): OsvVerdict {
  if (status !== 200) {
    return { verdict: "error", reason: `HTTP ${status}` };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return { verdict: "error", reason: "body is not JSON" };
  }
  if (!isPlainObject(parsed)) {
    return { verdict: "error", reason: "body is not a JSON object" };
  }
  const keys = Object.keys(parsed);
  const unknownKeys = keys.filter((key) => key !== "vulns" && key !== "next_page_token");
  if (unknownKeys.length > 0) {
    return { verdict: "error", reason: `unexpected key ${unknownKeys.join(", ")}` };
  }
  const vulns = parsed.vulns;
  if (vulns !== undefined && !Array.isArray(vulns)) {
    return { verdict: "error", reason: "vulns is not a list" };
  }
  if (Array.isArray(vulns) && vulns.length > 0) {
    return { verdict: "advisories", ids: vulns.map(advisoryId) };
  }
  const token = parsed.next_page_token;
  if (token !== undefined) {
    if (typeof token !== "string" || token.length === 0) {
      return { verdict: "error", reason: "next_page_token is not a string" };
    }
    return { verdict: "more", token };
  }
  return { verdict: "clean" };
}

/** Query one package version, following page tokens up to the limit. */
export async function queryOsv(
  name: string,
  version: string,
  endpoint: string = OSV_ENDPOINT,
): Promise<Exclude<OsvVerdict, { verdict: "more" }>> {
  let pageToken: string | undefined;
  for (let request = 0; request <= MAX_PAGE_REQUESTS; request++) {
    const payload: Record<string, unknown> = {
      package: { name, ecosystem: "npm" },
      version,
    };
    if (pageToken !== undefined) {
      payload.page_token = pageToken;
    }
    let status: number;
    let body: string;
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      status = response.status;
      body = await response.text();
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      return { verdict: "error", reason: `request failed: ${reason}` };
    }
    const result = osvVerdict(status, body);
    if (result.verdict !== "more") {
      return result;
    }
    pageToken = result.token;
  }
  return { verdict: "error", reason: `still more pages after ${MAX_PAGE_REQUESTS} page requests` };
}

function exitCode(result: Exclude<OsvVerdict, { verdict: "more" }>): number {
  if (result.verdict === "clean") return 0;
  if (result.verdict === "advisories") return 1;
  return 2;
}

function describe(name: string, version: string, result: Exclude<OsvVerdict, { verdict: "more" }>): string {
  const target = `${name}@${version}`;
  if (result.verdict === "clean") return `clean ${target}`;
  if (result.verdict === "advisories") return `advisories ${target}: ${result.ids.join(" ")}`;
  return `error ${target}: ${result.reason}`;
}

function parseArgs(argv: string[]): { name: string; version: string; endpoint: string } | string {
  const positional: string[] = [];
  let endpoint = OSV_ENDPOINT;
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index] as string;
    if (arg === "--endpoint") {
      const value = argv[index + 1];
      if (value === undefined || value.length === 0) return "--endpoint needs a URL";
      endpoint = value;
      index++;
    } else if (arg.startsWith("--")) {
      return `unknown option ${arg}`;
    } else {
      positional.push(arg);
    }
  }
  if (positional.length !== 2) return "usage: osv-query.ts <name> <version> [--endpoint <url>]";
  const [name, version] = positional as [string, string];
  return { name, version, endpoint };
}

if (import.meta.main) {
  const args = parseArgs(process.argv.slice(2));
  if (typeof args === "string") {
    console.log(`error: ${args}`);
    process.exit(2);
  }
  const result = await queryOsv(args.name, args.version, args.endpoint);
  console.log(describe(args.name, args.version, result));
  process.exit(exitCode(result));
}
