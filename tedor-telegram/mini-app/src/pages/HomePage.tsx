/** The front page. Two kinds of people arrive; each gets their own first step. */

import { useState, type FormEvent, type ReactNode } from "react";
import Logo from "../components/Logo";
import { GRADES, SUBJECTS, gradeLabel, plural } from "../lib/format";
import { useApi } from "../lib/useApi";
import { JobList, type Job } from "./JobsPage";
import { navigate, routeHash } from "./route";

interface Home {
  verified_tutors: number;
  open_jobs: number;
}

const STEPS = [
  ["Tell us about the student", "Grade, subject, area, and when lessons suit you. About two minutes."],
  ["Choose a tutor", "You see who fits. Our team has checked their university documents and exam results."],
  ["Start lessons", "We contact you on Telegram or by phone and arrange the first one."],
];

const POPULAR = ["Mathematics", "Physics", "English", "Chemistry", "Biology", "Amharic"];

export default function HomePage() {
  const { data } = useApi<Home>("/public/home");
  const jobs = useApi<{ items: Job[] }>("/public/jobs?page_size=4");
  const [side, setSide] = useState<"learn" | "teach">("learn");

  return (
    <>
      <section className="rounded-bl-[3.5rem] bg-action text-white md:rounded-bl-[7rem]">
        <div className="wrap grid items-center gap-12 pb-12 pt-10 md:pb-20 md:pt-16 lg:grid-cols-[1fr_auto]">
          <div>
          <h1 className="max-w-[14ch] text-[2.6rem] font-bold leading-[1.05] tracking-tight sm:text-6xl">
            {side === "learn" ? "Better grades start with the right tutor" : "Turn what you know into work"}
          </h1>
          <p className="mt-4 max-w-md text-lg">
            {side === "learn"
              ? "Checked tutors for every grade, at your home or online."
              : "Tutoring jobs near you, for university students and graduates."}
          </p>

          <div className="mt-8 max-w-2xl">
            <div className="flex" role="group" aria-label="What are you here for?">
              <Side on={side === "learn"} onPick={() => setSide("learn")}>I need a tutor</Side>
              <Side on={side === "teach"} onPick={() => setSide("teach")}>I want to teach</Side>
            </div>
            <div className="rounded-bl-[1.75rem] rounded-tr bg-surface p-4 text-ink sm:p-6">
              {side === "learn" ? <FindTutor /> : <FindJob />}
            </div>
          </div>
          </div>
          {/* Whole, never cropped. Phones have it in the header already. */}
          <Logo className="hidden h-[23rem] lg:block" />
        </div>
      </section>

      <section className="wrap pt-12">
        <h2 className="text-lg font-bold">Popular subjects</h2>
        <ul className="mt-3 flex flex-wrap gap-2.5">
          {POPULAR.map((subject) => (
            <li key={subject}>
              <a
                href={routeHash({ screen: "tutors", subject })}
                className="inline-flex min-h-[2.75rem] items-center rounded-turn bg-tint px-4 font-semibold text-brand-ink hover:bg-tint-strong"
              >
                {subject}
              </a>
            </li>
          ))}
        </ul>
      </section>

      <section className="wrap pb-16 pt-14 md:pt-20">
        <h2 className="max-w-xl text-3xl font-bold tracking-tight sm:text-4xl">From first message to first lesson</h2>
        {/* Each step stands higher than the last. */}
        <ol className="mt-8 grid gap-8 md:mt-0 md:grid-cols-3 md:gap-6">
          {STEPS.map(([title, text], index) => (
            <li key={title} className={["md:pt-24", "md:pt-12", ""][index]}>
              <div className={`h-2 rounded-bl-lg ${index === 2 ? "bg-flame" : "bg-brand"}`} />
              <h3 className="mt-4 text-xl font-bold">
                {index + 1}. {title}
              </h3>
              <p className="mt-1.5 text-muted">{text}</p>
            </li>
          ))}
        </ol>
        <div className="mt-10 flex flex-wrap items-center gap-x-6 gap-y-3">
          <a href="#screen=parent" className="btn btn-flame">Request a tutor</a>
          {data && data.verified_tutors > 0 ? (
            <a href="#screen=tutors" className="link">
              Meet our {plural(data.verified_tutors, "verified tutor")}
            </a>
          ) : null}
        </div>
      </section>

      <section className="bg-page py-14 md:py-20">
        <div className="wrap">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">Newest tutoring jobs</h2>
            {data && data.open_jobs > 0 ? (
              <a href="#screen=jobs" className="link">See all {plural(data.open_jobs, "job")}</a>
            ) : null}
          </div>
          <div className="mt-6">
            {jobs.data && jobs.data.items.length > 0 ? (
              <JobList jobs={jobs.data.items} />
            ) : (
              <p className="text-muted">
                {jobs.loading
                  ? "Loading jobs…"
                  : (jobs.error ?? "No jobs are open today. Apply now and we will match you when one is.")}
              </p>
            )}
          </div>
        </div>
      </section>
    </>
  );
}

function Side({ on, onPick, children }: { on: boolean; onPick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onPick}
      className="min-h-[3rem] rounded-t px-4 font-semibold text-white hover:bg-action-dark aria-pressed:bg-surface aria-pressed:text-ink sm:px-6"
    >
      {children}
    </button>
  );
}

function FindTutor() {
  const [subject, setSubject] = useState("Mathematics");
  const [grade, setGrade] = useState("9th Grader");
  const [mode, setMode] = useState("IN_PERSON");
  return (
    <form
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        navigate({ screen: "tutors", subject, grade, mode });
      }}
    >
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-[1.4fr_1fr_1fr_auto] sm:items-end">
        <label className="col-span-2 font-semibold sm:col-span-1">
          Subject
          <select className="control mt-1 font-normal" value={subject} onChange={(e) => setSubject(e.target.value)}>
            {SUBJECTS.map((item) => <option key={item}>{item}</option>)}
          </select>
        </label>
        <label className="font-semibold">
          Grade
          <select className="control mt-1 font-normal" value={grade} onChange={(e) => setGrade(e.target.value)}>
            {GRADES.map((item) => <option key={item} value={item}>{gradeLabel(item)}</option>)}
          </select>
        </label>
        <label className="font-semibold">
          Lessons
          <select className="control mt-1 font-normal" value={mode} onChange={(e) => setMode(e.target.value)}>
            <option value="IN_PERSON">At home</option>
            <option value="ONLINE">Online</option>
          </select>
        </label>
        <button type="submit" className="btn btn-flame col-span-2 min-h-[3rem] sm:col-span-1">Show tutors</button>
      </div>
      <p className="mt-4">
        <a href="#screen=parent" className="link">Tell us what you need and we will find someone</a>
      </p>
    </form>
  );
}

function FindJob() {
  const [q, setQ] = useState("");
  return (
    <form
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        navigate({ screen: "jobs", q: q.trim() || undefined });
      }}
    >
      <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
        <label className="font-semibold">
          Subject or area
          <input type="search" className="control mt-1 font-normal" placeholder="Physics, Bole, CMC" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <button type="submit" className="btn btn-flame min-h-[3rem]">Show jobs</button>
      </div>
      <p className="mt-4">
        <a href="#screen=teach" className="link">See how applying works</a>
      </p>
    </form>
  );
}
