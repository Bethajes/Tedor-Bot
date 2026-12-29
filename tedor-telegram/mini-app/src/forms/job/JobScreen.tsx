/**
 * One job. Anyone can read it.
 *
 * Applying is a second step on purpose: the API records interest and works out
 * the match when asked for the tutor's own view, so that request is made when
 * they press Apply, not whenever somebody opens the page.
 */

import { useEffect, useRef, useState } from "react";
import api, { ApiError } from "../../api/client";
import { hasCredentials } from "../../api/telegram";
import { Empty, Facts, Failed, Loading, Notice, Status } from "../../components/ui";
import { gradeList } from "../../lib/format";
import { MainAction, buzz } from "../../lib/telegramUi";
import { errorText, useApi } from "../../lib/useApi";
import { jobTitle, type Job } from "../../pages/JobsPage";
import { routeHash } from "../../pages/route";
import { TUTOR_STEPS } from "../tutor/steps";

/** The tutor's own view, as `GET /api/miniapp/jobs/{ref}` returns it. */
export interface JobDetails {
  job_reference: string;
  status?: string;
  profile_state?: string;
  profile_percentage?: number;
  missing_fields?: string[];
  missing_field_keys?: string[];
  reason?: string | null;
  score?: number;
  recommendation?: string;
}

/** Statuses that mean the application is with the team. */
export const TERMINAL_STATUSES: readonly string[] = ["SUBMITTED", "UNDER_REVIEW", "SHORTLISTED", "REJECTED"];

export function isTerminal(status: string | undefined): boolean {
  return status !== undefined && TERMINAL_STATUSES.includes(status);
}

/** The first question, in form order, that the profile still needs. */
export function firstMissingField(missing: string[], fields = TUTOR_STEPS.map((step) => step.field)): string | undefined {
  // Whatever the form has no question for is a missing document.
  return fields.find((field) => missing.includes(field)) ?? (missing.length ? "documents" : undefined);
}

/** The reasons out of the bot's message, without its decoration. */
export function reasonsFrom(text: string | undefined): { good: string[]; care: string[] } {
  const lines = (text ?? "").split("\n").map((line) => line.trim());
  return {
    good: lines.filter((line) => line.startsWith("•")).map((line) => line.slice(1).trim()),
    care: lines.filter((line) => line.startsWith("⚠️")).map((line) => line.replace("⚠️", "").trim()),
  };
}

export default function JobScreen({ jobReference }: { jobReference: string }) {
  const job = useApi<Job>(`/public/jobs/${encodeURIComponent(jobReference)}`);
  const [mine, setMine] = useState<JobDetails | null>(null);
  const [needsProfile, setNeedsProfile] = useState(false);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  // Inside Telegram the button stays put and turns from Apply into Send, so the
  // match has to come to the tutor or it could be sent without being seen.
  const outcome = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (mine || needsProfile || sent) outcome.current?.scrollIntoView?.({ block: "start" });
  }, [mine, needsProfile, sent]);

  const path = `/miniapp/jobs/${encodeURIComponent(jobReference)}`;
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setProblem(null);
    try {
      await work();
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 404) setNeedsProfile(true);
      else setProblem(errorText(caught));
    } finally {
      setBusy(false);
    }
  };

  if (job.status === 404 || !jobReference) {
    return (
      <div className="wrap py-12" data-testid="job-error">
        <Empty title="This job is no longer open">
          <p>It may have been filled. New jobs are added often.</p>
          <a className="btn btn-primary mt-5" href="#screen=jobs">See open jobs</a>
        </Empty>
      </div>
    );
  }
  if (job.error) return <div className="wrap"><Failed message={job.error} onRetry={job.reload} /></div>;
  if (!job.data) return <div className="wrap"><Loading what="this job" testId="job-loading" /></div>;

  const { data } = job;
  const missing = mine?.missing_fields ?? [];
  const reasons = reasonsFrom(mine?.recommendation);

  return (
    <div className="wrap max-w-3xl pt-8 sm:pt-12" data-testid="job-details">
      <a className="link" href="#screen=jobs">All jobs</a>
      <h1 className="mt-5 text-3xl font-bold tracking-tight sm:text-4xl">{jobTitle(data)}</h1>
      <div className="mt-6">
        <Facts
          rows={[
            ["Pay", data.compensation],
            ["Area", data.location],
            ["Grade", gradeList(data.level)],
            ["Lesson length", data.duration],
            ["How often", data.frequency],
            ["Tutor", data.category === "Both Male and Female" ? "Men and women can apply" : data.category],
            ["Reference", data.id],
          ]}
        />
      </div>

      <div className="mt-8 scroll-mt-4 space-y-5" ref={outcome}>
        {problem ? <Notice tone="bad">{problem}</Notice> : null}

        {sent ? (
          <Notice tone="good" testId="job-confirmed">
            Application sent. We will tell you on Telegram when the team has decided.{" "}
            <a className="font-semibold underline" href="#screen=me">See my applications</a>
          </Notice>
        ) : !hasCredentials() ? (
          <>
            <a className="btn btn-flame" data-testid="apply" href={routeHash({ screen: "login", next: `screen=job&ref=${jobReference}` })}>
              Sign in to apply
            </a>
            <p className="text-muted">You need a tutor profile. If you do not have one yet, we will help you make it.</p>
          </>
        ) : needsProfile ? (
          <div data-testid="job-no-profile">
            <p className="text-lg font-semibold">You need a tutor profile first</p>
            <p className="mt-1 text-muted">It takes about ten minutes. Then you can apply for this job and any other.</p>
            <a className="btn btn-primary mt-4" href={routeHash({ screen: "tutor", ref: jobReference })}>
              Make my profile
            </a>
          </div>
        ) : !mine ? (
          <MainAction
            key="apply"
            testId="apply"
            busy={busy}
            label={busy ? "Checking your profile…" : "Apply for this job"}
            onPress={() => void run(async () => setMine(await api.get<JobDetails>(path)))}
          />
        ) : isTerminal(mine.status) ? (
          <div data-testid="job-status" className="flex flex-wrap items-center gap-3">
            <span>You applied for this job.</span>
            <Status value={mine.status ?? ""} />
          </div>
        ) : mine.profile_state === "INCOMPLETE" ? (
          <div data-testid="job-incomplete">
            <p className="text-lg font-semibold">
              Finish your profile to apply. It is {mine.profile_percentage ?? 0}% complete.
            </p>
            <ul className="mt-2 list-disc pl-5" data-testid="missing-fields">
              {missing.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
            <a
              className="btn btn-primary mt-4"
              data-testid="complete-profile"
              href={routeHash({ screen: "tutor", ref: jobReference, field: firstMissingField(mine.missing_field_keys ?? missing) })}
            >
              Complete my profile
            </a>
          </div>
        ) : typeof mine.score !== "number" ? (
          <Notice tone="wait" testId="job-blocked">
            {mine.reason || "Your profile cannot apply for this job. Contact us if you think that is wrong."}
          </Notice>
        ) : (
          <div data-testid="match-score">
            <h2 className="text-xl font-bold">Your profile is a {mine.score}% match</h2>
            {reasons.good.length ? (
              <ul className="mt-3 list-disc pl-5">
                {reasons.good.map((item) => <li key={item}>{item}</li>)}
              </ul>
            ) : null}
            {reasons.care.length ? (
              <>
                <p className="mt-4 font-semibold">Worth knowing</p>
                <ul className="mt-1 list-disc pl-5 text-muted">
                  {reasons.care.map((item) => <li key={item}>{item}</li>)}
                </ul>
              </>
            ) : null}
            <p className="mt-4 text-muted">You can apply whatever the match. The team makes the decision.</p>
            <div className="mt-5">
              <MainAction
                key="confirm"
                final
                testId="confirm-application"
                busy={busy}
                label={busy ? "Sending…" : "Send application"}
                onPress={() =>
                  void run(async () => {
                    await api.post(`${path}/confirm`);
                    buzz("success");
                    setSent(true);
                  })
                }
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
