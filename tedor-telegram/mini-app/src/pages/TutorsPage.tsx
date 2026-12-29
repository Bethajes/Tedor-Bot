/** Browse verified tutors. The filters live in the address, so a search can be shared. */

import { useEffect, useState } from "react";
import Icon from "../components/Icon";
import { Empty, Failed, Loading, PageHead, Pager } from "../components/ui";
import { GRADES, MODES, SUBJECTS, gradeLabel, plural } from "../lib/format";
import { useApi, useDebounced } from "../lib/useApi";
import { replaceRoute, routeHash, type Route } from "./route";

export interface TutorCard {
  id: string;
  name: string;
  subjects: string[];
  grades: string[];
  languages: string[];
  mode: string;
  areas: string[];
  city: string;
  experience_years: number;
  university: string | null;
  department: string | null;
  has_photo: boolean;
}

export function Avatar({ name, large = false }: { name: string; large?: boolean }) {
  const initials = name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => Array.from(part)[0] ?? "")
    .join("")
    .toUpperCase();
  return (
    <span
      aria-hidden="true"
      className={`flex shrink-0 items-center justify-center rounded-turn bg-tint-strong font-bold text-brand-ink ${
        large ? "h-24 w-24 rounded-turn-lg text-3xl" : "h-14 w-14 text-lg"
      }`}
    >
      {initials}
    </span>
  );
}

/** A tutor in a list. `children` replaces the usual two actions. */
export function TutorRow({ tutor, children }: { tutor: TutorCard; children?: React.ReactNode }) {
  const areas = tutor.areas.slice(0, 3).join(", ") || tutor.city;
  const where = [MODES[tutor.mode] ?? tutor.mode, tutor.mode === "ONLINE" ? "" : areas].filter(Boolean).join(", ");
  const profile = routeHash({ screen: "profile", ref: tutor.id });
  return (
    <li className="flex flex-col rounded-turn-lg border border-rule bg-surface p-5">
      <div className="flex items-center gap-4">
        <Avatar name={tutor.name} />
        <div className="min-w-0">
          <h2 className="text-lg font-bold leading-snug">
            <a href={profile} className="hover:underline">{tutor.name}</a>
          </h2>
          <p className="text-muted">{tutor.university ?? "Verified tutor"}</p>
        </div>
      </div>
      <p className="mt-4 text-lg font-semibold leading-snug">{tutor.subjects.join(", ")}</p>
      <ul className="mb-5 mt-2 space-y-1.5 text-muted">
        <li className="flex gap-2">
          <Icon name="place" className="mt-0.5 h-5 w-5" />
          {where}
        </li>
        {tutor.experience_years > 0 ? (
          <li className="flex gap-2">
            <Icon name="time" className="mt-0.5 h-5 w-5" />
            {plural(tutor.experience_years, "year")} of teaching
          </li>
        ) : null}
      </ul>
      <div className="mt-auto flex flex-wrap items-center gap-x-5 gap-y-2">
        {children ?? (
          <>
            <a className="btn btn-primary" href={routeHash({ screen: "parent", ref: tutor.id })}>
              Request<span className="sr-only"> {tutor.name}</span>
            </a>
            <a className="link" href={profile}>
              Profile<span className="sr-only"> of {tutor.name}</span>
            </a>
          </>
        )}
      </div>
    </li>
  );
}

export default function TutorsPage({ route }: { route: Route }) {
  const [page, setPage] = useState(1);
  const [area, setArea] = useState(route.area ?? "");
  const [showFilters, setShowFilters] = useState(false);
  const settledArea = useDebounced(area);

  const change = (key: "subject" | "grade" | "mode" | "area", value: string) => {
    setPage(1);
    replaceRoute({ ...route, [key]: value || undefined });
  };

  useEffect(() => {
    if ((route.area ?? "") !== settledArea.trim()) change("area", settledArea.trim());
    // Only the typing drives this; the other filters write the address directly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settledArea]);

  const query = new URLSearchParams();
  for (const key of ["subject", "grade", "mode", "area"] as const) {
    const value = route[key];
    if (value) query.set(key, value);
  }
  query.set("page", String(page));
  const { data, error, loading, reload } = useApi<{
    items: TutorCard[];
    total: number;
    page: number;
    pages: number;
  }>(`/public/tutors?${query}`);

  const active = [
    ["subject", route.subject],
    ["grade", route.grade && gradeLabel(route.grade)],
    ["mode", route.mode && MODES[route.mode]],
    ["area", route.area],
  ].filter((item): item is ["subject" | "grade" | "mode" | "area", string] => Boolean(item[1]));
  const filtered = Boolean(route.subject || route.grade || route.mode || route.area);
  const request = routeHash({ screen: "parent", subject: route.subject, grade: route.grade });

  return (
    <div className="wrap" data-testid="tutors-page">
      <PageHead
        title="Find a tutor"
        aside={
          <a className="btn btn-flame" href={request}>
            Ask us to find one
          </a>
        }
      >
        Everyone here has had their documents checked by our team.
      </PageHead>

      <button
        type="button"
        className="btn btn-secondary w-full sm:hidden"
        aria-expanded={showFilters}
        onClick={() => setShowFilters(!showFilters)}
      >
        <Icon name="filter" />
        {showFilters ? "Hide filters" : active.length ? `Filters (${active.length})` : "Filters"}
      </button>
      <div className={`${showFilters ? "mt-3 grid" : "hidden"} grid-cols-2 gap-3 rounded-turn-lg bg-page p-5 sm:mt-0 sm:grid sm:grid-cols-4`}>
        <label className="font-semibold">
          Subject
          <select className="control mt-1 font-normal" value={route.subject ?? ""} onChange={(e) => change("subject", e.target.value)}>
            <option value="">Any subject</option>
            {SUBJECTS.map((item) => (
              <option key={item}>{item}</option>
            ))}
          </select>
        </label>
        <label className="font-semibold">
          Grade
          <select className="control mt-1 font-normal" value={route.grade ?? ""} onChange={(e) => change("grade", e.target.value)}>
            <option value="">Any grade</option>
            {GRADES.map((item) => (
              <option key={item} value={item}>
                {gradeLabel(item)}
              </option>
            ))}
          </select>
        </label>
        <label className="font-semibold">
          Lessons
          <select className="control mt-1 font-normal" value={route.mode ?? ""} onChange={(e) => change("mode", e.target.value)}>
            <option value="">Anywhere</option>
            <option value="IN_PERSON">In person</option>
            <option value="ONLINE">Online</option>
          </select>
        </label>
        <label className="font-semibold">
          Area
          <input className="control mt-1 font-normal" placeholder="Bole, CMC, Gerji" value={area} onChange={(e) => setArea(e.target.value)} />
        </label>
      </div>

      {active.length ? (
        <ul className="mt-4 flex flex-wrap gap-2" aria-label="Filters in use">
          {active.map(([key, label]) => (
            <li key={key}>
              <button
                type="button"
                className="inline-flex min-h-[2.5rem] items-center gap-2 rounded-turn bg-tint-strong px-3.5 font-semibold text-brand-ink"
                aria-label={`Remove filter ${label}`}
                onClick={() => {
                  if (key === "area") setArea("");
                  change(key, "");
                }}
              >
                {label} <span aria-hidden="true">✕</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {error ? <Failed message={error} onRetry={reload} /> : null}
      {loading && !data ? <Loading what="tutors" /> : null}
      {data ? (
        <div className={loading ? "opacity-60" : ""} aria-busy={loading}>
          <p className="pb-2 pt-6 text-muted" role="status">
            {plural(data.total, "tutor")}
            {filtered ? " match" + (data.total === 1 ? "es" : "") : ""}
          </p>
          {data.items.length > 0 ? (
            <ul className="grid gap-4 pt-2 sm:grid-cols-2 lg:grid-cols-3">
              {data.items.map((tutor) => (
                <TutorRow key={tutor.id} tutor={tutor} />
              ))}
            </ul>
          ) : (
            <Empty title={filtered ? "No tutor fits all of that yet" : "The first tutors are being checked now"}>
              <p>
                Not every tutor lists every area. Send us a request and our team will look for someone for you.
              </p>
              <div className="mt-5 flex flex-wrap gap-3">
                <a className="btn btn-primary" href={request}>
                  Request a tutor
                </a>
                {filtered ? (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => {
                      setArea("");
                      setPage(1);
                      replaceRoute({ screen: "tutors" });
                    }}
                  >
                    Clear filters
                  </button>
                ) : null}
              </div>
            </Empty>
          )}
          <Pager page={data.page} pages={data.pages} onPage={setPage} />
        </div>
      ) : null}
    </div>
  );
}
