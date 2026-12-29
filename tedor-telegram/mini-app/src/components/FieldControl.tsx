/** One question of a form, drawn from its definition in `steps.ts`. */

import { Field } from "./ui";

export interface Question {
  field: string;
  label: string;
  kind: string;
  help?: string;
  optional?: boolean;
  options?: { value: string; label: string }[];
  /** Longest text accepted. */
  maximum?: number;
  /** Suggestions for a text answer; anything may still be typed. */
  suggestions?: string[];
}

const NUMERIC = ["int", "year", "cgpa", "average", "max_score", "exam_score", "float"];
const DECIMAL = ["cgpa", "average", "exam_score", "max_score", "float"];
/** Past this many single choices, a menu is easier than a wall of buttons. */
const MENU_FROM = 6;

export default function FieldControl({
  question,
  value,
  error,
  onChange,
}: {
  question: Question;
  value: unknown;
  error?: string | null;
  onChange: (value: unknown) => void;
}) {
  const { field, label, kind, help, optional, options = [] } = question;
  const testId = `input-${field}`;

  if (options.length && (kind === "multiselect" || options.length < MENU_FROM)) {
    const many = kind === "multiselect";
    const chosen = many ? ((value as string[] | undefined) ?? []) : [];
    const errorId = `${field}-error`;
    return (
      <fieldset aria-describedby={error ? errorId : undefined}>
        <legend className="font-semibold">
          {label}
          {optional ? <span className="font-normal text-muted"> (optional)</span> : null}
        </legend>
        {help ? <p className="mt-0.5 text-sm text-muted">{help}</p> : null}
        <div className="mt-2 flex flex-wrap gap-2">
          {options.map((option) => {
            const checked = many ? chosen.includes(option.value) : value === option.value;
            return (
              <label
                key={option.value}
                className="flex min-h-[2.75rem] cursor-pointer items-center gap-2 rounded border border-field px-3 py-2 has-[:checked]:border-action-dark has-[:checked]:bg-tint has-[:checked]:font-semibold"
              >
                <input
                  type={many ? "checkbox" : "radio"}
                  name={field}
                  value={option.value}
                  checked={checked}
                  className="h-4 w-4 accent-action-dark"
                  onChange={() =>
                    onChange(
                      !many
                        ? option.value
                        : checked
                          ? chosen.filter((item) => item !== option.value)
                          : [...chosen, option.value],
                    )
                  }
                />
                {option.label}
              </label>
            );
          })}
        </div>
        {error ? (
          <p id={errorId} className="mt-1.5 text-sm font-medium text-bad-ink" role="alert" data-testid={`error-${field}`}>
            {error}
          </p>
        ) : null}
      </fieldset>
    );
  }

  const text = (value as string | number | undefined) ?? "";
  return (
    <Field label={label} help={help} optional={optional} error={error}>
      {(props) => {
        const shared = {
          ...props,
          className: "control",
          "data-testid": testId,
          name: field,
          value: text,
          onChange: (event: { target: { value: string } }) => onChange(event.target.value),
        };
        if (options.length) {
          return (
            <select {...shared}>
              <option value="">Choose one</option>
              {options.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          );
        }
        if (kind === "longtext") return <textarea {...shared} rows={4} maxLength={question.maximum} />;
        return (
          <>
            <input
              {...shared}
              // Not type="number": it drops what it cannot parse, so a typo
              // looks like an empty answer, and scrolling changes the value.
              type={kind === "phone" ? "tel" : "text"}
              inputMode={DECIMAL.includes(kind) ? "decimal" : NUMERIC.includes(kind) ? "numeric" : undefined}
              autoComplete={kind === "phone" ? "tel" : field === "full_name" ? "name" : undefined}
              maxLength={question.maximum}
              list={question.suggestions ? `${field}-list` : undefined}
            />
            {question.suggestions ? (
              <datalist id={`${field}-list`}>
                {question.suggestions.map((item) => (
                  <option key={item} value={item} />
                ))}
              </datalist>
            ) : null}
          </>
        );
      }}
    </Field>
  );
}
