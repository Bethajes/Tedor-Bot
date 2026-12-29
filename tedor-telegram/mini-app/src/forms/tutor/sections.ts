/**
 * The 26 questions, grouped into pages.
 *
 * Asking one question per screen suits a chat; on a page it meant 26 taps of
 * Next. `stepIndex` still counts questions, so drafts saved by the old form,
 * and links to a single missing answer, open on the right page.
 */

import { TUTOR_STEPS, stepIndexFor, type TutorStep } from "./steps";

export interface Section {
  title: string;
  intro?: string;
  fields: string[];
}

/** Asked here and not in the bot, which works it out from the areas. */
export const TEACHING_MODE: TutorStep = {
  field: "teaching_mode",
  label: "How do you want to teach?",
  kind: "choice",
  options: [
    { value: "IN_PERSON", label: "In person" },
    { value: "ONLINE", label: "Online" },
    { value: "BOTH", label: "Both" },
  ],
};

export const SECTIONS: Section[] = [
  { title: "About you", fields: ["full_name", "gender", "age", "phone", "current_address"] },
  {
    title: "Your teaching",
    intro: "This decides which families and jobs we match you with.",
    fields: ["locations", "grades", "subjects", "english_proficiency"],
  },
  {
    title: "Education",
    fields: ["education_level", "university", "department", "university_year", "cgpa"],
  },
  {
    title: "Exam results",
    intro: "School averages are optional, but they raise your ranking for school-age students.",
    fields: [
      "entrance_exam_max_score", "entrance_exam_score", "entrance_exam_year", "academic_stream",
      "grade8_exam_average", "grade9_average", "grade10_average", "grade11_average", "grade12_average",
    ],
  },
  {
    title: "Experience",
    intro: "New to tutoring? Leave this empty and continue.",
    fields: ["teaching_experience_years", "teaching_experience_description"],
  },
  { title: "Documents", intro: "Only our team sees these.", fields: ["documents"] },
];

export const REVIEW_TITLE = "Check and send";

/** The page holding a question. Past the last question is the review page. */
export function sectionAt(stepIndex: number): number {
  const field = TUTOR_STEPS[stepIndex]?.field;
  const index = SECTIONS.findIndex((section) => field !== undefined && section.fields.includes(field));
  return index === -1 ? SECTIONS.length : index;
}

/** The first question of a page. */
export function firstStepOf(section: number): number {
  const field = SECTIONS[section]?.fields[0];
  return field ? stepIndexFor(field) : TUTOR_STEPS.length;
}

/** The questions a page shows, given the answers so far. */
export function questionsIn(section: number, values: Record<string, unknown>): TutorStep[] {
  const steps = (SECTIONS[section]?.fields ?? []).map((field) => TUTOR_STEPS[stepIndexFor(field)]);
  if (section !== 1) return steps;
  const online = values.teaching_mode === "ONLINE";
  return [TEACHING_MODE, ...steps.filter((step) => !(online && step.field === "locations"))];
}

/** Mirrors `profile_completion_service.required_documents_for`. */
export function requiredDocuments(educationLevel: unknown): string[] {
  const always = ["UNIVERSITY_TRANSCRIPT", "UNIVERSITY_ENTRANCE_RESULT"];
  const extra: Record<string, string[]> = {
    UNIVERSITY_STUDENT: ["CURRENT_UNIVERSITY_DOCUMENT"],
    UNIVERSITY_GRADUATE: ["BACHELORS_DEGREE"],
    MASTERS_STUDENT: ["CURRENT_UNIVERSITY_DOCUMENT", "MSC_DEGREE"],
    MASTERS_GRADUATE: ["MSC_DEGREE"],
    OTHER: ["OTHER_CERTIFICATE"],
  };
  return [...always, ...(extra[String(educationLevel ?? "")] ?? [])];
}
