/**
 * Signing in from an ordinary browser.
 *
 * "Continue with Telegram" works for everyone, including people we have never
 * met: the bot asks them to approve, and this page waits for the answer. The
 * phone code remains for people already on file whose Telegram is on another
 * device.
 */

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import api from "../api/client";
import { hasInitData, setWebToken } from "../api/telegram";
import Logo from "../components/Logo";
import { Field, Notice } from "../components/ui";
import { errorText } from "../lib/useApi";

const POLL_MS = 2000;

/** The hash to open afterwards. Only ever a page of this site. */
export function destination(next?: string): string {
  const hash = (next ?? "").split("#").pop() ?? "";
  return hash.startsWith("screen=") && !hash.startsWith("screen=login") ? `#${hash}` : "#screen=me";
}

interface Attempt {
  url: string;
  poll_token: string;
  match_code: string;
}

export default function LoginPage({ next }: { next?: string }) {
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [starting, setStarting] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const done = useRef(false);

  const finish = useCallback(
    (token: string) => {
      done.current = true;
      setWebToken(token);
      window.location.hash = destination(next);
    },
    [next],
  );

  const begin = useCallback(async () => {
    setStarting(true);
    setError(null);
    try {
      setAttempt(await api.post<Attempt>("/miniapp/auth/telegram/start"));
    } catch (caught) {
      setAttempt(null);
      setError(errorText(caught));
    } finally {
      setStarting(false);
    }
  }, []);

  useEffect(() => {
    // Opened from Telegram: already signed in, so carry straight on.
    if (hasInitData()) window.location.hash = destination(next);
    else void begin();
  }, [next, begin]);

  useEffect(() => {
    if (!attempt) return;
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    const poll = async () => {
      try {
        const answer = await api.post<{ status: string; access_token?: string }>(
          "/miniapp/auth/telegram/poll",
          { poll_token: attempt.poll_token },
        );
        if (stopped || done.current) return;
        if (answer.access_token) return finish(answer.access_token);
        if (answer.status === "expired") {
          setAttempt(null);
          setError("That sign-in was cancelled or ran out of time. Start again when you are ready.");
          return;
        }
      } catch {
        /* a dropped connection: keep waiting */
      }
      if (!stopped) timer = setTimeout(() => void poll(), POLL_MS);
    };
    timer = setTimeout(() => void poll(), POLL_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [attempt, finish]);

  return (
    <div className="wrap max-w-xl pt-8 sm:pt-12" data-testid="login-page">
      <Logo className="mb-6 h-16" />
      <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Sign in with Telegram</h1>
      <p className="mt-2 text-lg text-muted">
        No password, and no account to create. Telegram is also where we will answer you.
      </p>

      {attempt ? (
        <div className="mt-8">
          <a className="btn btn-primary w-full text-lg" href={attempt.url} target="_blank" rel="noreferrer" data-testid="telegram-login">
            Continue with Telegram
          </a>
          <p className="mt-5">
            Press Start in the chat that opens, check it shows this number, then press Sign in.
          </p>
          <p className="mt-3 text-5xl font-bold tabular-nums" data-testid="match-code">
            {attempt.match_code}
          </p>
          <p className="mt-3 text-muted" role="status">
            This page continues by itself once you approve.
          </p>
        </div>
      ) : null}
      {starting && !attempt ? <p className="mt-8 text-muted">Preparing sign-in…</p> : null}
      {error ? (
        <div className="mt-8">
          <Notice tone="bad">{error}</Notice>
          <button type="button" className="btn btn-primary mt-4" onClick={() => void begin()}>
            Start again
          </button>
        </div>
      ) : null}

      <details className="mt-10 border-t border-rule pt-5">
        <summary className="cursor-pointer font-semibold">Use a code sent to my Telegram instead</summary>
        <PhoneLogin onToken={finish} />
      </details>
    </div>
  );
}

function PhoneLogin({ onToken }: { onToken: (token: string) => void }) {
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (!sent) {
        await api.post("/miniapp/auth/code", { phone: phone.trim() });
        setSent(true);
      } else {
        const result = await api.post<{ access_token: string }>("/miniapp/auth/verify", {
          phone: phone.trim(),
          code: code.trim(),
        });
        onToken(result.access_token);
      }
    } catch (caught) {
      setError(errorText(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="mt-4 space-y-4" onSubmit={(event) => void submit(event)}>
      <Field label="Phone number" help="The one on your application or tutor request." error={sent ? null : error}>
        {(props) => (
          <input {...props} data-testid="login-phone" className="control" type="tel" autoComplete="tel" value={phone} disabled={sent} placeholder="0911 234 567" onChange={(e) => setPhone(e.target.value)} />
        )}
      </Field>
      {sent ? (
        <Field label="6-digit code" help="We sent it to your Telegram chat with our bot." error={error}>
          {(props) => (
            <input {...props} data-testid="login-code" className="control" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value)} />
          )}
        </Field>
      ) : null}
      <div className="flex flex-wrap gap-3">
        <button type="submit" className="btn btn-secondary" data-testid={sent ? "verify-code" : "request-code"} disabled={busy || (sent ? code.trim().length < 6 : phone.trim().length < 5)}>
          {sent ? (busy ? "Checking…" : "Sign in") : busy ? "Sending…" : "Send me a code"}
        </button>
        {sent ? (
          <button type="button" className="link" onClick={() => { setSent(false); setCode(""); setError(null); }}>
            Use another number
          </button>
        ) : null}
      </div>
    </form>
  );
}
