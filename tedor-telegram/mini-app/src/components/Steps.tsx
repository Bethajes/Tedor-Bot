import { buzz } from "../lib/telegramUi";

/** Where someone is in a form. The bars climb, as the arrow in the logo does. */
export default function Steps({ titles, current }: { titles: string[]; current: number }) {
  return (
    <div className="flex items-end justify-between gap-6" data-testid="progress-bar">
      <p className="font-semibold text-muted">
        Step {current + 1} of {titles.length}
      </p>
      <div
        className="flex items-end gap-1"
        role="progressbar"
        aria-label={titles[current]}
        aria-valuemin={1}
        aria-valuenow={current + 1}
        aria-valuemax={titles.length}
      >
        {titles.map((title, index) => (
          <span
            key={title}
            style={{ height: `${0.5 + (index * 1.5) / Math.max(1, titles.length - 1)}rem` }}
            className={`w-5 rounded-bl-md sm:w-8 ${
              index < current ? "bg-brand" : index === current ? "bg-flame" : "bg-rule"
            }`}
          />
        ))}
      </div>
    </div>
  );
}

/** How far something with the team has got. */
export function Track({ stages, current }: { stages: string[]; current: number }) {
  return (
    <ol className="mt-3 grid max-w-md gap-1.5" style={{ gridTemplateColumns: `repeat(${stages.length}, 1fr)` }}>
      {stages.map((stage, index) => (
        <li key={stage} aria-current={index === current ? "step" : undefined} className="text-sm">
          {/* The last stage is an arrival, not something still under way. */}
          <span className={`mb-1 block h-1.5 ${index < current || current === stages.length - 1 ? "bg-brand" : index === current ? "bg-flame" : "bg-rule"}`} />
          <span className={index === current ? "font-semibold" : "text-muted"}>{stage}</span>
        </li>
      ))}
    </ol>
  );
}

/** Bring the first thing that needs fixing into view, and into focus. */
export function focusFirstError(root: HTMLElement | null): void {
  buzz("error");
  requestAnimationFrame(() => {
    const target = root?.querySelector<HTMLElement>('[aria-invalid="true"], [role="alert"]');
    target?.scrollIntoView?.({ block: "center" });
    if (target?.matches("input, select, textarea")) target.focus({ preventScroll: true });
  });
}
