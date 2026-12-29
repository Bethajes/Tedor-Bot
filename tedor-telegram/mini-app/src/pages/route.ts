/**
 * Hash routing. Every page is `#screen=…`, because that is the form the bot's
 * buttons already use, and it needs no rewrite rule on any host.
 */

import { useEffect, useState } from "react";

export const SCREENS = [
  "home", "tutors", "profile", "jobs", "job", "teach", "tutor", "parent",
  "login", "me", "support", "admin",
] as const;

export type Screen = (typeof SCREENS)[number];

/** Extra values a page reads: filters, and where an admin is. */
const EXTRAS = ["subject", "grade", "area", "mode", "field", "tab", "status", "q"] as const;

export interface Route extends Partial<Record<(typeof EXTRAS)[number], string>> {
  screen: Screen;
  /** The thing being opened: a job, tutor or request reference. */
  ref?: string;
  /** Where to return after signing in. */
  next?: string;
}

function readHash(): string {
  if (typeof window === "undefined") return "";
  return window.location.hash.replace(/^#/, "");
}

export function parseRoute(hash: string = readHash()): Route {
  const params = new URLSearchParams(hash);
  const asked = (params.get("screen") ?? "").toLowerCase();
  const route: Route = {
    screen: (SCREENS as readonly string[]).includes(asked) ? (asked as Screen) : "home",
  };
  for (const key of ["ref", "next", ...EXTRAS] as const) {
    const value = params.get(key);
    if (value) route[key] = value;
  }
  return route;
}

export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(() => parseRoute());
  useEffect(() => {
    const onChange = () => setRoute(parseRoute());
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return route;
}

export function routeHash(route: Route): string {
  const params = new URLSearchParams();
  params.set("screen", route.screen);
  for (const key of ["ref", "next", ...EXTRAS] as const) {
    const value = route[key];
    if (value) params.set(key, value);
  }
  return `#${params.toString()}`;
}

export function navigate(route: Route): void {
  if (typeof window === "undefined") return;
  window.location.hash = routeHash(route);
}

/** Change the address without adding a step to the back button. */
export function replaceRoute(route: Route): void {
  window.history.replaceState(null, "", routeHash(route));
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}
