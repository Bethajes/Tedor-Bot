/** What applying involves, before anyone starts a long form. */

import { hasCredentials } from "../api/telegram";
import { PageHead } from "../components/ui";

export default function TeachPage() {
  return (
    <div className="wrap" data-testid="teach-page">
      <PageHead title="Teach with Tedor Tutors">
        One application puts you in front of families in your area and lets you apply for any open job.
      </PageHead>
      <div className="grid gap-10 md:grid-cols-2">
        <section>
          <h2 className="text-xl font-bold">Have these ready</h2>
          <ul className="mt-3 divide-y divide-rule border-y border-rule">
            {[
              "Your university transcript, as a photo or PDF",
              "Your university entrance exam result",
              "A current university document or your degree, depending on your level",
              "Your phone number and the areas you can travel to",
            ].map((item) => (
              <li key={item} className="py-3">
                {item}
              </li>
            ))}
          </ul>
        </section>
        <section>
          <h2 className="text-xl font-bold">What happens next</h2>
          <p className="mt-3 max-w-prose">
            The form takes about ten minutes. Your answers are saved as you go, so you can stop and come back on any device.
          </p>
          <p className="mt-3 max-w-prose">
            Our team checks your documents and tells you the result on Telegram. You must be 18 or older.
          </p>
          <div className="mt-6 flex flex-wrap items-center gap-5">
            <a className="btn btn-flame" href="#screen=tutor">
              {hasCredentials() ? "Open my application" : "Start my application"}
            </a>
            <a className="link" href="#screen=jobs">
              See open jobs first
            </a>
          </div>
        </section>
      </div>
    </div>
  );
}
