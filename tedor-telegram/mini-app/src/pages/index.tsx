/** Which page the address asks for. */

import { lazy, Suspense } from "react";
import Shell from "../components/Shell";
import { Loading } from "../components/ui";
import JobScreen from "../forms/job/JobScreen";
import ParentForm from "../forms/parent/ParentForm";
import TutorForm from "../forms/tutor/TutorForm";
import AccountPage from "./AccountPage";
import HomePage from "./HomePage";
import JobsPage from "./JobsPage";
import LoginPage from "./LoginPage";
import SupportPage from "./SupportPage";
import TeachPage from "./TeachPage";
import TutorPage from "./TutorPage";
import TutorsPage from "./TutorsPage";
import { routeHash, useRoute, type Route, type Screen } from "./route";

export { navigate, parseRoute, routeHash, useRoute } from "./route";
export type { Route, Screen } from "./route";

// Admins only, so nobody else downloads it.
const AdminPage = lazy(() => import("./admin/AdminPage"));

const TITLES: Record<Screen, string> = {
  home: "Home",
  tutors: "Find a tutor",
  profile: "Tutor",
  jobs: "Tutoring jobs",
  job: "Job",
  teach: "Teach with us",
  tutor: "Tutor application",
  parent: "Request a tutor",
  login: "Sign in",
  me: "My account",
  support: "Contact us",
  admin: "Admin",
};

function Page({ route }: { route: Route }) {
  switch (route.screen) {
    case "tutors":
      return <TutorsPage route={route} />;
    case "profile":
      return <TutorPage id={route.ref ?? ""} />;
    case "jobs":
      return <JobsPage key={route.q} query={route.q} />;
    case "job":
      return <JobScreen key={route.ref} jobReference={route.ref ?? ""} />;
    case "teach":
      return <TeachPage />;
    case "tutor":
      return <TutorForm startField={route.field} jobReference={route.ref} />;
    case "parent":
      return (
        <ParentForm
          tutorId={route.ref}
          initial={{ subject: route.subject, education_level: route.grade ? [route.grade] : undefined }}
        />
      );
    case "login":
      return <LoginPage next={route.next} />;
    case "me":
      return <AccountPage />;
    case "support":
      return <SupportPage />;
    case "admin":
      return (
        <Suspense fallback={<div className="wrap"><Loading what="admin" /></div>}>
          <AdminPage route={route} />
        </Suspense>
      );
    default:
      return <HomePage />;
  }
}

export default function Router() {
  const route = useRoute();
  return (
    <Shell
      screen={route.screen}
      // Filters are the same page, so changing one must not jump to the top.
      routeKey={routeHash({ screen: route.screen, ref: route.ref, tab: route.tab })}
      title={TITLES[route.screen]}
    >
      <Page route={route} />
    </Shell>
  );
}
