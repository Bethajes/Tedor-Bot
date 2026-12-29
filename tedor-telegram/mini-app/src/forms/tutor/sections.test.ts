import { describe, expect, it } from "vitest";
import { SECTIONS, firstStepOf, questionsIn, requiredDocuments, sectionAt } from "./sections";
import { TUTOR_STEPS } from "./steps";

describe("tutor form pages", () => {
  it("ask every question exactly once", () => {
    expect(SECTIONS.flatMap((section) => section.fields).sort()).toEqual(TUTOR_STEPS.map((step) => step.field).sort());
  });

  it("place every step saved by the old one-question form", () => {
    TUTOR_STEPS.forEach((step, index) => expect(SECTIONS[sectionAt(index)].fields).toContain(step.field));
    expect(sectionAt(TUTOR_STEPS.length)).toBe(SECTIONS.length);
    SECTIONS.forEach((_, index) => expect(sectionAt(firstStepOf(index))).toBe(index));
  });

  it("hide areas from online tutors only", () => {
    const fields = (mode: string) => questionsIn(1, { teaching_mode: mode }).map((step) => step.field);
    expect(fields("ONLINE")).not.toContain("locations");
    expect(fields("BOTH")).toContain("locations");
  });

  it("ask for the documents job applications need", () => {
    expect(requiredDocuments("UNIVERSITY_STUDENT")).toContain("CURRENT_UNIVERSITY_DOCUMENT");
    expect(requiredDocuments("MASTERS_GRADUATE")).toContain("MSC_DEGREE");
  });
});
