/** How stored values read to a person. */

export const MODES: Record<string, string> = {
  ONLINE: "Online",
  IN_PERSON: "In person",
  BOTH: "In person or online",
};

export const SUBJECTS = [
  "Mathematics", "Physics", "Chemistry", "Biology", "English", "Amharic", "Geography",
  "History", "Economics", "Computer Science", "ICT", "Programming", "Accounting",
  "Business", "Creative Arts", "Music", "Sports", "French", "Arabic",
];

export const GRADES = [
  "KG", "1st Grader", "2nd Grader", "3rd Grader", "4th Grader", "5th Grader",
  "6th Grader", "7th Grader", "8th Grader", "9th Grader", "10th Grader",
  "11th Grader", "12th Grader", "University",
];

/** "9th Grader" is what the bot stores; "grade 9" is how people say it. */
export function gradeLabel(value: string): string {
  const match = /^(\d+)(?:st|nd|rd|th) Grader$/.exec(value);
  if (match) return `Grade ${match[1]}`;
  return value === "KG" ? "Kindergarten" : value;
}

export function gradeList(value: string): string {
  return value
    .split(/\s*[,\n]\s*/)
    .filter(Boolean)
    .map(gradeLabel)
    .join(", ");
}

const STATUS: Record<string, [string, Tone]> = {
  PENDING: ["Waiting for review", "wait"],
  DOCUMENTS_SUBMITTED: ["Documents sent", "wait"],
  UNDER_REVIEW: ["Under review", "wait"],
  VERIFIED: ["Verified", "good"],
  REJECTED: ["Not approved", "bad"],
  SUSPENDED: ["Suspended", "bad"],
  NEW: ["New", "wait"],
  MATCHED: ["Tutor chosen", "good"],
  CONTACTED: ["In contact", "good"],
  CLOSED: ["Closed", "plain"],
  DRAFT: ["Draft", "plain"],
  PUBLISHED: ["Open", "good"],
  STARTED: ["Not sent yet", "plain"],
  PROFILE_INCOMPLETE: ["Profile unfinished", "wait"],
  READY_TO_SUBMIT: ["Ready to send", "wait"],
  SUBMITTED: ["Sent", "good"],
  SHORTLISTED: ["Shortlisted", "good"],
  WITHDRAWN: ["Withdrawn", "plain"],
  OPEN: ["Waiting for a reply", "wait"],
  ANSWERED: ["Answered in Telegram", "good"],
};

export type Tone = "good" | "wait" | "bad" | "plain";

export function statusOf(value: string): [string, Tone] {
  return STATUS[value] ?? [value.replace(/_/g, " ").toLowerCase(), "plain"];
}

export function shortDate(iso: string | null | undefined): string {
  if (!iso) return "";
  // SQLite returns times without a zone; they are UTC.
  const date = new Date(/Z|[+-]\d\d:\d\d$/.test(iso) ? iso : `${iso}Z`);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}
