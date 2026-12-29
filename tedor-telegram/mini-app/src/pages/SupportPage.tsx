/** Write to the team. Replies arrive in Telegram. */

import { useState, type FormEvent } from "react";
import api from "../api/client";
import { hasCredentials } from "../api/telegram";
import { Field, Notice, PageHead } from "../components/ui";
import { errorText } from "../lib/useApi";
import { routeHash } from "./route";

export const TOPICS: Record<string, string> = {
  GENERAL_QUESTION: "A general question",
  TUTOR_APPLICATION: "My tutor application",
  FINDING_A_TUTOR: "Finding a tutor",
  PAYMENT: "Payment",
  TECHNICAL_PROBLEM: "Something is not working",
  TALK_TO_ADMIN: "Speak to someone on the team",
};

const MAX = 2000;

export default function SupportPage() {
  const [category, setCategory] = useState("GENERAL_QUESTION");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ticket, setTicket] = useState<string | null>(null);

  if (!hasCredentials()) {
    return (
      <div className="wrap" data-testid="support-page">
        <PageHead title="Contact us">We answer in Telegram, so sign in first and we will know where to reply.</PageHead>
        <a className="btn btn-primary" href={routeHash({ screen: "login", next: "screen=support" })}>
          Sign in to write to us
        </a>
      </div>
    );
  }

  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (message.trim().length < 5) {
      setError("Write a short message so we know how to help.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await api.post<{ id: string }>("/miniapp/me/support", { category, message });
      setTicket(result.id);
      setMessage("");
    } catch (caught) {
      setError(errorText(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="wrap" data-testid="support-page">
      <PageHead title="Contact us">We answer in your Telegram chat with our bot.</PageHead>
      {ticket ? (
        <div className="max-w-xl space-y-5">
          <Notice tone="good" testId="support-sent">
            Message sent. Your reference is <strong>{ticket}</strong>.
          </Notice>
          <button type="button" className="btn btn-secondary" onClick={() => setTicket(null)}>
            Write another message
          </button>
        </div>
      ) : (
        <form className="max-w-xl space-y-5" onSubmit={(event) => void send(event)} noValidate>
          <Field label="What is it about?">
            {(props) => (
              <select {...props} className="control" value={category} onChange={(e) => setCategory(e.target.value)}>
                {Object.entries(TOPICS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label="Your message" error={error}>
            {(props) => (
              <textarea {...props} className="control" rows={6} maxLength={MAX} value={message} onChange={(e) => setMessage(e.target.value)} />
            )}
          </Field>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? "Sending…" : "Send message"}
          </button>
        </form>
      )}
    </div>
  );
}
