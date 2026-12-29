/** The team's side: what needs an answer, and the tools to answer it. */

import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import api from "../../api/client";
import { hasCredentials, redirectToLogin } from "../../api/telegram";
import FieldControl from "../../components/FieldControl";
import LocationSearch from "../../components/LocationSearch";
import { ConfirmButton, Empty, Facts, Failed, Field, Loading, Notice, PageHead, Pager, Status } from "../../components/ui";
import { documentLabel } from "../../components/FileUpload";
import type { SelectedLocation } from "../../forms/tutor/store";
import { MODES, gradeList, plural, shortDate } from "../../lib/format";
import { inTelegram } from "../../lib/telegramUi";
import { errorText, useApi, useDebounced } from "../../lib/useApi";
import { jobTitle, type Job } from "../JobsPage";
import { routeHash, type Route } from "../route";
import { TOPICS } from "../SupportPage";

const TABS = [
  ["overview", "Overview"],
  ["tutors", "Tutors"],
  ["requests", "Requests"],
  ["jobs", "Jobs"],
  ["applications", "Applications"],
  ["messages", "Messages"],
] as const;

interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pages: number;
}

export default function AdminPage({ route }: { route: Route }) {
  const signedIn = hasCredentials();
  const access = useApi<Overview>(signedIn ? "/admin/overview" : null);
  useEffect(() => {
    if (!signedIn) redirectToLogin();
  }, [signedIn]);

  if (access.status === 403) {
    return (
      <div className="wrap py-12">
        <Empty title="This page is for the Tedor team">
          <p>Your Telegram account is not on the admin list. Send /id to the bot to see your ID, then add it to ADMIN_USER_IDS.</p>
        </Empty>
      </div>
    );
  }
  if (access.error) return <div className="wrap"><Failed message={access.error} onRetry={access.reload} /></div>;
  if (!access.data) return <div className="wrap"><Loading what="admin" /></div>;

  const tab = route.tab ?? "overview";
  const { queue } = access.data;
  const waiting: Record<string, number> = {
    tutors: queue.tutors,
    requests: queue.requests,
    applications: queue.applications,
    messages: queue.tickets,
  };
  return (
    <div className="wrap pt-6" data-testid="admin-page">
      <nav aria-label="Admin" className="relative -mx-4 flex gap-6 overflow-x-auto border-b border-rule px-4">
        {TABS.map(([id, label]) => (
          <a
            key={id}
            href={routeHash({ screen: "admin", tab: id })}
            aria-current={tab === id ? "page" : undefined}
            className="whitespace-nowrap border-b-4 border-transparent py-3 font-semibold text-muted hover:text-ink aria-[current=page]:border-action aria-[current=page]:text-ink"
          >
            {label}
            {waiting[id] ? (
              <span className="ml-2 rounded bg-flame px-1.5 text-sm text-navy">
                {waiting[id]}
                <span className="sr-only"> waiting</span>
              </span>
            ) : null}
          </a>
        ))}
      </nav>
      {tab === "tutors" ? (
        route.ref ? <TutorDetail id={route.ref} /> : <Tutors />
      ) : tab === "requests" ? (
        <Requests />
      ) : tab === "jobs" ? (
        <Jobs />
      ) : tab === "applications" ? (
        <Applications job={route.ref} />
      ) : tab === "messages" ? (
        <Messages />
      ) : (
        <OverviewTab data={access.data} reload={access.reload} />
      )}
    </div>
  );
}

// -- shared ------------------------------------------------------------------

/** Runs one change at a time and keeps what went wrong. */
function useAction() {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const run = async (work: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true);
    setProblem(null);
    try {
      await work();
      return true;
    } catch (caught) {
      setProblem(errorText(caught));
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, run, problem: problem ? <Notice tone="bad">{problem}</Notice> : null };
}

function List<T>({
  path,
  title,
  filters,
  initial,
  search = false,
  aside,
  empty,
  row,
}: {
  path: string;
  title: string;
  filters: [string, string][];
  initial: string;
  search?: boolean;
  aside?: ReactNode;
  empty: string;
  row: (item: T, reload: () => void) => ReactNode;
}) {
  const [state, setState] = useState(initial);
  const [text, setText] = useState("");
  const [page, setPage] = useState(1);
  const q = useDebounced(text.trim());
  const query = new URLSearchParams({ status: state, page: String(page) });
  if (q) query.set("q", q);
  const { data, error, loading, reload } = useApi<Page<T>>(`${path}${path.includes("?") ? "&" : "?"}${query}`);
  return (
    <>
      <PageHead title={title} aside={aside} />
      <div className="flex flex-wrap gap-4 pb-5">
        <label className="font-semibold">
          Show
          <select className="control mt-1 font-normal" value={state} onChange={(e) => { setState(e.target.value); setPage(1); }}>
            {filters.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        {search ? (
          <label className="min-w-[14rem] flex-1 font-semibold">
            Name, phone or ID
            <input type="search" className="control mt-1 font-normal" value={text} onChange={(e) => { setText(e.target.value); setPage(1); }} />
          </label>
        ) : null}
      </div>
      {error ? <Failed message={error} onRetry={reload} /> : null}
      {loading && !data ? <Loading what={title.toLowerCase()} /> : null}
      {data && !data.items.length ? <p className="border-y border-rule py-8 text-muted">{empty}</p> : null}
      {data?.items.length ? (
        <ul className={`divide-y divide-rule border-y border-rule ${loading ? "opacity-60" : ""}`}>
          {data.items.map((item) => row(item, reload))}
        </ul>
      ) : null}
      {data ? <Pager page={data.page} pages={data.pages} onPage={setPage} /> : null}
    </>
  );
}

// -- overview ----------------------------------------------------------------

interface DatabaseStatus {
  enabled: boolean;
  last_saved_at?: string | null;
  pending?: boolean;
  size_bytes?: number;
  limit_bytes?: number;
  error?: string | null;
}

interface Overview {
  stats: Record<string, number>;
  queue: { tutors: number; requests: number; applications: number; tickets: number };
  database: DatabaseStatus;
}

function OverviewTab({ data, reload }: { data: Overview; reload: () => void }) {
  const { queue, stats, database } = data;
  const { busy, run, problem } = useAction();
  const waiting: [number, string, string, string][] = [
    [queue.tutors, "tutor to check", "tutors to check", "tutors"],
    [queue.requests, "family waiting for a tutor", "families waiting for a tutor", "requests"],
    [queue.applications, "new job application", "new job applications", "applications"],
    [queue.tickets, "message to answer", "messages to answer", "messages"],
  ];
  const open = waiting.filter(([count]) => count > 0);
  return (
    <div className="grid gap-12 md:grid-cols-[3fr_2fr]">
      <div>
        <PageHead title={open.length ? "Waiting for you" : "Nothing is waiting"} />
        {open.length ? (
          <ul className="divide-y divide-rule border-y border-rule">
            {open.map(([count, one, many, tab]) => (
              <li key={tab}>
                <a className="group flex items-baseline gap-4 py-4" href={routeHash({ screen: "admin", tab })}>
                  <span className="w-12 text-3xl font-bold tabular-nums text-brand-ink">{count}</span>
                  <span className="text-lg font-semibold group-hover:underline">{count === 1 ? one : many}</span>
                </a>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted">New applications, requests and messages will show here.</p>
        )}
      </div>
      <div className="md:pt-12">
        <h2 className="pb-3 text-xl font-bold">Totals</h2>
        <Facts
          rows={[
            ["Tutors", stats.total_tutors],
            ["Verified tutors", stats.VERIFIED ?? 0],
            ["Unfinished profiles", stats.incomplete_profiles],
            ["Tutor requests", stats.total_student_requests],
            ["Open jobs and drafts", stats.open_jobs],
          ]}
        />
        <h2 className="pb-3 pt-8 text-xl font-bold">Database in Telegram</h2>
        {database.enabled ? (
          <>
            {database.error ? <Notice tone="bad">Not saved: {database.error}</Notice> : null}
            <Facts
              rows={[
                ["Last saved", database.last_saved_at ? new Date(database.last_saved_at).toLocaleString("en-GB") : "Not since this server started"],
                ["Changes waiting", database.pending ? "Yes, saving in a few seconds" : "None"],
                ["Size", `${((database.size_bytes ?? 0) / 1048576).toFixed(2)} of ${((database.limit_bytes ?? 0) / 1048576).toFixed(0)} MB`],
              ]}
            />
            <button type="button" className="btn btn-secondary mt-4" disabled={busy} onClick={() => void run(async () => { await api.post("/admin/database/save"); reload(); })}>
              {busy ? "Saving…" : "Save now"}
            </button>
            <div className="mt-3">{problem}</div>
          </>
        ) : (
          <Notice tone="wait">
            Off. Data is only on this server and is lost if the server is replaced. Set DATABASE_CHANNEL_ID to keep it in your channel.
          </Notice>
        )}
      </div>
    </div>
  );
}

// -- tutors ------------------------------------------------------------------

interface TutorRow {
  id: string;
  name: string;
  subjects: string[];
  areas: string[];
  status: string;
  documents: number;
  created_at: string;
}

function Tutors() {
  return (
    <List<TutorRow>
      path="/admin/tutors"
      title="Tutors"
      search
      initial="WAITING"
      filters={[["WAITING", "Waiting for a decision"], ["VERIFIED", "Verified"], ["REJECTED", "Not approved"], ["SUSPENDED", "Suspended"], ["", "Everyone"]]}
      empty="No tutors here."
      row={(tutor) => (
        <li key={tutor.id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-4">
          <div>
            <a className="text-lg font-bold hover:underline" href={routeHash({ screen: "admin", tab: "tutors", ref: tutor.id })}>
              {tutor.name}
            </a>
            <p className="text-muted">{tutor.subjects.join(", ")}. {tutor.areas.filter(Boolean).join(", ")}</p>
          </div>
          <div className="flex items-center gap-4">
            <span className="text-muted">{plural(tutor.documents, "document")}, {shortDate(tutor.created_at)}</span>
            <Status value={tutor.status} />
          </div>
        </li>
      )}
    />
  );
}

interface TutorFull extends TutorRow {
  grades: string[];
  languages: string[];
  details: Record<string, string | number | null>;
  files: { id: number; type: string; uploaded_at: string }[];
  percentage: number;
  missing: string[];
}

function TutorDetail({ id }: { id: string }) {
  const { data, error, reload } = useApi<TutorFull>(`/admin/tutors/${encodeURIComponent(id)}`);
  const { busy, run, problem } = useAction();
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState("");
  const [sent, setSent] = useState(false);
  const [opening, setOpening] = useState<number | null>(null);
  const [delivered, setDelivered] = useState<number[]>([]);

  if (error) return <Failed message={error} onRetry={reload} />;
  if (!data) return <Loading what="this tutor" />;
  const d = data.details;

  const setStatus = (status: string, why = "") =>
    run(async () => {
      await api.post(`/admin/tutors/${data.id}/status`, { status, reason: why });
      reload();
    });

  const openFile = (fileId: number) => {
    if (inTelegram()) {
      // Telegram's browser cannot show a download, but the chat can.
      setOpening(fileId);
      void run(() => api.post(`/admin/tutors/${data.id}/files/${fileId}/send`))
        .then((ok) => ok && setDelivered((now) => [...now, fileId]))
        .finally(() => setOpening(null));
      return;
    }
    // Opened before the download, or the browser blocks it as a pop-up.
    const tab = window.open("", "_blank");
    setOpening(fileId);
    void run(async () => {
      try {
        const url = URL.createObjectURL(await api.blob(`/admin/tutors/${data.id}/files/${fileId}`));
        if (tab) tab.location.href = url;
        else window.location.href = url;
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      } catch (caught) {
        tab?.close();
        throw caught;
      }
    }).finally(() => setOpening(null));
  };

  return (
    <div>
      <div className="pt-6"><a className="link" href={routeHash({ screen: "admin", tab: "tutors" })}>All tutors</a></div>
      <div className="flex flex-wrap items-center gap-4 pb-5 pt-4">
        <h1 className="text-3xl font-bold tracking-tight">{data.name}</h1>
        <Status value={data.status} />
        <span className="text-muted">{data.id}, applied {shortDate(data.created_at)}</span>
      </div>
      {problem}
      <div className="mt-2 grid gap-10 md:grid-cols-[3fr_2fr]">
        <div>
          <Facts
            rows={[
              ["Phone", d.phone ? <a className="link" href={`tel:${d.phone}`}>{d.phone}</a> : ""],
              ["Gender and age", [d.gender, d.age].filter(Boolean).join(", ")],
              ["Lives in", d.current_address],
              ["Teaches", MODES[String(d.teaching_mode)] ?? d.teaching_mode],
              ["Areas", data.areas.filter(Boolean).join(", ")],
              ["Subjects", data.subjects.join(", ")],
              ["Grades", data.grades.join(", ")],
              ["English", d.english_proficiency ? `${d.english_proficiency} of 10` : ""],
              ["University", [d.department, d.university, d.university_year].filter(Boolean).join(", ")],
              ["CGPA", d.cgpa],
              ["Entrance exam", d.entrance_exam_score ? `${d.entrance_exam_score} of ${d.entrance_exam_max_score ?? "?"} (${d.entrance_exam_year ?? "year not given"})` : ""],
              ["School averages", [8, 9, 10, 11, 12].map((grade) => [grade, d[grade === 8 ? "grade8_exam_average" : `grade${grade}_average`]]).filter(([, value]) => value !== null).map(([grade, value]) => `Grade ${grade}: ${value}`).join(", ")],
              ["Experience", [d.teaching_experience_years ? plural(Number(d.teaching_experience_years), "year") : "", d.teaching_experience_description].filter(Boolean).join(". ")],
            ]}
          />
        </div>
        <div className="space-y-8">
          <section>
            <h2 className="pb-2 text-xl font-bold">Documents</h2>
            {data.files.length ? (
              <ul className="divide-y divide-rule border-y border-rule">
                {data.files.map((file) => (
                  <li key={file.id} className="flex items-center justify-between gap-4 py-2">
                    <span>{documentLabel(file.type)}</span>
                    <button type="button" className="link py-2" disabled={opening !== null} onClick={() => openFile(file.id)}>
                      {delivered.includes(file.id)
                        ? "Sent to your chat"
                        : opening === file.id
                          ? "Opening…"
                          : inTelegram()
                            ? "Send to my chat"
                            : "Open"}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted">None uploaded.</p>
            )}
            {data.missing.length ? <p className="mt-3 text-muted">Still missing: {data.missing.join(", ")}</p> : null}
          </section>

          <section>
            <h2 className="pb-2 text-xl font-bold">Decision</h2>
            <p className="pb-3 text-muted">The tutor is told on Telegram.</p>
            <div className="flex flex-wrap gap-3">
              {data.status !== "VERIFIED" ? (
                <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void setStatus("VERIFIED")}>Verify</button>
              ) : (
                <ConfirmButton label="Suspend" question="Hide this tutor from families?" confirm="Suspend" disabled={busy} onConfirm={() => void setStatus("SUSPENDED")} />
              )}
              {["PENDING", "DOCUMENTS_SUBMITTED"].includes(data.status) ? (
                <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void setStatus("UNDER_REVIEW")}>Mark under review</button>
              ) : null}
            </div>
            {data.status !== "REJECTED" ? (
              <div className="mt-5 space-y-3">
                <Field label="Reason, if you do not approve" optional help="Sent to the tutor with the decision.">
                  {(props) => <input {...props} className="control" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />}
                </Field>
                <ConfirmButton label="Do not approve" question="Tell the tutor they are not approved?" confirm="Yes, send" disabled={busy} onConfirm={() => void setStatus("REJECTED", reason)} />
              </div>
            ) : null}
          </section>

          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              setSent(false);
              void run(() => api.post(`/admin/tutors/${data.id}/message`, { message })).then((ok) => {
                if (ok) {
                  setSent(true);
                  setMessage("");
                }
              });
            }}
          >
            <Field label="Ask for something" help="Goes to their Telegram. Their answer comes to the admin channel.">
              {(props) => <textarea {...props} className="control" rows={3} maxLength={2000} value={message} onChange={(e) => setMessage(e.target.value)} />}
            </Field>
            <button type="submit" className="btn btn-secondary" disabled={busy || !message.trim()}>Send message</button>
            {sent ? <Notice tone="good">Message sent.</Notice> : null}
          </form>
        </div>
      </div>
    </div>
  );
}

// -- requests ----------------------------------------------------------------

interface AdminRequest {
  id: string;
  parent: string;
  student: string;
  contact: string;
  subject: string;
  level: string;
  mode: string;
  location: string | null;
  country: string;
  language: string;
  schedule: string;
  notes: string;
  budget: string | null;
  status: string;
  tutor: string | null;
  created_at: string;
}

function Requests() {
  return (
    <List<AdminRequest>
      path="/admin/requests"
      title="Tutor requests"
      initial="WAITING"
      filters={[["WAITING", "Waiting for us"], ["CONTACTED", "In contact"], ["CLOSED", "Closed"], ["", "All"]]}
      empty="No requests here."
      row={(item, reload) => <RequestRow key={item.id} item={item} reload={reload} />}
    />
  );
}

function RequestRow({ item, reload }: { item: AdminRequest; reload: () => void }) {
  const { busy, run, problem } = useAction();
  const [tutor, setTutor] = useState(item.tutor ?? "");
  const save = (body: object) =>
    void run(async () => {
      await api.post(`/admin/requests/${item.id}`, body);
      reload();
    });
  return (
    <li className="py-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-bold">{item.subject} for {item.student}, {gradeList(item.level)}</h2>
        <Status value={item.status} />
      </div>
      <p className="mt-1">
        <strong>{item.parent}</strong>, {item.contact}
      </p>
      <p className="text-muted">
        {MODES[item.mode] ?? item.mode}{item.location ? ` in ${item.location}` : ""}, {item.country}. {item.schedule}
        {item.budget ? `. Up to ${item.budget} an hour` : ""}{item.language ? `. In ${item.language}` : ""}
      </p>
      {item.notes ? <p className="mt-1 max-w-prose whitespace-pre-line">{item.notes}</p> : null}
      <p className="mt-1 text-sm text-muted">{item.id}, {shortDate(item.created_at)}</p>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <label className="font-semibold">
          Tutor ID
          <input className="control mt-1 w-40 font-normal" placeholder="TDR-000001" value={tutor} onChange={(e) => setTutor(e.target.value)} />
        </label>
        <button type="button" className="btn btn-secondary" disabled={busy || !tutor.trim() || tutor.trim().toUpperCase() === item.tutor} onClick={() => save({ tutor: tutor.trim() })}>
          Assign
        </button>
        {["NEW", "MATCHED"].includes(item.status) ? (
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => save({ status: "CONTACTED" })}>I have contacted them</button>
        ) : null}
        {item.status !== "CLOSED" ? (
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => save({ status: "CLOSED" })}>Close</button>
        ) : (
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => save({ status: "NEW" })}>Reopen</button>
        )}
      </div>
      <div className="mt-3">{problem}</div>
    </li>
  );
}

// -- jobs --------------------------------------------------------------------

type AdminJob = Job & { status: string; applications: number };

function Jobs() {
  const [creating, setCreating] = useState(false);
  const [version, setVersion] = useState(0);
  if (creating) {
    return <NewJob onDone={() => { setCreating(false); setVersion(version + 1); }} />;
  }
  return (
    <List<AdminJob>
      key={version}
      path="/admin/jobs"
      title="Jobs"
      initial=""
      filters={[["", "All"], ["PUBLISHED", "Open"], ["DRAFT", "Drafts"], ["CLOSED", "Closed"]]}
      aside={<button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>New job</button>}
      empty="No jobs here."
      row={(item, reload) => <JobRow key={item.id} item={item} reload={reload} />}
    />
  );
}

function JobRow({ item, reload }: { item: AdminJob; reload: () => void }) {
  const { busy, run, problem } = useAction();
  const post = (action: string) =>
    void run(async () => {
      await api.post(`/admin/jobs/${item.id}/${action}`);
      reload();
    });
  return (
    <li className="py-4">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div>
          <h2 className="text-lg font-bold">{jobTitle(item)}</h2>
          <p className="text-muted">{item.location}. {item.compensation}. {item.id}</p>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <a className="link" href={routeHash({ screen: "admin", tab: "applications", ref: item.id })}>
            {plural(item.applications, "application")}
          </a>
          <Status value={item.status} />
          {item.status === "DRAFT" ? <button type="button" className="btn btn-primary" disabled={busy} onClick={() => post("publish")}>{busy ? "Publishing…" : "Publish"}</button> : null}
          {item.status === "PUBLISHED" ? <ConfirmButton label="Close" question="Stop taking applications?" confirm="Close job" disabled={busy} onConfirm={() => post("close")} /> : null}
        </div>
      </div>
      <div className="mt-2">{problem}</div>
    </li>
  );
}

const options = (values: string[]) => values.map((value) => ({ value, label: value }));

/** The bot's own lists, so posts from either side read the same. */
const JOB_QUESTIONS = [
  { field: "student_level", label: "Grade", kind: "multiselect", options: options(["KG", "1st Grader", "2nd Grader", "3rd Grader", "4th Grader", "5th Grader", "6th Grader", "7th Grader", "8th Grader", "9th Grader", "10th Grader", "11th Grader", "12th Grader", "University Student"]) },
  { field: "subjects", label: "Subjects", kind: "multiselect", options: options(["Major Subjects", "Mathematics", "English", "Physics", "Chemistry", "Biology", "Science", "Computer Science", "Geography", "History"]) },
  { field: "tutor_category", label: "Who can apply", kind: "choice", options: options(["Male", "Female", "Both Male and Female"]) },
  { field: "duration", label: "Lesson length", kind: "text", suggestions: ["Half hour/day", "1 hour/day", "1-2 hours/day", "2 hours/day", "3 hours/day"], maximum: 120 },
  { field: "frequency", label: "How often", kind: "text", suggestions: ["2 days/week", "3 days/week", "4 days/week", "5 days/week", "6 days/week", "Daily"], maximum: 120 },
  { field: "compensation", label: "Pay", kind: "text", help: "For example, 6,000 ETB a month.", maximum: 160 },
];

function NewJob({ onDone }: { onDone: () => void }) {
  const [values, setValues] = useState<Record<string, unknown>>({ tutor_category: "Both Male and Female" });
  const [place, setPlace] = useState<SelectedLocation[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [draft, setDraft] = useState<{ id: string; text: string } | null>(null);
  const { busy, run, problem } = useAction();

  const create = (event: FormEvent) => {
    event.preventDefault();
    const missing: Record<string, string> = {};
    for (const { field } of JOB_QUESTIONS) {
      const value = values[field];
      if (!value || (Array.isArray(value) && !value.length)) missing[field] = "Fill this in to continue.";
    }
    if (!place.length) missing.location = "Choose the area.";
    setErrors(missing);
    if (Object.keys(missing).length) return;
    void run(async () =>
      setDraft(await api.post("/admin/jobs", { ...values, location: place[0].name, location_id: place[0].id })),
    );
  };

  if (draft) {
    return (
      <div className="max-w-2xl">
        <PageHead title="Check the post">This goes to your jobs channel and the website.</PageHead>
        <div className="whitespace-pre-wrap rounded bg-page p-5" data-testid="job-preview">{draft.text.replace(/\*\*/g, "")}</div>
        <div className="mt-5">{problem}</div>
        <div className="mt-5 flex flex-wrap gap-3">
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void run(() => api.post(`/admin/jobs/${draft.id}/publish`)).then((ok) => ok && onDone())}>
            {busy ? "Publishing…" : "Publish job"}
          </button>
          <button type="button" className="btn btn-secondary" onClick={onDone}>Keep as draft</button>
        </div>
      </div>
    );
  }
  return (
    <form className="max-w-2xl" onSubmit={create} noValidate>
      <PageHead title="New job" />
      <div className="space-y-7">
        <LocationSearch single label="Area" value={place} onChange={setPlace} error={errors.location} />
        {JOB_QUESTIONS.map((question) => (
          <FieldControl key={question.field} question={question} value={values[question.field]} error={errors[question.field]} onChange={(value) => setValues({ ...values, [question.field]: value })} />
        ))}
        {problem}
        <div className="flex flex-wrap gap-3">
          <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? "Saving…" : "See the post"}</button>
          <button type="button" className="btn btn-secondary" onClick={onDone}>Cancel</button>
        </div>
      </div>
    </form>
  );
}

// -- applications ------------------------------------------------------------

interface AdminApplication {
  id: number;
  job: string;
  job_title: string;
  location: string;
  tutor: string;
  tutor_name: string;
  tutor_status: string;
  score: number;
  status: string;
  submitted_at: string;
}

function Applications({ job }: { job?: string }) {
  return (
    <List<AdminApplication>
      key={job}
      path={`/admin/applications${job ? `?job=${encodeURIComponent(job)}` : ""}`}
      title={job ? `Applications for ${job}` : "Job applications"}
      initial={job ? "" : "SUBMITTED"}
      filters={[["SUBMITTED", "New"], ["UNDER_REVIEW", "Under review"], ["SHORTLISTED", "Shortlisted"], ["REJECTED", "Not selected"], ["", "All"]]}
      aside={job ? <a className="link" href={routeHash({ screen: "admin", tab: "applications" })}>All jobs</a> : null}
      empty="No applications here."
      row={(item, reload) => <ApplicationRow key={item.id} item={item} reload={reload} />}
    />
  );
}

function ApplicationRow({ item, reload }: { item: AdminApplication; reload: () => void }) {
  const { busy, run, problem } = useAction();
  const move = (status: string) =>
    void run(async () => {
      await api.post(`/admin/applications/${item.id}/status`, { status });
      reload();
    });
  const decided = ["REJECTED", "WITHDRAWN"].includes(item.status);
  return (
    <li className="py-4">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div>
          <h2 className="text-lg font-bold">
            <a className="hover:underline" href={routeHash({ screen: "admin", tab: "tutors", ref: item.tutor })}>{item.tutor_name}</a>
            <span className="font-normal text-muted">, {item.score}% match</span>
          </h2>
          <p className="text-muted">
            {item.job_title}, {item.location}. {item.job}, {shortDate(item.submitted_at)}
            {item.tutor_status !== "VERIFIED" ? ". Tutor not verified yet" : ""}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Status value={item.status} />
          {!decided && item.status !== "SHORTLISTED" ? <button type="button" className="btn btn-primary" disabled={busy} onClick={() => move("SHORTLISTED")}>Shortlist</button> : null}
          {!decided ? <ConfirmButton label="Not selected" question="Tell the tutor?" confirm="Yes, send" disabled={busy} onConfirm={() => move("REJECTED")} /> : null}
        </div>
      </div>
      <div className="mt-2">{problem}</div>
    </li>
  );
}

// -- messages ----------------------------------------------------------------

interface Ticket {
  id: string;
  from: string;
  username: string;
  category: string;
  message: string;
  status: string;
  created_at: string;
}

function Messages() {
  return (
    <List<Ticket>
      path="/admin/tickets"
      title="Messages"
      initial="OPEN"
      filters={[["OPEN", "Waiting for a reply"], ["ANSWERED", "Answered"], ["CLOSED", "Closed"], ["", "All"]]}
      empty="No messages here."
      row={(item, reload) => <TicketRow key={item.id} item={item} reload={reload} />}
    />
  );
}

function TicketRow({ item, reload }: { item: Ticket; reload: () => void }) {
  const { busy, run, problem } = useAction();
  const [reply, setReply] = useState("");
  return (
    <li className="py-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-bold">{item.from}{item.username ? ` (@${item.username})` : ""}</h2>
        <Status value={item.status} />
      </div>
      <p className="text-muted">{TOPICS[item.category] ?? item.category}. {item.id}, {shortDate(item.created_at)}</p>
      <p className="mt-2 max-w-prose whitespace-pre-line break-words">{item.message}</p>
      {item.status !== "CLOSED" ? (
        <form
          className="mt-3 max-w-2xl space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              await api.post(`/admin/tickets/${item.id}/reply`, { message: reply });
              setReply("");
              reload();
            });
          }}
        >
          <Field label="Reply in Telegram">
            {(props) => <textarea {...props} className="control" rows={2} maxLength={3500} value={reply} onChange={(e) => setReply(e.target.value)} />}
          </Field>
          <div className="flex flex-wrap gap-3">
            <button type="submit" className="btn btn-primary" disabled={busy || !reply.trim()}>{busy ? "Sending…" : "Send reply"}</button>
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void run(async () => { await api.post(`/admin/tickets/${item.id}/close`); reload(); })}>Close</button>
          </div>
        </form>
      ) : null}
      <div className="mt-3">{problem}</div>
    </li>
  );
}
