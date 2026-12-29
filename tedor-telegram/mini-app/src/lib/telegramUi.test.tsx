import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import App from "../App";
import { startRoute, type TelegramWebApp } from "../api/telegram";
import { serve } from "../test/server";

/** Telegram, as the page sees it. */
function telegram(extra: Partial<TelegramWebApp> = {}) {
  let handlers: (() => void)[] = [];
  const button = { text: "", visible: false };
  const app = {
    initData: "signed",
    initDataUnsafe: { user: { id: 1, first_name: "Marta", last_name: "Alemu" } },
    enableClosingConfirmation: vi.fn(),
    disableClosingConfirmation: vi.fn(),
    HapticFeedback: { notificationOccurred: vi.fn() },
    MainButton: {
      setParams: (p: Record<string, unknown>) => Object.assign(button, { text: p.text, visible: p.is_visible }),
      onClick: (h: () => void) => void handlers.push(h),
      offClick: (h: () => void) => void (handlers = handlers.filter((item) => item !== h)),
      showProgress: vi.fn(),
      hideProgress: vi.fn(),
      hide: () => void (button.visible = false),
    },
    ...extra,
  };
  window.Telegram = { WebApp: app as TelegramWebApp };
  return { app, button, press: () => handlers.forEach((h) => h()), count: () => handlers.length };
}

describe("startapp links", () => {
  it("open the page they name and nothing else", () => {
    expect(startRoute("job_JOB-000001")).toBe("#screen=job&ref=JOB-000001");
    expect(startRoute("tutor_TDR-000002")).toBe("#screen=profile&ref=TDR-000002");
    expect(startRoute("parent")).toBe("#screen=parent");
    for (const bad of [undefined, "", "admin", "job_", "job_x&screen=admin", "nonsense"]) {
      expect(startRoute(bad)).toBeNull();
    }
  });
});

describe("inside Telegram", () => {
  it("uses Telegram's button, one press at a time, and its header", async () => {
    const tg = telegram();
    window.location.hash = "#screen=parent";
    serve({});
    render(<App />);
    expect(screen.queryByRole("banner")).not.toBeInTheDocument();
    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
    expect(screen.queryByTestId("parent-next")).not.toBeInTheDocument();
    expect(tg.button).toEqual({ text: "Continue", visible: true });
    tg.press();
    expect(await screen.findAllByRole("alert")).not.toHaveLength(0);
    expect(tg.app.HapticFeedback?.notificationOccurred).toHaveBeenCalledWith("error");
    await userEvent.type(screen.getByLabelText("Student's name"), "Liya");
    expect(tg.count()).toBe(1);
    expect(tg.app.enableClosingConfirmation).toHaveBeenCalled();
    window.location.hash = "#screen=teach";
    await screen.findByTestId("teach-page");
    expect(tg.button.visible).toBe(false);
    expect(tg.count()).toBe(0);
    expect(tg.app.disableClosingConfirmation).toHaveBeenCalled();
  });

  it("fills in the shared number, and says so when there is none", async () => {
    let agree = false;
    telegram({ requestContact: (callback) => callback(agree) });
    window.localStorage.setItem(
      "tedor_parent_draft",
      JSON.stringify({ _section: 2 }),
    );
    window.location.hash = "#screen=parent";
    serve({ "GET /miniapp/me/phone": { phone: "+251911000111" } });
    render(<App />);
    expect(screen.getByLabelText("Your name")).toHaveValue("Marta Alemu");
    const share = screen.getByRole("button", { name: "Use my Telegram number" });
    await userEvent.click(share);
    expect(await screen.findByText(/type it instead/)).toBeInTheDocument();
    agree = true;
    await userEvent.click(share);
    await waitFor(() => expect(screen.getByLabelText(/Phone number or/)).toHaveValue("+251911000111"));
  });
});
