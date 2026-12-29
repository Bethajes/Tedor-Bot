/** One verified tutor. */

import { Empty, Facts, Failed, Loading } from "../components/ui";
import { MODES, gradeLabel, plural } from "../lib/format";
import { useApi } from "../lib/useApi";
import { routeHash } from "./route";
import { Avatar, type TutorCard } from "./TutorsPage";

interface TutorDetail extends TutorCard {
  bio: string;
  experience: string;
  education_level: string | null;
  english: number | null;
}

const EDUCATION: Record<string, string> = {
  UNIVERSITY_STUDENT: "University student",
  UNIVERSITY_GRADUATE: "University graduate",
  MASTERS_STUDENT: "Master's student",
  MASTERS_GRADUATE: "Master's graduate",
};

export default function TutorPage({ id }: { id: string }) {
  const { data, error, status, reload } = useApi<TutorDetail>(`/public/tutors/${encodeURIComponent(id)}`);

  if (status === 404) {
    return (
      <div className="wrap py-12">
        <Empty title="This tutor is not available">
          <p>They may have paused teaching. Other tutors are listed with their subjects and areas.</p>
          <a className="btn btn-primary mt-5" href="#screen=tutors">
            See all tutors
          </a>
        </Empty>
      </div>
    );
  }
  if (error) return <div className="wrap"><Failed message={error} onRetry={reload} /></div>;
  if (!data) return <div className="wrap"><Loading what="this tutor" /></div>;

  return (
    <div className="wrap pt-8 sm:pt-12" data-testid="tutor-page">
      <a className="link" href="#screen=tutors">
        All tutors
      </a>
      <div className="mt-6 flex flex-wrap items-center gap-5">
        <Avatar name={data.name} large />
        <div className="min-w-0 flex-1">
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{data.name}</h1>
          <p className="mt-1 text-muted">Verified by Tedor. Reference {data.id}</p>
        </div>
        <a className="btn btn-flame w-full sm:w-auto" href={routeHash({ screen: "parent", ref: data.id })}>
          Request this tutor
        </a>
      </div>
      {data.bio ? <p className="mt-6 max-w-prose whitespace-pre-line text-lg">{data.bio}</p> : null}
      <div className="mt-8 max-w-3xl">
        <Facts
          rows={[
            ["Subjects", data.subjects.join(", ")],
            ["Grades", data.grades.map(gradeLabel).join(", ")],
            ["Lessons", MODES[data.mode] ?? data.mode],
            ["Areas", data.mode === "ONLINE" ? "" : data.areas.join(", ") || data.city],
            ["Teaching experience", data.experience_years ? plural(data.experience_years, "year") : ""],
            ["Has taught", data.experience],
            ["Education", EDUCATION[data.education_level ?? ""] ?? ""],
            ["University", [data.department, data.university].filter(Boolean).join(", ")],
            ["English", data.english ? `${data.english} out of 10, self-rated` : ""],
            ["Languages", data.languages.join(", ")],
          ]}
        />
      </div>
    </div>
  );
}
