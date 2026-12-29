import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";
import { clearWebToken } from "../api/telegram";

window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;

beforeEach(() => {
  window.location.hash = "";
});

afterEach(() => {
  cleanup();
  clearWebToken();
  window.localStorage.clear();
  window.sessionStorage.clear();
  delete window.Telegram;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
