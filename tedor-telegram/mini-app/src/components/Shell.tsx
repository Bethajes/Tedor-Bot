/** The frame around every page: header, footer, and the phone's tabs. */

import { useEffect, useRef, type ReactNode } from "react";
import { hasCredentials, telegramWebApp } from "../api/telegram";
import { inTelegram } from "../lib/telegramUi";
import type { Screen } from "../pages/route";
import Icon, { type IconName } from "./Icon";
import Logo from "./Logo";

interface Link {
  screen: Screen;
  label: string;
  short: string;
  icon: IconName;
  also: Screen[];
}

const LINKS: Link[] = [
  { screen: "tutors", label: "Find a tutor", short: "Tutors", icon: "tutors", also: ["profile", "parent"] },
  { screen: "jobs", label: "Tutoring jobs", short: "Jobs", icon: "jobs", also: ["job"] },
  { screen: "teach", label: "Teach with us", short: "Teach", icon: "teach", also: ["tutor"] },
];

/** Forms keep the whole screen: tabs beside a half-finished form get hit by accident. */
const FOCUSED: Screen[] = ["parent", "tutor"];

export default function Shell({
  screen,
  routeKey,
  title,
  children,
}: {
  screen: Screen;
  routeKey: string;
  title: string;
  children: ReactNode;
}) {
  const main = useRef<HTMLElement | null>(null);
  const first = useRef(true);
  const signedIn = hasCredentials();
  // Telegram draws its own title bar and back button above the page, so ours
  // would be a second one. Its main button takes the tabs' place.
  const embedded = inTelegram();
  const showTabs = !FOCUSED.includes(screen) && !(embedded && screen === "job");

  useEffect(() => {
    document.title = title === "Home" ? "Tedor Tutors" : `${title} | Tedor Tutors`;
    // A hash change does not move focus or scroll by itself; without this a new
    // page opens half way down and a screen reader is told nothing.
    if (first.current) {
      first.current = false;
      return;
    }
    window.scrollTo?.(0, 0);
    main.current?.focus({ preventScroll: true });
  }, [routeKey, title]);

  useEffect(() => {
    const button = telegramWebApp()?.BackButton;
    if (!button) return;
    const back = () => window.history.back();
    if (screen === "home") button.hide();
    else {
      button.show();
      button.onClick(back);
    }
    return () => button.offClick(back);
  }, [screen]);

  const tabs: Link[] = [
    { screen: "home", label: "Home", short: "Home", icon: "home", also: [] },
    ...LINKS,
    signedIn
      ? { screen: "me", label: "My account", short: "Account", icon: "account", also: ["admin", "support"] }
      : { screen: "login", label: "Sign in", short: "Sign in", icon: "account", also: [] },
  ];
  const account = tabs[tabs.length - 1];
  const current = (link: Link) => (link.screen === screen || link.also.includes(screen) ? "page" : undefined);

  return (
    <div className="flex min-h-screen flex-col pt-[var(--tg-content-safe-area-inset-top,0px)]">
      <a
        href="#main"
        className="sr-only z-20 bg-flame px-4 py-2 font-semibold text-navy focus:not-sr-only focus:fixed"
        onClick={(event) => {
          event.preventDefault();
          main.current?.focus();
        }}
      >
        Skip to content
      </a>
      {embedded ? null : (
        <header className="border-b border-rule bg-surface">
          <div className="wrap flex h-16 items-center justify-between gap-6 sm:h-20">
            <a href="#screen=home" className="flex items-center gap-2.5 text-xl font-bold tracking-tight">
              <Logo className="h-9 sm:h-10" />
              Tedor Tutors
            </a>
            <nav className="hidden items-center gap-7 md:flex" aria-label="Main">
              {LINKS.map((link) => (
                <a
                  key={link.screen}
                  href={`#screen=${link.screen}`}
                  aria-current={current(link)}
                  className="border-b-[3px] border-transparent py-1.5 font-medium hover:text-brand-ink aria-[current=page]:border-flame"
                >
                  {link.label}
                </a>
              ))}
              <a href={`#screen=${account.screen}`} aria-current={current(account)} className="btn btn-primary">
                {account.label}
              </a>
            </nav>
          </div>
        </header>
      )}

      <main id="main" ref={main} tabIndex={-1} className="flex-1 outline-none">
        {children}
      </main>

      {FOCUSED.includes(screen) ? (
        <div className="h-16" />
      ) : (
        <footer className={`mt-20 bg-page pt-10 text-muted ${showTabs ? "pb-28 md:pb-10" : "pb-10"}`}>
          <div className="wrap flex flex-wrap items-center justify-between gap-x-10 gap-y-5">
            <p className="flex items-center gap-3">
              <Logo className="h-7" />
              Home and online tutoring, Addis Ababa
            </p>
            <nav aria-label="More" className="flex flex-wrap gap-x-6 gap-y-2">
              <a className="link" href="#screen=parent">Request a tutor</a>
              <a className="link" href="#screen=teach">Teach with us</a>
              <a className="link" href="#screen=support">Contact us</a>
            </nav>
          </div>
        </footer>
      )}

      {showTabs ? (
        <nav
          aria-label="Tabs"
          className="fixed inset-x-0 bottom-0 z-10 grid grid-cols-5 border-t border-rule bg-surface pb-[max(env(safe-area-inset-bottom),var(--tg-safe-area-inset-bottom,0px))] md:hidden"
        >
          {tabs.map((link) => (
            <a
              key={link.screen}
              href={`#screen=${link.screen}`}
              aria-current={current(link)}
              className="group flex flex-col items-center gap-0.5 pb-2 pt-2.5 text-xs font-semibold text-muted aria-[current=page]:text-brand-ink"
            >
              <span className="rounded-turn px-3.5 py-1 group-aria-[current=page]:bg-tint-strong">
                <Icon name={link.icon} />
              </span>
              {link.short}
            </a>
          ))}
        </nav>
      ) : null}
    </div>
  );
}
