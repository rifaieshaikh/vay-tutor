import { ButtonHTMLAttributes, ReactNode, Ref } from "react";
import { Link, LinkProps } from "react-router-dom";

export type ButtonVariant = "primary" | "secondary" | "quiet" | "destructive" | "text";

const VARIANT_CLASS: Record<ButtonVariant, string> = {
  primary: "button",
  secondary: "button secondary",
  quiet: "quiet",
  destructive: "button destructive",
  text: "text-button",
};

type Common = {
  variant?: ButtonVariant;
  pending?: boolean;
  pendingLabel?: string;
  children: ReactNode;
  className?: string;
};

type ButtonAsButton = Common & ButtonHTMLAttributes<HTMLButtonElement> & { to?: undefined; ref?: Ref<HTMLButtonElement> };
type ButtonAsLink = Common & Omit<LinkProps, "className" | "children"> & { to: string; disabled?: boolean };

export function Button(props: ButtonAsButton | ButtonAsLink) {
  const { variant = "primary", pending = false, pendingLabel, children, className = "", ...rest } = props;
  const classes = [VARIANT_CLASS[variant], className].filter(Boolean).join(" ");
  const label = pending && pendingLabel ? pendingLabel : children;
  if ("to" in props && props.to) {
    const { to, disabled, ...linkRest } = rest as ButtonAsLink;
    if (disabled || pending) {
      return (
        <span className={classes} aria-disabled="true">
          {label}
        </span>
      );
    }
    return (
      <Link className={classes} to={to} {...linkRest}>
        {label}
      </Link>
    );
  }
  const { type, disabled, ref, ...buttonRest } = rest as ButtonAsButton;
  return (
    <button
      {...buttonRest}
      ref={ref}
      type={type || "button"}
      className={classes}
      disabled={Boolean(disabled) || pending}
    >
      {label}
    </button>
  );
}
