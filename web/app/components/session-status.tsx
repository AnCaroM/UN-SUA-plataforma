"use client";
import { useEffect, useState } from "react";
import { Badge, Button } from "@/ui";

export default function SessionStatus() {
  const [session, setSession] = useState<{ mode: string; email: string | null } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/session", { cache: "no-store", signal: controller.signal })
      .then(async response => { if (response.ok) setSession(await response.json()); })
      .catch(() => {});
    return () => controller.abort();
  }, []);
  if (!session) return null;
  return <div className="flex min-w-0 flex-wrap items-center gap-2" aria-label="Sesión de acceso">
    {session.mode === "cloudflare" ? <><span className="max-w-52 truncate text-paragraph-xs text-text-sub-600" title={session.email ?? ""}>{session.email}</span><Button.Root variant="basic" size="small" asChild><a href="/cdn-cgi/access/logout" className="unsua-tactil">Cerrar sesión</a></Button.Root></> : <Badge.Root color="gray" size="small">Acceso local</Badge.Root>}
  </div>;
}
