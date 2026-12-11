import type { ReactNode } from "react";

type NoticeProps = {
  kind?: "info" | "error" | "ok";
  title?: string;
  children: ReactNode;
};

export function Notice({ kind = "info", title, children }: NoticeProps) {
  return (
    <div className={`notice ${kind}`} role={kind === "error" ? "alert" : undefined}>
      {title ? <strong>{title}</strong> : null}
      <div>{children}</div>
    </div>
  );
}
