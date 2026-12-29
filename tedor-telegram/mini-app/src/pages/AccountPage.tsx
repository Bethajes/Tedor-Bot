/** Everything the signed-in person has with Tedor, and what to do next. */

import { useEffect, useState } from "react";
import api from "../api/client";
import { clearWebToken, hasCredentials, hasInitData, redirectToLogin } from "../api/telegram";
import { Track } from "../components/Steps";
import { ConfirmButton, Failed, Loading, Notice, PageHead, Status } from "../components/ui";
import { MODES, gradeList, shortDate } from "../lib/format";
import { errorText, useApi } from "../lib/useApi";
import { jobTitle } from "./JobsPage";
import { routeHash } from "./route";
import { TOPICS } from "./SupportPage";
import { TutorRow, type TutorCard } from "./TutorsPage";

interface RequestRow {
  id: string;
  subject: string;
  level: string;
  student: string;
  mode: string;
  location: string | null;
  status: string;
  tutor: string | null;
  created_at: string;
}

interface Me {
  name: string;
  is_admin: boolean;
  tutor: {
    id: string;
    name: string;
    status: string;
    state: string;
    percentage: number;
    missing: string[];
    reason: string | null;
  } | null;
  applications: {
    job: string;
    subjects: string;
    level: string;
    location: string;
    status: string;
    open: boolean;
    updated_at: string;
  }[];
  requests: RequestRow[];
  tickets: { id: string; category: string; message: string; status: string; created_at: string }[];
  drafts: { tutor: number | null; parent: number | null };
}

/** The stages each thing goes through, and which one a status is. */
const STAGES: Record<"request" | "profile" | "job", [string[], Record<string, number>]> = {
  request: [["Sent", "Tutor chosen", "In contact"], { NEW: 0, MATCHED: 1, CONTACTED: 2 }],
  profile: [["Sent", "Being checked", "Verified"], { PENDING: 0, DOCUMENTS_SUBMITTED: 0, UNDER_REVIEW: 1, VERIFIED: 2 }],
  job: [["Sent", "Being reviewed", "Shortlisted"], { SUBMITTED: 0, UNDER_REVIEW: 1, SHORTLISTED: 2 }],
};

/** Progress for anything moving forward; a plain label for anything that ended. */
function Progress({ kind, status }: { kind: keyof typeof STAGES; status: string }) {
  const [stages, order] = STAGES[kind];
  return status in order ? (
    <Track stages={stages} current={order[status]} />
  ) : (
    <div className="mt-2"><Status value={status} /></div>
  );
}

const WITHDRAWABLE = ["SUBMITTED", "UNDER_REVIEW", "SHORTLISTED"];

export default function AccountPage() {
  const signedIn = hasCredentials();
  const { data, error, reload } = useApi<Me>(signedIn ? "/miniapp/me" : null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    if (!signedIn) redirectToLogin();
  }, [signedIn]);

  const act = async (path: string) => {
    setProblem(null);
    try {
      await api.post(path);
      reload();
    } catch (caught) {
      setProblem(errorText(caught));
    }
  };

  if (error) return <div className="wrap"><Failed message={error} onRetry={reload} /></div>;
  if (!data) return <div className="wrap"><Loading what="your account" /></div>;

  const { tutor } = data;
  const nothing =
    !tutor && !data.requests.length && data.drafts.tutor === null && data.drafts.parent === null;

  return (
    <div className="wrap" data-testid="account-page">
      <PageHead
        title={data.name ? `Hello, ${data.name}` : "My account"}
        aside={
          data.is_admin ? (
            <a className="btn btn-primary" href="#screen=admin">
              Open admin
            </a>
          ) : null
        }
      />
      {problem ? <div className="mb-6"><Notice tone="bad">{problem}</Notice></div> : null}

      {nothing ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="rounded-turn-lg bg-page p-7">
            <h2 className="text-xl font-bold">I need a tutor</h2>
            <p className="mt-1 text-muted">Tell us the grade, subject and area. We suggest tutors straight away.</p>
            <a className="btn btn-flame mt-5" href="#screen=parent">
              Request a tutor
            </a>
          </div>
          <div className="rounded-turn-lg bg-page p-7">
            <h2 className="text-xl font-bold">I want to teach</h2>
            <p className="mt-1 text-muted">Apply once with your documents, then answer any open job.</p>
            <a className="btn btn-secondary mt-5" href="#screen=teach">
              Teach with us
            </a>
          </div>
        </div>
      ) : null}

      <div className="space-y-12">
        {data.drafts.parent !== null || data.drafts.tutor !== null ? (
          <Section title="Unfinished">
            {data.drafts.parent !== null ? (
              <Row title="Tutor request" detail="Your answers are saved.">
                <a className="btn btn-primary" href="#screen=parent">Continue request</a>
              </Row>
            ) : null}
            {data.drafts.tutor !== null ? (
              <Row title="Tutor application" detail="Your answers are saved.">
                <a className="btn btn-primary" href="#screen=tutor">Continue application</a>
              </Row>
            ) : null}
          </Section>
        ) : null}

        {data.requests.length ? (
          <Section title="My tutor requests" action={<a className="link" href="#screen=parent">New request</a>}>
            {data.requests.map((row) => (
              <RequestItem key={row.id} row={row} onClose={() => void act(`/miniapp/me/requests/${row.id}/close`)} onChanged={reload} />
            ))}
          </Section>
        ) : null}

        {tutor ? (
          <Section title="My tutor profile">
            <Row
              title={tutor.name}
              detail={
                tutor.status === "VERIFIED"
                  ? `Families can find you. Your ID is ${tutor.id}.`
                  : tutor.reason || `Our team is checking your application. Your ID is ${tutor.id}.`
              }
              progress={<Progress kind="profile" status={tutor.status} />}
            >
              {tutor.status === "VERIFIED" ? (
                <a className="link" href={routeHash({ screen: "profile", ref: tutor.id })}>View</a>
              ) : null}
              <a className="btn btn-secondary" href="#screen=tutor">Edit profile</a>
            </Row>
            {tutor.missing.length ? (
              <li className="py-4">
                <Notice tone="wait">
                  <p className="font-semibold">
                    Your profile is {tutor.percentage}% complete. You need these before you can apply for jobs:
                  </p>
                  <p className="mt-1">{tutor.missing.join(", ")}</p>
                </Notice>
              </li>
            ) : null}
          </Section>
        ) : null}

        {tutor ? (
          <Section title="My job applications" action={<a className="link" href="#screen=jobs">See open jobs</a>}>
            {data.applications.length ? (
              data.applications.map((row) => (
                <Row
                  key={row.job}
                  title={jobTitle(row)}
                  href={row.open ? routeHash({ screen: "job", ref: row.job }) : undefined}
                  detail={`${row.location}. Updated ${shortDate(row.updated_at)}${row.open ? "" : ". This job is now closed"}`}
                  progress={<Progress kind="job" status={row.status} />}
                >
                  {row.open && WITHDRAWABLE.includes(row.status) ? (
                    <ConfirmButton label="Withdraw" question="Withdraw this application?" confirm="Withdraw" onConfirm={() => void act(`/miniapp/me/applications/${row.job}/withdraw`)} />
                  ) : row.open && row.status !== "REJECTED" ? (
                    <a className="btn btn-primary" href={routeHash({ screen: "job", ref: row.job })}>
                      {row.status === "WITHDRAWN" ? "Apply again" : "Finish applying"}
                    </a>
                  ) : null}
                </Row>
              ))
            ) : (
              <li className="py-5 text-muted">You have not applied for a job yet.</li>
            )}
          </Section>
        ) : null}

        {data.tickets.length ? (
          <Section title="My messages" action={<a className="link" href="#screen=support">New message</a>}>
            {data.tickets.map((row) => (
              <Row key={row.id} title={TOPICS[row.category] ?? row.category} detail={`${row.message.slice(0, 140)}${row.message.length > 140 ? "…" : ""}`} status={row.status} />
            ))}
          </Section>
        ) : null}
      </div>

      {!hasInitData() ? (
        <button
          type="button"
          className="link mt-12"
          data-testid="sign-out"
          onClick={() => {
            clearWebToken();
            window.location.hash = "#screen=home";
          }}
        >
          Sign out
        </button>
      ) : null}
    </div>
  );
}

function Section({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section>
      <div className="flex items-baseline justify-between gap-4 pb-3">
        <h2 className="text-2xl font-bold">{title}</h2>
        {action}
      </div>
      <ul className="divide-y divide-rule border-y border-rule">{children}</ul>
    </section>
  );
}

function Row({
  title,
  href,
  detail,
  status,
  progress,
  children,
}: {
  title: string;
  href?: string;
  detail?: string;
  status?: string;
  progress?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 py-4">
      <div className="min-w-0 max-w-xl">
        <h3 className="font-bold">{href ? <a className="hover:underline" href={href}>{title}</a> : title}</h3>
        {detail ? <p className="break-words text-muted">{detail}</p> : null}
        {progress}
      </div>
      <div className="flex flex-wrap items-center gap-4">
        {status ? <Status value={status} /> : null}
        {children}
      </div>
    </li>
  );
}

interface Matches {
  selected: string | null;
  matches: (TutorCard & { percentage: number })[];
}

function RequestItem({ row, onClose, onChanged }: { row: RequestRow; onClose: () => void; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const active = row.status !== "CLOSED";
  return (
    <li className="py-4">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 max-w-xl">
          <h3 className="font-bold">
            {row.subject} for {row.student}
          </h3>
          <p className="text-muted">
            {gradeList(row.level)}. {MODES[row.mode] ?? row.mode}
            {row.location ? ` in ${row.location}` : ""}. Sent {shortDate(row.created_at)}, {row.id}
          </p>
          {row.tutor ? <p>You chose {row.tutor}. We will contact you to arrange the first lesson.</p> : null}
          <Progress kind="request" status={row.status} />
        </div>
        <div className="flex flex-wrap items-center gap-4">
          {active ? (
            <>
              <button type="button" className="btn btn-secondary" aria-expanded={open} onClick={() => setOpen(!open)}>
                {open ? "Hide tutors" : row.tutor ? "Change tutor" : "See tutors"}
              </button>
              <ConfirmButton label="Close" question="Close this request?" confirm="Close request" onConfirm={onClose} />
            </>
          ) : null}
        </div>
      </div>
      {open && active ? <RequestMatches id={row.id} onChanged={onChanged} /> : null}
    </li>
  );
}

export function RequestMatches({ id, onChanged }: { id: string; onChanged?: () => void }) {
  const { data, error, reload } = useApi<Matches>(`/miniapp/me/requests/${id}/matches`);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const choose = async (tutorId: string) => {
    setBusy(tutorId);
    setProblem(null);
    try {
      await api.post("/miniapp/parent/select-tutor", { request_id: id, tutor_id: tutorId });
      reload();
      onChanged?.();
    } catch (caught) {
      setProblem(errorText(caught));
    } finally {
      setBusy(null);
    }
  };

  if (error) return <Failed message={error} onRetry={reload} />;
  if (!data) return <Loading what="tutors" />;
  if (!data.matches.length) {
    return (
      <p className="mt-4 rounded bg-page p-4" data-testid="no-matches">
        No verified tutor fits this yet. Our team has your request and will look for one, then message you on Telegram.
      </p>
    );
  }
  return (
    <div className="mt-2" data-testid="parent-matches">
      {problem ? <Notice tone="bad">{problem}</Notice> : null}
      <ul className="mt-4 grid gap-4 sm:grid-cols-2">
        {data.matches.map((match) => (
          <TutorRow key={match.id} tutor={match}>
            <div>
              {data.selected === match.id ? (
                <p className="font-semibold text-brand-ink" role="status">Your choice. We have told the team.</p>
              ) : (
                <button type="button" className="btn btn-primary" data-testid={`select-tutor-${match.id}`} disabled={busy !== null} onClick={() => void choose(match.id)}>
                  {busy === match.id ? "Choosing…" : "Choose this tutor"}
                </button>
              )}
            </div>
          </TutorRow>
        ))}
      </ul>
    </div>
  );
}
