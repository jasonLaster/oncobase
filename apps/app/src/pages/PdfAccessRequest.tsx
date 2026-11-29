import { useState } from "react";

export function PdfAccessRequest({ path }: { path: string }) {
  const [state, setState] = useState<"idle" | "sending" | "sent" | "failed">("idle");

  async function requestAccess() {
    setState("sending");
    try {
      const response = await fetch("/api/wiki/pdf-access-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path }),
      });
      setState(response.ok ? "sent" : "failed");
    } catch {
      setState("failed");
    }
  }

  if (state === "sent") return <span role="status">Access request sent to the site admins.</span>;
  return <>
    <button type="button" className="pdf-viewer-action pdf-viewer-action-primary" disabled={state === "sending"} onClick={() => void requestAccess()}>
      {state === "sending" ? "Sending request…" : "Request access"}
    </button>
    {state === "failed" ? <span role="status">The request couldn’t be sent. Try again.</span> : null}
  </>;
}
