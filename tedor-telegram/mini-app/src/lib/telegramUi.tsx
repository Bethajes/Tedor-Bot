/**
 * What makes the site feel like part of Telegram when it is opened there.
 *
 * Everything here does nothing in an ordinary browser, and tolerates older
 * Telegram versions, where a missing method must not break the page.
 */

import { useEffect, useRef } from "react";
import api from "../api/client";
import { hasInitData, telegramWebApp } from "../api/telegram";

export const inTelegram = hasInitData;

function quietly(work: () => void): void {
  try {
    work();
  } catch {
    /* not supported by this version of Telegram */
  }
}

/** A short buzz: something worked, or something needs fixing. */
export function buzz(kind: "success" | "error"): void {
  quietly(() => telegramWebApp()?.HapticFeedback?.notificationOccurred(kind));
}

/** Ask before closing while there is something to lose. */
export function useClosingGuard(active: boolean): void {
  useEffect(() => {
    const app = telegramWebApp();
    if (!active || !app) return;
    // A long form is scrolled a lot, and a pull down would minimise the app.
    quietly(() => app.enableClosingConfirmation?.());
    quietly(() => app.disableVerticalSwipes?.());
    return () => {
      quietly(() => app.disableClosingConfirmation?.());
      quietly(() => app.enableVerticalSwipes?.());
    };
  }, [active]);
}

/**
 * The one main action of a page. Inside Telegram it is Telegram's own button,
 * fixed under the page; anywhere else it is an ordinary one.
 */
export function MainAction({
  label,
  onPress,
  busy = false,
  final = false,
  testId,
}: {
  label: string;
  onPress: () => void;
  busy?: boolean;
  /** This press sends something, rather than moving on. */
  final?: boolean;
  testId?: string;
}) {
  const button = inTelegram() ? telegramWebApp()?.MainButton : undefined;
  const press = useRef(onPress);
  press.current = onPress;

  useEffect(() => {
    if (!button) return;
    const handler = () => press.current();
    button.onClick(handler);
    return () => {
      button.offClick(handler);
      quietly(() => button.hideProgress());
      button.hide();
    };
  }, [button]);

  useEffect(() => {
    if (!button) return;
    button.setParams({ text: label, color: final ? "#fa7603" : "#0a6cb4", text_color: final ? "#0b2239" : "#ffffff", is_active: !busy, is_visible: true });
    if (busy) button.showProgress(false);
    else button.hideProgress();
  }, [button, label, busy, final]);

  if (button) return null;
  return (
    <button type="button" className={`btn ${final ? "btn-flame" : "btn-primary"}`} data-testid={testId} disabled={busy} onClick={onPress}>
      {label}
    </button>
  );
}

const PHONE_TRIES = 8;

/**
 * The person's own number, from Telegram. `null` when they decline or it does
 * not arrive. Telegram gives the number to the bot and only tells the page
 * yes or no, so the page then asks our server for it.
 */
export async function requestPhone(waitMs = 700): Promise<string | null> {
  const app = telegramWebApp();
  if (!app?.requestContact) return null;
  const agreed = await new Promise<boolean>((resolve) => {
    try {
      app.requestContact?.((shared) => resolve(shared));
    } catch {
      resolve(false);
    }
  });
  if (!agreed) return null;
  for (let attempt = 0; attempt < PHONE_TRIES; attempt += 1) {
    const { phone } = await api.get<{ phone: string | null }>("/miniapp/me/phone");
    if (phone) return phone;
    await new Promise((resolve) => setTimeout(resolve, waitMs));
  }
  return null;
}

export function canSharePhone(): boolean {
  const app = telegramWebApp();
  return hasInitData() && Boolean(app?.requestContact) && app?.isVersionAtLeast?.("6.9") !== false;
}
