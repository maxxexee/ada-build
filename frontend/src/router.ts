import { useEffect, useState } from "react";

/** Hash routes keep the dashboard a static app, no server rewrites needed. */

export type Route =
  | { name: "vaults" }
  | { name: "create" }
  | { name: "demo" }
  | { name: "vault"; address: string };

export function parseRoute(hash: string): Route {
  const path = hash.replace(/^#\/?/, "").replace(/\/$/, "");
  if (path === "new") return { name: "create" };
  if (path === "demo") return { name: "demo" };
  if (path.startsWith("vault/")) {
    return { name: "vault", address: decodeURIComponent(path.slice("vault/".length)) };
  }
  return { name: "vaults" };
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseRoute(window.location.hash));
  useEffect(() => {
    const onHash = () => setRoute(parseRoute(window.location.hash));
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  return route;
}

export function navigate(path: string): void {
  window.location.hash = path;
}
