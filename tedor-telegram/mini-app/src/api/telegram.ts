// The API base. ``/api`` is proxied to the FastAPI backend by the Vite dev
// server (see vite.config.ts) and served by the same origin in production,
// where the backend mounts the built app or the reverse proxy forwards /api.
const API_BASE: string =
  (import.meta.env?.VITE_API_BASE_URL as string | undefined) || "/api";

// Kept in localStorage so closing the tab half way through a long form does not
// mean signing in again. The token itself expires after a day.
const TOKEN_KEY = "tedor_web_token";

/** The Telegram user the Mini App is running for, when opened from Telegram. */
export interface TelegramInitDataUser {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
  language_code?: string;
}

/**
 * The subset of ``window.Telegram.WebApp`` the Mini App uses. Declared here
 * rather than through ``@types/telegram-web-app`` so the app has no runtime
 * dependency beyond the SDK script in index.html.
 */
export interface TelegramWebApp {
  initData: string;
  initDataUnsafe?: { user?: TelegramInitDataUser; start_param?: string };
  ready?: () => void;
  expand?: () => void;
  setHeaderColor?: (color: string) => void;
  setBackgroundColor?: (color: string) => void;
  setBottomBarColor?: (color: string) => void;
  isVersionAtLeast?: (version: string) => boolean;
  onEvent?: (name: string, handler: () => void) => void;
  enableClosingConfirmation?: () => void;
  disableClosingConfirmation?: () => void;
  enableVerticalSwipes?: () => void;
  disableVerticalSwipes?: () => void;
  requestContact?: (callback: (shared: boolean) => void) => void;
  HapticFeedback?: { notificationOccurred: (kind: "success" | "error" | "warning") => void };
  MainButton?: {
    setParams: (params: Record<string, unknown>) => void;
    onClick: (handler: () => void) => void;
    offClick: (handler: () => void) => void;
    showProgress: (leaveActive?: boolean) => void;
    hideProgress: () => void;
    hide: () => void;
  };
  BackButton?: {
    show: () => void;
    hide: () => void;
    onClick: (handler: () => void) => void;
    offClick: (handler: () => void) => void;
  };
  colorScheme?: "light" | "dark";
  themeParams?: Record<string, string>;
}

declare global {
  interface Window {
    Telegram?: { WebApp?: TelegramWebApp };
  }
}

/** ``window.Telegram.WebApp``, or ``undefined`` outside Telegram. */
export function telegramWebApp(): TelegramWebApp | undefined {
  return typeof window === "undefined" ? undefined : window.Telegram?.WebApp;
}

/** The raw Init Data string Telegram signed, or ``""`` outside Telegram. */
export function initData(): string {
  return telegramWebApp()?.initData ?? "";
}

/**
 * True when the Mini App is running inside Telegram with signed Init Data.
 * This is the only mode in which the server trusts the caller's identity.
 */
export function hasInitData(): boolean {
  return initData().trim().length > 0;
}

/** The Telegram user from Init Data, when present. */
export function initDataUser(): TelegramInitDataUser | undefined {
  return telegramWebApp()?.initDataUnsafe?.user;
}

// For browsers that block storage: signed in until the tab closes.
let memoryToken: string | null = null;

/** The stored web-login JWT, or ``null`` when there is none. */
export function webToken(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(TOKEN_KEY) ?? memoryToken;
  } catch {
    return memoryToken;
  }
}

/** Store the web-login JWT. */
export function setWebToken(token: string): void {
  memoryToken = token;
  try {
    window.localStorage.setItem(TOKEN_KEY, token);
  } catch {
    /* memoryToken covers this tab */
  }
}

/** Forget the web-login JWT. */
export function clearWebToken(): void {
  memoryToken = null;
  try {
    window.localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* ignore */
  }
}

/**
 * Whether any credential the API accepts is available: signed Init Data from
 * Telegram, or a web-login token. Nothing that loads user data may be called
 * when this is false.
 */
export function hasCredentials(): boolean {
  return hasInitData() || Boolean(webToken());
}

/** Send a non-Telegram visitor to the login page, remembering where they were. */
export function redirectToLogin(): void {
  if (typeof window === "undefined") return;
  const here = window.location.hash.replace(/^#/, "");
  const params = new URLSearchParams(here);
  if (params.get("screen") === "login") return;
  const next = here ? `&next=${encodeURIComponent(here)}` : "";
  window.location.hash = `#screen=login${next}`;
}

/** The headers every authenticated API request carries. */
export function authHeaders(): Record<string, string> {
  const headers: Record<string, string> = {};
  const data = initData();
  if (data) {
    headers["X-Telegram-Init-Data"] = data;
    return headers;
  }
  const token = webToken();
  if (token) {
    headers["X-Telegram-Token"] = token;
  }
  return headers;
}

const SDK_URL = "https://telegram.org/js/telegram-web-app.js";

/** Whether Telegram opened this page: it leaves its launch data in the hash. */
export function openedByTelegram(): boolean {
  return (
    `${window.location.search}${window.location.hash}`.includes("tgWebApp") ||
    "TelegramWebviewProxy" in window ||
    window.sessionStorage.getItem("__telegram__initParams") !== null
  );
}

/**
 * The page a `t.me/<bot>?startapp=…` link asks for. Telegram allows only
 * letters, digits, `_` and `-` there, so it cannot carry a page address itself.
 */
export function startRoute(param: string | undefined): string | null {
  const [name, ref] = (param ?? "").split(/_(.*)/s);
  if (name === "job" && /^JOB-\d+$/.test(ref ?? "")) return `#screen=job&ref=${ref}`;
  if (name === "tutor" && /^TDR-\d+$/.test(ref ?? "")) return `#screen=profile&ref=${ref}`;
  return ["tutors", "jobs", "teach", "parent", "me", "support"].includes(param ?? "")
    ? `#screen=${param}`
    : null;
}

function followTheme(app: TelegramWebApp): void {
  const dark = app.colorScheme === "dark";
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  const paint = (method: ((color: string) => void) | undefined, color: string) => {
    try {
      method?.call(app, color);
    } catch {
      /* older Telegram versions */
    }
  };
  paint(app.setHeaderColor, dark ? "#0d1822" : "#ffffff");
  paint(app.setBackgroundColor, dark ? "#0d1822" : "#ffffff");
  paint(app.setBottomBarColor, dark ? "#0d1822" : "#ffffff");
}

/** Load Telegram's SDK when it is needed, then size the window to the content. */
export async function loadTelegram(): Promise<void> {
  let needed = false;
  try {
    needed = openedByTelegram();
  } catch {
    /* storage blocked: an ordinary browser */
  }
  if (!needed) return;
  await new Promise<void>((resolve) => {
    const script = document.createElement("script");
    script.src = SDK_URL;
    script.onload = () => resolve();
    script.onerror = () => resolve();
    window.setTimeout(resolve, 8000);
    document.head.appendChild(script);
  });
  const app = telegramWebApp();
  app?.ready?.();
  app?.expand?.();
  if (!app?.initData) return;
  followTheme(app);
  app.onEvent?.("themeChanged", () => followTheme(app));
  // Only on the way in: a reload keeps the page the person had moved on to.
  if (!window.location.hash.includes("screen=")) {
    const start = startRoute(app.initDataUnsafe?.start_param);
    if (start) window.history.replaceState(null, "", start);
  }
}

export { API_BASE, TOKEN_KEY };
