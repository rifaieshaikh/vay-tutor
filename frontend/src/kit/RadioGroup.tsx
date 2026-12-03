import { useId } from "react";

export type RadioOption = { value: string; label: string };

export function RadioGroup({
  legend,
  name,
  value,
  options,
  error,
  onChange,
}: {
  legend: string;
  name: string;
  value: string;
  options: RadioOption[];
  error?: string;
  onChange: (value: string) => void;
}) {
  const groupId = useId();
  const errorId = error ? `${groupId}-error` : undefined;
  return (
    <fieldset className={error ? "invalid" : undefined} aria-describedby={errorId}>
      <legend>{legend}</legend>
      <div className="radio-row" role="radiogroup" aria-label={legend}>
        {options.map((option) => (
          <label key={option.value} className="checkbox-row">
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={value === option.value}
              onChange={() => onChange(option.value)}
            />
            {option.label}
          </label>
        ))}
      </div>
      {error ? (
        <span className="field-error" id={errorId} role="alert">
          {error}
        </span>
      ) : null}
    </fieldset>
  );
}
