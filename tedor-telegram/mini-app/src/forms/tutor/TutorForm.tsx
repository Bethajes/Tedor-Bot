/**
 * The tutor application, and the same form again for editing a profile.
 *
 * Someone with a profile on file used to be shown an empty application whose
 * Send button could only answer "already applied", so nothing could ever be
 * corrected or completed on the web. Now the form opens on their answers.
 */

import { useEffect, useRef, useState } from "react";
import api from "../../api/client";
import { hasCredentials } from "../../api/telegram";
import FieldControl from "../../components/FieldControl";
import FileUpload from "../../components/FileUpload";
import LocationSearch from "../../components/LocationSearch";
import SharePhone from "../../components/SharePhone";
import Steps, { focusFirstError } from "../../components/Steps";
import { Facts, Loading, Notice, PageHead } from "../../components/ui";
import { MainAction, buzz, useClosingGuard } from "../../lib/telegramUi";
import { routeHash } from "../../pages/route";
import {
  REVIEW_TITLE,
  SECTIONS,
  firstStepOf,
  questionsIn,
  requiredDocuments,
  sectionAt,
} from "./sections";
import { stepIndexFor, type TutorStep } from "./steps";
import { useTutorStore, type SelectedLocation, type UploadedDocument } from "./store";
import { validateStepValue } from "./validators";

interface Profile {
  public_tutor_id: string;
  name: string;
  document_types?: string[];
  teaching_locations?: { location: string; normalized_location: string }[];
  [key: string]: unknown;
}

/** A saved profile as form answers. */
export function valuesFromProfile(profile: Profile): Record<string, unknown> {
  const values: Record<string, unknown> = {
    full_name: profile.name,
    locations: (profile.teaching_locations ?? []).map((row) => ({
      id: null,
      name: row.location,
      normalizedName: row.normalized_location,
      city: "",
      latitude: null,
      longitude: null,
    })),
  };
  for (const section of SECTIONS.keys()) {
    for (const { field } of questionsIn(section, {})) {
      if (field in values || field === "documents") continue;
      const value = profile[field];
      if (value !== null && value !== undefined && value !== "") {
        values[field] = typeof value === "number" ? String(value) : value;
      }
    }
  }
  return values;
}

const AUTOSAVE_MS = 1500;

export interface TutorFormProps {
  /** Open on the page with this question. */
  startField?: string;
  /** The job that sent the tutor here, to go back to afterwards. */
  jobReference?: string;
}

export default function TutorForm({ startField, jobReference }: TutorFormProps = {}) {
  const store = useTutorStore();
  const { values, stepIndex, saving, draftLoaded, editing, submitted, submitting } = store;
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [resume, setResume] = useState(false);
  const [onFile, setOnFile] = useState<string[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const top = useRef<HTMLDivElement | null>(null);
  const signedIn = hasCredentials();

  useEffect(() => {
    if (!signedIn) return;
    let current = true;
    const state = useTutorStore.getState;
    const startAt = startField ? stepIndexFor(startField) : -1;
    state().reset();
    void (async () => {
      try {
        const profile = await api.get<Profile>("/miniapp/tutor/profile");
        if (!current) return;
        if (profile?.public_tutor_id) {
          setOnFile(profile.document_types ?? []);
          state().editProfile(valuesFromProfile(profile), Math.max(0, startAt));
          return;
        }
      } catch (caught) {
        if (!current) return;
        // 404 is a first application. Anything else must not look like one, or
        // a dropped connection would show a tutor an empty form.
        if ((caught as { status?: number }).status !== 404) {
          setLoadError(caught instanceof Error ? caught.message : "Could not load your application.");
          return;
        }
      }
      const hasDraft = await state().loadDraft();
      if (!current) return;
      const answered = Object.values(state().values).some(
        (value) => value !== "" && value !== undefined && !(Array.isArray(value) && !value.length),
      );
      if (hasDraft && answered) setResume(true);
    })();
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signedIn, startField]);

  const [touched, setTouched] = useState(false);
  useClosingGuard(touched && !submitted);
  useEffect(() => {
    if (submitted) buzz("success");
    else if (store.submitError) buzz("error");
  }, [submitted, store.submitError]);

  // Save while a page is being filled, not only when it is finished.
  const changed = useRef(false);
  useEffect(() => {
    if (!changed.current || editing || submitted || submitting) return;
    const timer = setTimeout(() => {
      changed.current = false;
      void useTutorStore.getState().saveDraft();
    }, AUTOSAVE_MS);
    return () => clearTimeout(timer);
  }, [values, editing, submitted, submitting]);

  if (!signedIn) {
    const next = `screen=tutor${jobReference ? `&ref=${jobReference}` : ""}`;
    return (
      <div className="wrap" data-testid="tutor-sign-in">
        <PageHead title="Apply to teach">
          Sign in first, so your answers and documents are saved to you as you go.
        </PageHead>
        <a className="btn btn-primary" href={routeHash({ screen: "login", next })}>
          Sign in with Telegram
        </a>
      </div>
    );
  }
  if (loadError) {
    return (
      <div className="wrap py-10">
        <Notice tone="bad">{loadError}</Notice>
        <button type="button" className="btn btn-secondary mt-4" onClick={() => window.location.reload()}>
          Try again
        </button>
      </div>
    );
  }
  if (submitted) {
    return (
      <div className="wrap max-w-2xl" data-testid="tutor-submitted">
        <PageHead
          title={editing ? "Profile saved" : submitted.alreadyApplied ? "We already have your application" : "Application sent"}
        >
          {editing
            ? "Families and job matching use your new answers from now on."
            : "Our team checks your documents next and tells you the result on Telegram."}
        </PageHead>
        <p>
          Your tutor ID is <strong>{submitted.publicTutorId}</strong>.
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          {jobReference ? (
            <a className="btn btn-primary" href={routeHash({ screen: "job", ref: jobReference })}>
              Back to job {jobReference}
            </a>
          ) : (
            <a className="btn btn-primary" href="#screen=jobs">
              See open jobs
            </a>
          )}
          <a className="btn btn-secondary" href="#screen=me">
            My account
          </a>
        </div>
      </div>
    );
  }
  if (!draftLoaded) return <div className="wrap"><Loading what="your application" testId="tutor-loading" /></div>;

  if (resume) {
    return (
      <div className="wrap" data-testid="resume-prompt">
        <PageHead title="Continue your application?">
          You stopped at “{SECTIONS[sectionAt(store.draftStepIndex ?? 0)]?.title ?? REVIEW_TITLE}”. Your answers are saved.
        </PageHead>
        <div className="flex flex-wrap gap-3">
          <button type="button" className="btn btn-primary" data-testid="resume-draft" onClick={() => { store.resumeDraft(); setResume(false); }}>
            Continue
          </button>
          <button type="button" className="btn btn-secondary" data-testid="start-over" onClick={() => { store.discardDraft(); setResume(false); }}>
            Clear my answers and start again
          </button>
        </div>
      </div>
    );
  }

  const section = sectionAt(stepIndex);
  const review = section >= SECTIONS.length;
  const staged = ((values.documents as UploadedDocument[] | undefined) ?? []).map((doc) => doc.documentType);
  const uploaded = [...new Set([...onFile, ...staged])];
  const documentTypes = requiredDocuments(values.education_level);

  /** The problem with one answer, or null. */
  const problemWith = (step: TutorStep): string | null => {
    if (step.kind === "documents") {
      return documentTypes.every((type) => uploaded.includes(type)) ? null : "Add every document on this list.";
    }
    // The saved number is never sent back to the browser, so a blank one here
    // means "unchanged".
    if (editing && step.field === "phone" && !values.phone) return null;
    return validateStepValue(step.field, values[step.field], values, step.optional === true);
  };

  const check = (index: number): Record<string, string> => {
    const found: Record<string, string> = {};
    for (const step of questionsIn(index, values)) {
      const problem = problemWith(step);
      if (problem) found[step.field] = problem;
    }
    return found;
  };

  const go = (index: number) => {
    setErrors({});
    store.goToStep(firstStepOf(index));
    window.scrollTo?.(0, 0);
  };

  const next = () => {
    const found = check(section);
    setErrors(found);
    if (Object.keys(found).length) focusFirstError(top.current);
    else go(section + 1);
  };

  const send = () => {
    // An older draft can reach this page with gaps, so everything is checked.
    // When editing, old gaps may stay; only wrong answers stop the save.
    for (const index of SECTIONS.keys()) {
      const found = check(index);
      if (editing) {
        for (const field of Object.keys(found)) {
          const value = values[field];
          if (!value || (Array.isArray(value) && !value.length)) delete found[field];
        }
      }
      if (Object.keys(found).length) {
        go(index);
        setErrors(found);
        focusFirstError(top.current);
        return;
      }
    }
    void store.submit();
  };

  const set = (field: string, value: unknown) => {
    changed.current = true;
    setTouched(true);
    store.setValue(field, value);
    if (errors[field]) setErrors(({ [field]: _, ...rest }) => rest);
  };

  const titles = [...SECTIONS.map((item) => item.title), editing ? "Check and save" : REVIEW_TITLE];
  const current = SECTIONS[section];

  return (
    <div className="wrap max-w-3xl pt-8" ref={top} data-testid="tutor-form">
      <Steps titles={titles} current={section} />
      <h1 className="mt-6 text-3xl font-bold tracking-tight">{titles[section]}</h1>
      {current?.intro ? <p className="mt-1 text-muted">{current.intro}</p> : null}

      <div className="mt-6 space-y-7">
        {review ? (
          <Review
            values={values}
            editing={editing}
            documents={documentTypes.every((type) => uploaded.includes(type)) ? "All added" : "Some are missing"}
            onEdit={go}
          />
        ) : (
          questionsIn(section, values).map((step) => {
            const error = errors[step.field] ?? null;
            if (step.kind === "location") {
              return (
                <LocationSearch
                  key={step.field}
                  label="Areas you can travel to"
                  value={(values.locations as SelectedLocation[] | undefined) ?? []}
                  onChange={(value) => set("locations", value)}
                  error={error}
                />
              );
            }
            if (step.kind === "documents") {
              return (
                <div key={step.field}>
                  <FileUpload
                    requiredTypes={documentTypes}
                    existingTypes={uploaded}
                    onChange={(value) => set("documents", value)}
                  />
                  {error ? (
                    <p className="mt-3 font-medium text-bad-ink" role="alert" data-testid="error-documents">
                      {error}
                    </p>
                  ) : null}
                </div>
              );
            }
            const question =
              editing && step.field === "phone"
                ? { ...step, help: "Leave empty to keep the number we have." }
                : step.field === "teaching_experience_description"
                  ? { ...step, kind: "longtext" }
                  : step;
            return (
              <div key={step.field}>
                <FieldControl question={question} value={values[step.field]} error={error} onChange={(value) => set(step.field, value)} />
                {step.field === "phone" ? <SharePhone onPhone={(phone) => set("phone", phone)} /> : null}
              </div>
            );
          })
        )}
      </div>

      {store.submitError ? (
        <div className="mt-6">
          <Notice tone="bad" testId="submit-error">{store.submitError}</Notice>
        </div>
      ) : null}

      <div className="mt-8 flex flex-wrap items-center gap-3">
        {section > 0 ? (
          <button type="button" className="btn btn-secondary" onClick={() => go(section - 1)}>
            Back
          </button>
        ) : null}
        {review ? (
          <MainAction
            key="send"
            final
            testId="submit-application"
            busy={submitting}
            onPress={send}
            label={editing ? (submitting ? "Saving…" : "Save profile") : submitting ? "Sending…" : "Send application"}
          />
        ) : (
          <MainAction key="next" testId="next-step" label="Continue" onPress={next} />
        )}
        {!editing ? (
          <span className={store.error ? "text-bad-ink" : "text-muted"} role="status">
            {store.error ? "Not saved. We will try again." : saving ? "Saving…" : store.savedAt ? "Answers saved" : ""}
          </span>
        ) : !review ? (
          <button type="button" className="link" onClick={send} disabled={submitting}>
            Save now
          </button>
        ) : null}
      </div>
    </div>
  );
}

function shown(step: TutorStep, raw: unknown): string {
  const label = (value: unknown) =>
    step.options?.find((option) => option.value === String(value))?.label ?? String(value);
  if (Array.isArray(raw)) {
    return raw.map((item) => (item && typeof item === "object" ? (item as SelectedLocation).name : label(item))).join(", ");
  }
  return raw === undefined || raw === null || raw === "" ? "" : label(raw);
}

function Review({
  values,
  documents,
  editing,
  onEdit,
}: {
  values: Record<string, unknown>;
  documents: string;
  editing: boolean;
  onEdit: (section: number) => void;
}) {
  return (
    <div className="space-y-8" data-testid="review-summary">
      {SECTIONS.map((section, index) => (
        <section key={section.title}>
          <div className="flex items-baseline justify-between pb-2">
            <h2 className="text-xl font-bold">{section.title}</h2>
            <button type="button" className="link" aria-label={`Change ${section.title}`} onClick={() => onEdit(index)}>
              Change
            </button>
          </div>
          <Facts
            rows={questionsIn(index, values).map((step) => [
              step.label,
              step.kind === "documents"
                ? documents
                : shown(step, values[step.field]) ||
                  (editing && step.field === "phone" ? "Unchanged" : step.optional ? "" : "Not answered"),
            ])}
          />
        </section>
      ))}
    </div>
  );
}
