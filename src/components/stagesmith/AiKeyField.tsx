"use client";

import * as React from "react";
import { ExternalLink } from "lucide-react";
import { setAiKey } from "@/lib/ai/client";

/**
 * The bring-your-own Groq key row shared by the AI dialogs: collapsed to one
 * line when a key is set, expanded with the input + help text otherwise.
 * The key lives in this browser (localStorage) and is sent only with the
 * user's own requests (plan §9).
 */
export function AiKeyField({
  value,
  onChange,
  disabled,
  open,
  onToggle,
}: {
  value: string;
  onChange: (key: string) => void;
  disabled?: boolean;
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <div style={{ display: "grid", gap: 6 }}>
      <button
        type="button"
        onClick={onToggle}
        style={{ appearance: "none", background: "transparent", border: 0, padding: 0, cursor: "pointer", textAlign: "left", font: "500 11px var(--ss-fm)", color: value ? "var(--ss-mut)" : "var(--ss-warn, #ffc77a)" }}
      >
        {value ? (open ? "Groq API key ▾" : "Groq API key · set ▸") : "Groq API key · needed ▾"}
      </button>
      {open && (
        <>
          <input
            className="ss-input"
            type="password"
            value={value}
            disabled={disabled}
            autoComplete="off"
            placeholder="gsk_…"
            aria-label="Groq API key"
            onChange={(e) => onChange(e.target.value)}
            onBlur={() => setAiKey(value)}
            style={{ width: "100%" }}
          />
          <span style={{ color: "var(--ss-mut)", fontSize: 12 }}>
            Free at{" "}
            <a href="https://console.groq.com/keys" target="_blank" rel="noreferrer" style={{ color: "var(--ss-acc)", display: "inline-flex", alignItems: "center", gap: 3 }}>
              console.groq.com <ExternalLink size={11} />
            </a>
            . Stays in this browser and is sent only with your own requests. The free tier allows roughly one slide per minute and about two ten-slide decks per day.
          </span>
        </>
      )}
    </div>
  );
}
