import { useState } from "react";
import { canSharePhone, requestPhone } from "../lib/telegramUi";

/** Fills a phone question with the number on the person's Telegram account. */
export default function SharePhone({ onPhone }: { onPhone: (phone: string) => void }) {
  const [state, setState] = useState<"idle" | "waiting" | "missed">("idle");
  if (!canSharePhone()) return null;
  return (
    <div className="mt-2">
      <button
        type="button"
        className="btn btn-secondary"
        disabled={state === "waiting"}
        onClick={() => {
          setState("waiting");
          requestPhone().then(
            (phone) => {
              if (phone) onPhone(phone);
              setState(phone ? "idle" : "missed");
            },
            () => setState("missed"),
          );
        }}
      >
        {state === "waiting" ? "Waiting for Telegram…" : "Use my Telegram number"}
      </button>
      {state === "missed" ? (
        <p className="mt-1.5 text-sm text-muted" role="status">
          We did not receive a number. You can type it instead.
        </p>
      ) : null}
    </div>
  );
}
