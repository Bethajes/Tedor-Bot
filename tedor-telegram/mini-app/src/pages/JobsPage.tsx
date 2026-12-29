/** Open tutoring jobs. Anyone can read them; applying needs a tutor profile. */

import { useState } from "react";
import Icon from "../components/Icon";
import { Empty, Failed, Loading, PageHead, Pager } from "../components/ui";
import { gradeList, shortDate } from "../lib/format";
import { useApi, useDebounced } from "../lib/useApi";
import { routeHash } from "./route";

export interface Job {
  id: string;
  subjects: string;
  level: string;
  location: string;
  duration: string;
  frequency: string;
  compensation: string;
  category: string;
  published_at: string | null;
}

export function jobTitle(job: { subjects: string; level: string }): string {
  return `${job.subjects.replace(/\n/g, ", ")} for ${gradeList(job.level)}`;
}

export function JobList({ jobs }: { jobs: Job[] }) {
  return (
    <ul className="grid gap-4 md:grid-cols-2">
      {jobs.map((job) => (
        <li key={job.id} className="relative flex flex-col rounded-turn-lg border border-rule bg-surface p-5 hover:border-brand">
          <h3 className="text-lg font-bold leading-snug">
            {/* The whole card opens the job; the link is what is read out. */}
            <a href={routeHash({ screen: "job", ref: job.id })} className="after:absolute after:inset-0 after:content-['']">
              {jobTitle(job)}
            </a>
          </h3>
          <ul className="mb-4 mt-2 space-y-1.5 text-muted">
            <li className="flex gap-2">
              <Icon name="place" className="mt-0.5 h-5 w-5" />
              {job.location}
            </li>
            <li className="flex gap-2">
              <Icon name="time" className="mt-0.5 h-5 w-5" />
              {job.duration}, {job.frequency}
            </li>
          </ul>
          <p className="mt-auto flex flex-wrap items-baseline justify-between gap-x-4 border-t border-rule pt-3">
            <strong className="text-lg">{job.compensation}</strong>
            <span className="text-sm text-muted">{shortDate(job.published_at)}</span>
          </p>
        </li>
      ))}
    </ul>
  );
}

export default function JobsPage({ query = "" }: { query?: string }) {
  const [text, setText] = useState(query);
  const [page, setPage] = useState(1);
  const q = useDebounced(text.trim());
  const { data, error, loading, reload } = useApi<{ items: Job[]; total: number; page: number; pages: number }>(
    `/public/jobs?${new URLSearchParams({ q, page: String(page) })}`,
  );

  return (
    <div className="wrap" data-testid="jobs-page">
      <PageHead title="Tutoring jobs">Apply with your tutor profile. We review every application.</PageHead>
      <label className="block max-w-md font-semibold">
        Search by subject, grade or area
        <input
          type="search"
          className="control mt-1 font-normal"
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setPage(1);
          }}
        />
      </label>
      <div className="mt-6">
        {error ? <Failed message={error} onRetry={reload} /> : null}
        {loading && !data ? <Loading what="jobs" /> : null}
        {data && data.items.length > 0 ? <JobList jobs={data.items} /> : null}
        {data && data.items.length === 0 ? (
          <Empty title={q ? `No open job mentions “${q}”` : "No jobs are open today"}>
            <p>New jobs are posted here and in our Telegram channel. With a profile on file you can apply the moment one opens.</p>
            <a className="btn btn-primary mt-5" href="#screen=teach">
              Teach with us
            </a>
          </Empty>
        ) : null}
        {data ? <Pager page={data.page} pages={data.pages} onPage={setPage} /> : null}
      </div>
    </div>
  );
}
