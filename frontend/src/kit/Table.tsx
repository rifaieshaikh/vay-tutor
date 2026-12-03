import { ReactNode, TableHTMLAttributes } from "react";

export function Table({
  caption,
  children,
  className = "people-table",
  ...rest
}: { caption?: string; children: ReactNode; className?: string } & TableHTMLAttributes<HTMLTableElement>) {
  return (
    <div className="table-wrap">
      <table className={className} {...rest}>
        {caption ? <caption className="sr-only">{caption}</caption> : null}
        {children}
      </table>
    </div>
  );
}
