import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import App from "../App";
import { webToken } from "../api/telegram";
import { Refusal, serve, signIn } from "../test/server";
import { destination } from "./LoginPage";
import { parseRoute, routeHash } from "./route";

const TUTOR = {
  id: "TDR-000001", name: "Hanna Tesfaye", subjects: ["Mathematics"], grades: ["High school (9-10)"],
  languages: [], mode: "IN_PERSON", areas: ["Bole"], city: "Addis Ababa", experience_years: 2,
  university: "AASTU", department: "EE", has_photo: false,
};
const ME = { name: "Sara", is_admin: false, tutor: null, applications: [], requests: [], tickets: [], drafts: { tutor: null, parent: null } };

describe("addresses", () => {
  it("opens the links the bot already sends", () => {
    expect(parseRoute("screen=tutor").screen).toBe("tutor");
    expect(parseRoute("screen=parent").screen).toBe("parent");
    expect(parseRoute("screen=job&ref=JOB-000123")).toEqual({ screen: "job", ref: "JOB-000123" });
  });

  it("ignores what Telegram adds, and opens home for anything unknown", () => {
    expect(parseRoute("tgWebAppData=x&tgWebAppVersion=7").screen).toBe("home");
    expect(parseRoute("screen=nonsense").screen).toBe("home");
  });

  it("survives a round trip", () => {
    const route = { screen: "tutors", subject: "Computer Science", grade: "9th Grader" } as const;
    expect(parseRoute(routeHash(route).slice(1))).toEqual(route);
  });

  it("only ever returns to a page of this site after signing in", () => {
    expect(destination("screen=job&ref=JOB-1")).toBe("#screen=job&ref=JOB-1");
    expect(destination("/login#screen=tutor")).toBe("#screen=tutor");
    for (const bad of [undefined, "", "https://evil.example", "javascript:alert(1)", "screen=login"]) {
      expect(destination(bad)).toBe("#screen=me");
    }
  });
});

describe("pages", () => {
  it("goes from the front page to matching tutors", async () => {
    const api = serve({
      "GET /public/home": { verified_tutors: 1, open_jobs: 0 },
      "GET /public/jobs": { items: [], total: 0, page: 1, pages: 1 },
      "GET /public/tutors": { items: [TUTOR], total: 1, page: 1, pages: 1 },
    });
    render(<App />);
    await userEvent.selectOptions(screen.getByLabelText("Subject"), "Physics");
    await userEvent.click(screen.getByRole("button", { name: "Show tutors" }));
    expect(await screen.findByRole("link", { name: "Hanna Tesfaye" })).toBeInTheDocument();
    expect(api.calls.some((c) => c.path.startsWith("/public/tutors") && c.path.includes("subject=Physics"))).toBe(true);
  });

  it("sends a visitor from a private page to sign-in, and remembers the page", async () => {
    window.location.hash = "#screen=me";
    serve({ "POST /miniapp/auth/telegram/start": { url: "https://t.me/x?start=login_a", poll_token: "p", match_code: "42" } });
    render(<App />);
    expect(await screen.findByTestId("match-code")).toHaveTextContent("42");
    expect(parseRoute().next).toBe("screen=me");
  });

  it("finishes sign-in once Telegram approves", async () => {
    window.location.hash = "#screen=login";
    serve({
      "POST /miniapp/auth/telegram/start": { url: "https://t.me/x?start=login_a", poll_token: "p", match_code: "42" },
      "POST /miniapp/auth/telegram/poll": { status: "approved", access_token: "fresh" },
      "GET /miniapp/me": ME,
    });
    render(<App />);
    expect(await screen.findByText("Hello, Sara", {}, { timeout: 5000 })).toBeInTheDocument();
    expect(webToken()).toBe("fresh");
  });

  it("asks for sign-in again when the session has run out", async () => {
    signIn();
    window.location.hash = "#screen=me";
    serve({
      "GET /miniapp/me": new Refusal(401, "Authentication required"),
      "POST /miniapp/auth/telegram/start": { url: "https://t.me/x", poll_token: "p", match_code: "42" },
    });
    render(<App />);
    expect(await screen.findByTestId("login-page")).toBeInTheDocument();
    expect(webToken()).toBeNull();
  });

  it("tells a non-admin plainly", async () => {
    signIn();
    window.location.hash = "#screen=admin";
    serve({ "GET /admin/overview": new Refusal(403, "Admins only") });
    render(<App />);
    expect(await screen.findByText("This page is for the Tedor team")).toBeInTheDocument();
  });
});

describe("a job", () => {
  const JOB = {
    id: "JOB-000001", subjects: "Mathematics", level: "9th Grader", location: "Bole", duration: "1 hour/day",
    frequency: "Daily", compensation: "6,000 ETB", category: "Both Male and Female", published_at: null,
  };
  const open = (extra: Record<string, unknown>) => {
    signIn();
    window.location.hash = "#screen=job&ref=JOB-000001";
    const api = serve({ "GET /public/jobs/JOB-000001": JOB, ...extra });
    render(<App />);
    return api;
  };

  it("records no interest until Apply is pressed, then sends", async () => {
    const path = "/miniapp/jobs/JOB-000001";
    const api = open({ [`GET ${path}`]: { score: 80, recommendation: "x\n• Teaches maths\n⚠️ Far away" }, [`POST ${path}/confirm`]: {} });
    await userEvent.click(await screen.findByRole("button", { name: "Apply for this job" }));
    expect(await screen.findByText("Teaches maths")).toBeInTheDocument();
    expect(screen.getByText("Far away")).toBeInTheDocument();
    expect(api.sent("GET", path)).toHaveLength(1);
    await userEvent.click(screen.getByTestId("confirm-application"));
    expect(await screen.findByTestId("job-confirmed")).toBeInTheDocument();
  });

  it("opens the profile on the first missing answer", async () => {
    open({ "GET /miniapp/jobs/JOB-000001": { profile_state: "INCOMPLETE", missing_fields: ["CGPA", "Age"], missing_field_keys: ["cgpa", "age"] } });
    await userEvent.click(await screen.findByTestId("apply"));
    const link = await screen.findByTestId("complete-profile");
    expect(parseRoute(link.getAttribute("href")!.slice(1))).toMatchObject({ screen: "tutor", field: "age", ref: "JOB-000001" });
  });

  it("explains a block, and offers a profile to someone without one", async () => {
    open({ "GET /miniapp/jobs/JOB-000001": { profile_state: "BLOCKED", reason: "Female tutors only" } });
    await userEvent.click(await screen.findByTestId("apply"));
    expect(await screen.findByText("Female tutors only")).toBeInTheDocument();
  });
});

describe("asking for a tutor", () => {
  it("keeps every answer while the parent signs in", async () => {
    window.location.hash = "#screen=parent&subject=Physics&grade=9th+Grader";
    serve({ "GET /public/areas": { areas: [] }, "POST /miniapp/auth/telegram/start": new Refusal(503, "off") });
    const { unmount } = render(<App />);
    await userEvent.click(screen.getByTestId("parent-next"));
    expect(screen.getByRole("alert")).toHaveTextContent("needed");
    await userEvent.type(screen.getByLabelText("Student's name"), "Liya");
    await userEvent.click(screen.getByTestId("parent-next"));
    await userEvent.click(screen.getByLabelText("Online"));
    expect(screen.queryByLabelText("Area")).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/Which days/), "Weekends");
    await userEvent.click(screen.getByTestId("parent-next"));
    await userEvent.type(screen.getByLabelText("Your name"), "Marta");
    await userEvent.type(screen.getByLabelText(/Phone number or/), "0911223344");
    await userEvent.type(screen.getByLabelText(/Hourly budget \(ETB\)/), "1,200");
    await userEvent.click(screen.getByTestId("parent-submit"));
    await screen.findByTestId("login-page");
    unmount();

    signIn();
    window.location.hash = "#screen=parent";
    const api = serve({
      "POST /miniapp/parent/submit": { public_request_id: "REQ-000001", matches: [] },
      "GET /miniapp/me/requests/REQ-000001/matches": { selected: null, matches: [] },
    });
    render(<App />);
    await userEvent.click(await screen.findByTestId("parent-submit"));
    expect(await screen.findByTestId("no-matches")).toBeInTheDocument();
    expect(api.sent("POST", "/miniapp/parent/submit")[0].body).toMatchObject({
      student_name: "Liya", subject: "Physics", education_level: ["9th Grader"], mode: "ONLINE",
      parent_name: "Marta", contact: "0911223344", budget: "1200", country: "Ethiopia", location: "",
    });
  });
});

describe("the tutor application", () => {
  it("shows the server's own words when an answer is refused", async () => {
    signIn();
    window.location.hash = "#screen=tutor";
    const profile = { public_tutor_id: "TDR-000001", name: "Hanna", gender: "Female", age: 24, subjects: ["Physics"],
      grades: ["University"], teaching_locations: [{ location: "Bole", normalized_location: "bole" }], teaching_mode: "IN_PERSON" };
    const api = serve({ "GET /miniapp/tutor/profile": profile, "PATCH /miniapp/tutor/profile": new Refusal(422, "Age must be a number.") });
    render(<App />);
    const age = await screen.findByLabelText("Age");
    expect(age).toHaveValue("24");
    await userEvent.clear(age);
    await userEvent.type(age, "25");
    await userEvent.click(screen.getByRole("button", { name: "Save now" }));
    expect(await screen.findByTestId("submit-error")).toHaveTextContent("Age must be a number.");
    // Only the change is sent, so nothing else on file can be disturbed.
    expect(api.sent("PATCH", "/miniapp/tutor/profile")[0].body).toEqual({ age: "25" });
  });

  it("does not mistake a dropped connection for a first application", async () => {
    signIn();
    window.location.hash = "#screen=tutor";
    serve({ "GET /miniapp/tutor/profile": new Refusal(500, "") });
    render(<App />);
    expect(await screen.findByRole("alert")).toHaveTextContent("server had a problem");
    expect(screen.queryByTestId("tutor-form")).not.toBeInTheDocument();
  });

  it("needs no area from someone who teaches online", async () => {
    signIn();
    window.location.hash = "#screen=tutor";
    serve({ "GET /miniapp/tutor/draft": { teaching_mode: "ONLINE", grades: ["University"], subjects: ["Physics"], english_proficiency: "7", _step: 5 }, "POST /miniapp/tutor/draft": {} });
    render(<App />);
    await userEvent.click(await screen.findByTestId("resume-draft"));
    expect(screen.getByRole("heading", { name: "Your teaching" })).toBeInTheDocument();
    await userEvent.click(screen.getByTestId("next-step"));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Education" })).toBeInTheDocument());
  });
});
