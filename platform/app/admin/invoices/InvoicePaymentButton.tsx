"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { ClientPaymentStatus } from "@/domain/job/pricing";

interface Props {
  invoiceId: string;
  targetStatus: ClientPaymentStatus;
  label: string;
  primary?: boolean;
}

export default function InvoicePaymentButton({
  invoiceId,
  targetStatus,
  label,
  primary = false,
}: Props) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function handleClick() {
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(`/api/v1/admin/invoices/${invoiceId}/payment`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ payment_status: targetStatus }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setErr(json.error?.message ?? "Could not update payment.");
        return;
      }
      router.refresh();
    } catch {
      setErr("Network error.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <span style={{ display: "inline-flex", flexDirection: "column", alignItems: "flex-end", gap: 3 }}>
      <button
        type="button"
        onClick={handleClick}
        disabled={busy}
        className={primary ? "btn-primary" : "ops-quick-btn"}
        style={{
          padding: primary ? "6px 12px" : "5px 10px",
          fontSize: 12,
          whiteSpace: "nowrap",
        }}
      >
        {busy ? "Saving…" : label}
      </button>
      {err && <span style={{ fontSize: 11, color: "#991b1b" }}>{err}</span>}
    </span>
  );
}
