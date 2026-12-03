import {
  ChangeEventHandler,
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
  useMemo,
} from "react";
import { useId } from "react";
import { Choice, ChoiceOption, choiceOptionsFromChildren } from "./Choice";

type FieldShellProps = {
  label: string;
  error?: string;
  hint?: string;
  children: (ids: { fieldId: string; errorId?: string }) => ReactNode;
};

export function FieldShell({ label, error, hint, children }: FieldShellProps) {
  const fieldId = useId();
  const errorId = error ? `${fieldId}-error` : undefined;
  return (
    <label className={error ? "invalid" : undefined} htmlFor={fieldId}>
      {label}
      {children({ fieldId, errorId })}
      {hint && !error ? <span className="meta">{hint}</span> : null}
      {error ? (
        <span className="field-error" id={errorId} role="alert">
          {error}
        </span>
      ) : null}
    </label>
  );
}

type InputProps = {
  label: string;
  error?: string;
  hint?: string;
} & InputHTMLAttributes<HTMLInputElement>;

export function Field({ label, error, hint, ...input }: InputProps) {
  return (
    <FieldShell label={label} error={error} hint={hint}>
      {({ fieldId, errorId }) => (
        <input id={fieldId} aria-invalid={Boolean(error) || undefined} aria-describedby={errorId} {...input} />
      )}
    </FieldShell>
  );
}

type SelectProps = {
  label: string;
  error?: string;
  hint?: string;
  options?: ChoiceOption[];
  children?: ReactNode;
  compact?: boolean;
} & Omit<SelectHTMLAttributes<HTMLSelectElement>, "children">;

export function SelectField({
  label,
  error,
  hint,
  options,
  children,
  compact,
  value,
  defaultValue,
  onChange,
  disabled,
  name,
  id,
  "aria-label": ariaLabel,
}: SelectProps) {
  const resolved = useMemo(() => {
    if (options) return options;
    if (children) return choiceOptionsFromChildren(children);
    return [] as ChoiceOption[];
  }, [options, children]);
  const current = value != null ? String(value) : defaultValue != null ? String(defaultValue) : "";

  return (
    <FieldShell label={label} error={error} hint={hint}>
      {({ fieldId, errorId }) => (
        <Choice
          id={id || fieldId}
          name={name}
          value={current}
          disabled={disabled}
          invalid={Boolean(error)}
          compact={compact}
          aria-label={ariaLabel}
          aria-describedby={errorId}
          options={resolved}
          onChange={(next) => {
            if (!onChange) return;
            const event = {
              target: { value: next, name: name || "" },
              currentTarget: { value: next, name: name || "" },
            } as Parameters<ChangeEventHandler<HTMLSelectElement>>[0];
            onChange(event);
          }}
        />
      )}
    </FieldShell>
  );
}

type TextareaProps = {
  label: string;
  error?: string;
  hint?: string;
} & TextareaHTMLAttributes<HTMLTextAreaElement>;

export function TextareaField({ label, error, hint, ...textarea }: TextareaProps) {
  return (
    <FieldShell label={label} error={error} hint={hint}>
      {({ fieldId, errorId }) => (
        <textarea id={fieldId} aria-invalid={Boolean(error) || undefined} aria-describedby={errorId} {...textarea} />
      )}
    </FieldShell>
  );
}
