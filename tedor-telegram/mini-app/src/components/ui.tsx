/** The small set of parts every page is built from. */

import { useId, useState, type ReactNode } from "react";
import { statusOf, type Tone } from "../lib/format";

const TONES: Record<Tone, string> = {
  good: "bg-tint-strong text-brand-ink",
  wait: "bg-wait text-wait-ink",
  bad: "bg-bad text-bad-ink",
  plain: "bg-page text-muted",
};

export function Status({ value }: { value: string }) {
  const [label, tone] = statusOf(value);
  return (
    <span className={`inline-block whitespace-nowrap rounded px-2 py-0.5 text-sm font-medium ${TONES[tone]}`}>
      {label}
    </span>
  );
}

export function Notice({
  tone = "plain",
  children,
  testId,
}: {
  tone?: Tone;
  children: ReactNode;
  testId?: string;
}) {
  return (
    <div
      className={`rounded px-4 py-3 text-base ${TONES[tone]}`}
      role={tone === "bad" ? "alert" : "status"}
      data-testid={testId}
    >
      {children}
    </div>
  );
}

export function Loading({ what, testId }: { what: string; testId?: string }) {
  return (
    <p className="py-10 text-muted" role="status" data-testid={testId}>
      Loading {what}…
    </p>
  );
}

export function Failed({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="py-6" data-testid="load-error">
      <Notice tone="bad">{message}</Notice>
      {onRetry ? (
        <button type="button" className="btn btn-secondary mt-4" onClick={onRetry}>
          Try again
        </button>
      ) : null}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="border-y border-rule py-10">
      <h2 className="text-xl font-bold">{title}</h2>
      {children ? <div className="mt-2 max-w-prose text-muted">{children}</div> : null}
    </div>
  );
}

export function PageHead({
  title,
  children,
  aside,
}: {
  title: string;
  children?: ReactNode;
  aside?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4 pb-6 pt-8 sm:pt-12">
      <div className="max-w-2xl">
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{title}</h1>
        {children ? <div className="mt-2 text-lg text-muted">{children}</div> : null}
      </div>
      {aside}
    </div>
  );
}

/** A label, its hint, and its error, tied to the control for screen readers. */
export function Field({
  label,
  help,
  error,
  optional = false,
  children,
}: {
  label: string;
  help?: string;
  error?: string | null;
  optional?: boolean;
  children: (props: {
    id: string;
    "aria-describedby": string | undefined;
    "aria-invalid": boolean;
  }) => ReactNode;
}) {
  const id = useId();
  const described = [help ? `${id}-help` : "", error ? `${id}-error` : ""].filter(Boolean).join(" ");
  return (
    <div>
      <label className="block font-semibold" htmlFor={id}>
        {label}
        {optional ? <span className="font-normal text-muted"> (optional)</span> : null}
      </label>
      {help ? (
        <p id={`${id}-help`} className="mt-0.5 text-sm text-muted">
          {help}
        </p>
      ) : null}
      <div className="mt-1.5">
        {children({
          id,
          "aria-describedby": described || undefined,
          "aria-invalid": Boolean(error),
        })}
      </div>
      {error ? (
        <p id={`${id}-error`} className="mt-1.5 text-sm font-medium text-bad-ink" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Asks once more, in place, before something that cannot be undone. */
export function ConfirmButton({
  label,
  question,
  confirm,
  onConfirm,
  disabled,
}: {
  label: string;
  question: string;
  confirm: string;
  onConfirm: () => void;
  disabled?: boolean;
}) {
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <button type="button" className="btn btn-secondary" disabled={disabled} onClick={() => setAsking(true)}>
        {label}
      </button>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label={question}>
      <span className="mr-1">{question}</span>
      <button
        type="button"
        className="btn btn-danger"
        autoFocus
        onClick={() => {
          setAsking(false);
          onConfirm();
        }}
      >
        {confirm}
      </button>
      <button type="button" className="btn btn-secondary" onClick={() => setAsking(false)}>
        Keep it
      </button>
    </div>
  );
}

export function Pager({
  page,
  pages,
  onPage,
}: {
  page: number;
  pages: number;
  onPage: (page: number) => void;
}) {
  if (pages <= 1) return null;
  return (
    <nav className="flex items-center justify-between gap-4 py-6" aria-label="Pages">
      <button type="button" className="btn btn-secondary" disabled={page <= 1} onClick={() => onPage(page - 1)}>
        Previous
      </button>
      <span className="text-muted">
        Page {page} of {pages}
      </span>
      <button type="button" className="btn btn-secondary" disabled={page >= pages} onClick={() => onPage(page + 1)}>
        Next
      </button>
    </nav>
  );
}

/** Label and value, for a record someone reads rather than edits. */
export function Facts({ rows }: { rows: [string, ReactNode][] }) {
  const shown = rows.filter(([, value]) => value !== null && value !== undefined && value !== "");
  return (
    <dl className="divide-y divide-rule border-y border-rule">
      {shown.map(([label, value]) => (
        <div key={label} className="grid gap-x-6 py-2.5 sm:grid-cols-[13rem_1fr]">
          <dt className="text-muted">{label}</dt>
          <dd className="whitespace-pre-line break-words font-medium">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
