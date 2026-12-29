/** A stand-in for the API: paths to answers, and a record of what was sent. */
import { vi } from "vitest";

type Answer = unknown | ((body: unknown) => unknown);

export class Refusal {
  constructor(
    readonly status: number,
    readonly detail: string,
  ) {}
}

export function serve(routes: Record<string, Answer>) {
  const calls: { method: string; path: string; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const method = init.method ?? "GET";
      const path = String(url).replace(/^\/api/, "");
      const body = typeof init.body === "string" ? JSON.parse(init.body) : init.body;
      calls.push({ method, path, body });
      const key = [`${method} ${path}`, `${method} ${path.split("?")[0]}`].find((k) => k in routes);
      let answer = key ? routes[key] : new Refusal(404, "Not found");
      if (typeof answer === "function") answer = (answer as (b: unknown) => unknown)(body);
      return answer instanceof Refusal
        ? new Response(JSON.stringify({ detail: answer.detail }), { status: answer.status })
        : new Response(JSON.stringify(answer), { status: 200 });
    }),
  );
  return {
    calls,
    sent: (method: string, path: string) =>
      calls.filter((call) => call.method === method && call.path === path),
  };
}

export function signIn(): void {
  window.localStorage.setItem("tedor_web_token", "token");
}
