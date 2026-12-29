/**
 * Asking for a tutor.
 *
 * Nobody signs in until the last page: the questions are answered first and
 * kept on this device, so a parent is not turned away at the door. The amount
 * is labelled in the request's own currency, because the number typed is stored
 * in exactly that currency.
 */

import { useEffect, useRef, useState } from "react";
import api from "../../api/client";
import { hasCredentials, initDataUser } from "../../api/telegram";
import FieldControl, { type Question } from "../../components/FieldControl";
import LocationSearch from "../../components/LocationSearch";
import SharePhone from "../../components/SharePhone";
import Steps, { focusFirstError } from "../../components/Steps";
import { Notice, PageHead } from "../../components/ui";
import { GRADES, SUBJECTS, gradeLabel } from "../../lib/format";
import { MainAction, buzz, useClosingGuard } from "../../lib/telegramUi";
import { errorText, useApi } from "../../lib/useApi";
import { RequestMatches } from "../../pages/AccountPage";
import { routeHash } from "../../pages/route";
import type { SelectedLocation } from "../tutor/store";
import { budgetLabel } from "./currency";
import { PARENT_SECTIONS, PARENT_STEPS, stepsForMode, type ParentStep } from "./steps";

type Values = Record<string, unknown>;

export interface SubmitResult {
  public_request_id: string;
  matches: unknown[];
}

export const DRAFT_KEY = "tedor_parent_draft";
const AUTOSAVE_MS = 1000;

function localDraft(): Values {
  try {
    return JSON.parse(window.localStorage.getItem(DRAFT_KEY) ?? "{}") as Values;
  } catch {
    return {};
  }
}

function keepLocal(values: Values | null): void {
  try {
    if (values) window.localStorage.setItem(DRAFT_KEY, JSON.stringify(values));
    else window.localStorage.removeItem(DRAFT_KEY);
  } catch {
    /* storage blocked: the server draft still covers a signed-in parent */
  }
}

/** Telegram already knows the parent's name; they can still change it. */
function fromTelegram(): Values {
  const user = initDataUser();
  const name = [user?.first_name, user?.last_name].filter(Boolean).join(" ");
  return name ? { parent_name: name } : {};
}

const filled = (value: unknown) =>
  value !== undefined && value !== null && value !== "" && !(Array.isArray(value) && !value.length);

export function problemWith(step: ParentStep, values: Values): string | null {
  const value = values[step.field];
  if (!filled(value)) {
    if (step.optional) return null;
    if (step.kind === "location") return "Choose the area where lessons will happen.";
    return step.options ? "Choose one to continue." : "This is needed to find a tutor.";
  }
  if (step.field === "budget") {
    const amount = Number(String(value).replace(/,/g, ""));
    if (!Number.isFinite(amount) || amount < 0) return "Enter the budget as a number, for example 300.";
  }
  if (step.field === "contact") {
    const text = String(value).trim();
    if (!/^[+0-9][0-9\s\-()]{5,}$/.test(text) && !/^@[A-Za-z0-9_]{4,}$/.test(text)) {
      return "Enter a phone number, or a Telegram username that starts with @.";
    }
  }
  return null;
}

/** How a question reads on this page; the stored field and values are the bot's. */
function question(step: ParentStep, values: Values): Question {
  switch (step.field) {
    case "student_name":
      return { ...step, label: "Student's name", help: undefined };
    case "education_level":
      return {
        ...step,
        label: "Grade",
        help: "Choose more than one if several children need lessons.",
        options: GRADES.map((value) => ({ value, label: gradeLabel(value) })),
      };
    case "subject":
      return { ...step, suggestions: SUBJECTS, help: undefined, maximum: 120 };
    case "preferred_language":
      return { ...step, label: "Language for lessons", help: undefined, suggestions: ["Amharic", "English", "Afaan Oromo", "Tigrinya", "Somali"] };
    case "mode":
      return { ...step, label: "Where should lessons happen?", help: undefined };
    case "schedule":
      return { ...step, label: "Which days and times suit you?", help: "For example, weekdays from 4 to 6 in the afternoon.", maximum: 160 };
    case "additional_requirements":
      return { ...step, kind: "longtext", label: "Anything else the tutor should know?", help: undefined, maximum: 1000 };
    case "parent_name":
      return { ...step, label: "Your name", help: undefined };
    case "contact":
      return { ...step, label: "Phone number or Telegram username", help: "Only our team and the tutor you choose will see it." };
    case "country":
      return { ...step, help: undefined };
    case "budget":
      return { ...step, label: budgetLabel(values.country as string), help: "What you can comfortably pay per hour." };
    default:
      return step;
  }
}

export default function ParentForm({
  tutorId,
  initial = {},
}: {
  /** The tutor whose "Request this tutor" button led here. */
  tutorId?: string;
  initial?: Values;
}) {
  const signedIn = hasCredentials();
  const [values, setValues] = useState<Values>(() => ({
    country: "Ethiopia",
    ...fromTelegram(),
    ...localDraft(),
    ...Object.fromEntries(Object.entries(initial).filter(([, value]) => filled(value))),
  }));
  const [section, setSection] = useState(() => Math.min(Number(localDraft()._section) || 0, PARENT_SECTIONS.length - 1));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<SubmitResult | null>(null);
  const changed = useRef(false);
  const top = useRef<HTMLDivElement | null>(null);
  const tutor = useApi<{ id: string; name: string }>(
    tutorId ? `/public/tutors/${encodeURIComponent(tutorId)}` : null,
  );

  const [touched, setTouched] = useState(false);
  useClosingGuard(touched && !result);

  // A draft from another device, for the questions not answered on this one.
  useEffect(() => {
    if (!signedIn) return;
    let current = true;
    api.get<Values>("/miniapp/parent/draft").then(
      (draft) => {
        if (!current || !draft) return;
        const { _step, _section, ...saved } = draft;
        setValues((now) => ({ ...saved, ...Object.fromEntries(Object.entries(now).filter(([, v]) => filled(v))) }));
      },
      () => undefined, // nothing saved
    );
    return () => {
      current = false;
    };
  }, [signedIn]);

  useEffect(() => {
    if (!changed.current || result) return;
    keepLocal({ ...values, _section: section });
    if (!signedIn) return;
    const timer = setTimeout(() => {
      void api.post("/miniapp/parent/draft", { ...values, _section: section }).catch(() => undefined);
    }, AUTOSAVE_MS);
    return () => clearTimeout(timer);
  }, [values, section, signedIn, result]);

  const steps = stepsForMode(values.mode);
  const inSection = (index: number) =>
    PARENT_SECTIONS[index].fields
      .map((field) => steps.find((step) => step.field === field))
      .filter((step): step is ParentStep => step !== undefined);

  const check = (index: number) => {
    const found: Record<string, string> = {};
    for (const step of inSection(index)) {
      const message = problemWith(step, values);
      if (message) found[step.field] = message;
    }
    return found;
  };

  const go = (index: number) => {
    changed.current = true;
    setErrors({});
    setSection(index);
    window.scrollTo?.(0, 0);
  };

  const set = (field: string, value: unknown) => {
    changed.current = true;
    setTouched(true);
    setValues((prev) => ({ ...prev, [field]: value }));
    if (errors[field]) setErrors(({ [field]: _, ...rest }) => rest);
  };

  const last = section === PARENT_SECTIONS.length - 1;

  const next = async () => {
    const upTo = last ? PARENT_SECTIONS.map((_, index) => index) : [section];
    for (const index of upTo) {
      const found = check(index);
      if (Object.keys(found).length) {
        if (index !== section) go(index);
        setErrors(found);
        focusFirstError(top.current);
        return;
      }
    }
    if (!last) return go(section + 1);

    if (!signedIn) {
      keepLocal({ ...values, _section: section });
      const back = routeHash({ screen: "parent", ref: tutorId }).slice(1);
      window.location.hash = routeHash({ screen: "login", next: back });
      return;
    }
    setBusy(true);
    setProblem(null);
    try {
      const places = steps.some((step) => step.field === "location")
        ? ((values.location as SelectedLocation[] | undefined) ?? [])
        : [];
      const { _section, ...answers } = values;
      const sent = await api.post<SubmitResult>("/miniapp/parent/submit", {
        ...answers,
        budget: filled(values.budget) ? String(values.budget).replace(/,/g, "") : null,
        location: places[0]?.name ?? "",
        location_selections: places,
      });
      keepLocal(null);
      if (tutor.data) {
        // The request is in either way; if this fails they can still choose below.
        await api
          .post("/miniapp/parent/select-tutor", { request_id: sent.public_request_id, tutor_id: tutor.data.id })
          .catch(() => undefined);
      }
      buzz("success");
      setResult(sent);
      window.scrollTo?.(0, 0);
    } catch (caught) {
      buzz("error");
      setProblem(errorText(caught));
    } finally {
      setBusy(false);
    }
  };

  if (result) {
    return (
      <div className="wrap max-w-3xl" data-testid="parent-confirmation">
        <PageHead title="Request sent">
          We will contact you soon. Your reference is <strong className="text-ink">{result.public_request_id}</strong>.
        </PageHead>
        <h2 className="text-xl font-bold">Tutors who fit</h2>
        <RequestMatches id={result.public_request_id} />
        <a className="link mt-8 inline-block" href="#screen=me">
          See all my requests
        </a>
      </div>
    );
  }

  return (
    <div className="wrap max-w-3xl pt-8" ref={top} data-testid="parent-form">
      <Steps titles={PARENT_SECTIONS.map((item) => item.title)} current={section} />
      <h1 className="mt-6 text-3xl font-bold tracking-tight">{PARENT_SECTIONS[section].title}</h1>
      {tutor.data ? <p className="mt-1 text-muted">You are asking for {tutor.data.name}.</p> : null}

      <form
        className="mt-6"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void next();
        }}
      >
        <div className="space-y-7">
          {inSection(section).map((step) =>
            step.kind === "location" ? (
              <LocationSearch
                key={step.field}
                single
                label="Area"
                value={(values.location as SelectedLocation[] | undefined) ?? []}
                onChange={(value) => set("location", value)}
                error={errors.location}
              />
            ) : (
              <div key={step.field}>
                <FieldControl
                  question={question(step, values)}
                  value={values[step.field]}
                  error={errors[step.field]}
                  onChange={(value) => set(step.field, value)}
                />
                {step.field === "contact" ? <SharePhone onPhone={(phone) => set("contact", phone)} /> : null}
              </div>
            ),
          )}
        </div>
        {problem ? <div className="mt-6"><Notice tone="bad" testId="parent-submit-error">{problem}</Notice></div> : null}
        {last && !signedIn ? (
          <p className="mt-6 text-muted">
            Next you sign in with Telegram so we know who to answer. Your answers stay here.
          </p>
        ) : null}
        <div className="mt-8 flex flex-wrap gap-3">
          {section > 0 ? (
            <button type="button" className="btn btn-secondary" onClick={() => go(section - 1)}>
              Back
            </button>
          ) : null}
          <MainAction
            label={!last ? "Continue" : !signedIn ? "Sign in and send" : busy ? "Sending…" : "Send request"}
            busy={busy}
            final={last}
            testId={last ? "parent-submit" : "parent-next"}
            onPress={() => void next()}
          />
          {/* Lets Enter move on, which a plain button would not. */}
          <button type="submit" className="hidden" disabled={busy} tabIndex={-1} aria-hidden="true" />
        </div>
      </form>
    </div>
  );
}

export { PARENT_STEPS };
