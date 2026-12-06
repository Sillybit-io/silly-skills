/**
 * Tests for scripts/quality-gates/osv-query.ts.
 *
 * The verdict tests feed answers straight to osvVerdict. The script tests run
 * the script against a local server or a closed local port through
 * --endpoint, so no test reaches the real advisory service.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { MAX_PAGE_REQUESTS, osvVerdict } from "./osv-query.ts";

const SCRIPT = join(import.meta.dir, "osv-query.ts");

type Server = ReturnType<typeof Bun.serve>;
const servers: Server[] = [];

afterEach(() => {
  while (servers.length > 0) {
    servers.pop()?.stop(true);
  }
});

function serve(answer: (body: Record<string, unknown>, index: number) => Response): {
  url: string;
  requests: Record<string, unknown>[];
} {
  const requests: Record<string, unknown>[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const body = (await request.json()) as Record<string, unknown>;
      requests.push(body);
      return answer(body, requests.length - 1);
    },
  });
  servers.push(server);
  return { url: `http://127.0.0.1:${server.port}/v1/query`, requests };
}

async function runScript(args: string[]): Promise<{ exit: number; stdout: string }> {
  const proc = Bun.spawn([process.execPath, SCRIPT, ...args], { stdout: "pipe", stderr: "pipe" });
  const stdout = await new Response(proc.stdout).text();
  const exit = await proc.exited;
  return { exit, stdout };
}

describe("osvVerdict", () => {
  test("an empty object is clean", () => {
    expect(osvVerdict(200, "{}")).toEqual({ verdict: "clean" });
  });

  test("an empty vulns list is clean", () => {
    expect(osvVerdict(200, '{"vulns":[]}')).toEqual({ verdict: "clean" });
  });

  test("a vulns list with entries gives advisories and their ids", () => {
    expect(osvVerdict(200, '{"vulns":[{"id":"GHSA-xxxx-yyyy-zzzz","summary":"x"}]}')).toEqual({
      verdict: "advisories",
      ids: ["GHSA-xxxx-yyyy-zzzz"],
    });
  });

  test("a page token with no vulns entry asks for more", () => {
    expect(osvVerdict(200, '{"next_page_token":"abc"}')).toEqual({ verdict: "more", token: "abc" });
    expect(osvVerdict(200, '{"vulns":[],"next_page_token":"abc"}')).toEqual({ verdict: "more", token: "abc" });
  });

  test("status 503 with a JSON error body is an error", () => {
    expect(osvVerdict(503, '{"code":14,"message":"unavailable"}').verdict).toBe("error");
  });

  test("status 400 with a JSON error body is an error", () => {
    expect(osvVerdict(400, '{"code":3,"message":"invalid ecosystem"}').verdict).toBe("error");
  });

  test("status 200 with an error body is an error, not clean", () => {
    expect(osvVerdict(200, '{"code":3,"message":"invalid ecosystem"}').verdict).toBe("error");
  });

  test("a body that is not a JSON object is an error", () => {
    expect(osvVerdict(200, "").verdict).toBe("error");
    expect(osvVerdict(200, "not json").verdict).toBe("error");
    expect(osvVerdict(200, "[]").verdict).toBe("error");
    expect(osvVerdict(200, "null").verdict).toBe("error");
    expect(osvVerdict(200, '"text"').verdict).toBe("error");
  });

  test("any other key is an error", () => {
    expect(osvVerdict(200, '{"vulns":[],"extra":1}').verdict).toBe("error");
  });

  test("a vulns value that is not a list is an error", () => {
    expect(osvVerdict(200, '{"vulns":{}}').verdict).toBe("error");
  });

  test("a page token that is not a string is an error", () => {
    expect(osvVerdict(200, '{"next_page_token":5}').verdict).toBe("error");
    expect(osvVerdict(200, '{"next_page_token":""}').verdict).toBe("error");
  });
});

describe("osv-query.ts", () => {
  test("a clean answer prints clean and exits 0, with the documented request body", async () => {
    const server = serve(() => Response.json({}));
    const { exit, stdout } = await runScript(["left-pad", "1.3.0", "--endpoint", server.url]);
    expect(exit).toBe(0);
    expect(stdout.trim()).toBe("clean left-pad@1.3.0");
    expect(server.requests).toEqual([{ package: { name: "left-pad", ecosystem: "npm" }, version: "1.3.0" }]);
  });

  test("an answer that lists an advisory prints its id and exits 1", async () => {
    const server = serve(() => Response.json({ vulns: [{ id: "GHSA-aaaa-bbbb-cccc" }] }));
    const { exit, stdout } = await runScript(["lodash", "4.17.20", "--endpoint", server.url]);
    expect(exit).toBe(1);
    expect(stdout.trim()).toBe("advisories lodash@4.17.20: GHSA-aaaa-bbbb-cccc");
  });

  test("status 503 with a JSON error body exits 2", async () => {
    const server = serve(() => Response.json({ code: 14, message: "unavailable" }, { status: 503 }));
    const { exit, stdout } = await runScript(["left-pad", "1.3.0", "--endpoint", server.url]);
    expect(exit).toBe(2);
    expect(stdout.startsWith("error left-pad@1.3.0:")).toBe(true);
  });

  test("a page token is followed, and a clean last page is clean", async () => {
    const server = serve((_body, index) => (index === 0 ? Response.json({ next_page_token: "p1" }) : Response.json({})));
    const { exit } = await runScript(["left-pad", "1.3.0", "--endpoint", server.url]);
    expect(exit).toBe(0);
    expect(server.requests.length).toBe(2);
    expect(server.requests[1]?.page_token).toBe("p1");
  });

  test("more pages after five follow-up requests is an error", async () => {
    const server = serve((_body, index) => Response.json({ next_page_token: `p${index}` }));
    const { exit, stdout } = await runScript(["left-pad", "1.3.0", "--endpoint", server.url]);
    expect(exit).toBe(2);
    expect(stdout.startsWith("error ")).toBe(true);
    expect(server.requests.length).toBe(MAX_PAGE_REQUESTS + 1);
  });

  test("a request that cannot connect exits 2", async () => {
    const { exit, stdout } = await runScript(["left-pad", "1.3.0", "--endpoint", "http://127.0.0.1:1/"]);
    expect(exit).toBe(2);
    expect(stdout.startsWith("error left-pad@1.3.0:")).toBe(true);
  });

  test("a missing argument exits 2", async () => {
    const { exit } = await runScript(["left-pad"]);
    expect(exit).toBe(2);
  });
});
