"use client";

import React from "react";

function renderInline(text: string, onCitationClick?: (index: number) => void, depth = 0): React.ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|\[\d+(?:\s*,\s*\d+)*\]|https?:\/\/[^\s)]+)/g);
  return parts.map((part, i) => {
    if (/^https?:\/\/[^\s)]+$/.test(part)) {
      const cleanUrl = part.replace(/[.,;!?\]]+$/, "");
      const trailing = part.slice(cleanUrl.length);
      return (
        <React.Fragment key={i}>
          <a
            href={cleanUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="underline underline-offset-2 hover:opacity-80"
            style={{ color: "var(--accent-text)" }}
          >
            {cleanUrl}
          </a>
          {trailing}
        </React.Fragment>
      );
    }
    if (part.startsWith("**") && part.endsWith("**")) {
      return (
        <strong key={i} className="font-semibold" style={{ color: "var(--text-primary)" }}>
          {depth < 2 ? renderInline(part.slice(2, -2), onCitationClick, depth + 1) : part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
      return (
        <em key={i} className="italic">
          {depth < 2 ? renderInline(part.slice(1, -1), onCitationClick, depth + 1) : part.slice(1, -1)}
        </em>
      );
    }
    if (part.startsWith("`") && part.endsWith("`")) {
      return (
        <code key={i} className="rounded px-1 py-0.5 text-[0.9em] font-mono-code" style={{ backgroundColor: "var(--bg-subtle)" }}>
          {part.slice(1, -1)}
        </code>
      );
    }
    if (/^\[\d+(?:\s*,\s*\d+)*\]$/.test(part)) {
      const nums = part.slice(1, -1).split(",").map((s) => Number(s.trim())).filter((n) => !Number.isNaN(n));
      return (
        <React.Fragment key={i}>
          {nums.map((idx, nIdx) => (
            <button
              key={`${i}-${nIdx}`}
              type="button"
              onClick={() => onCitationClick?.(idx)}
              className={`mx-0.5 inline-block rounded px-1.5 py-0.5 text-[11px] font-mono-code font-semibold ${onCitationClick ? "cursor-pointer hover:opacity-80" : "cursor-default"}`}
              style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-text)" }}
            >
              [{idx}]
            </button>
          ))}
        </React.Fragment>
      );
    }
    return <React.Fragment key={i}>{part}</React.Fragment>;
  });
}

export function MarkdownText({
  content,
  className = "",
  onCitationClick,
}: {
  content: string;
  className?: string;
  onCitationClick?: (index: number) => void;
}) {
  const lines = content.split(/\r?\n/);

  return (
    <div className={`space-y-2 text-sm leading-relaxed ${className}`} style={{ color: "var(--text-secondary)" }}>
      {lines.map((raw, idx) => {
        const line = raw.trim();
        if (!line || line === "#" || line === "##" || line === "###") return <div key={idx} className="h-1" />;
        if (line.startsWith("### ")) {
          return (
            <h4 key={idx} className="pt-1 text-xs font-semibold uppercase tracking-wider" style={{ color: "var(--text-primary)" }}>
              {renderInline(line.slice(4), onCitationClick)}
            </h4>
          );
        }
        if (line.startsWith("## ")) {
          return (
            <h3 key={idx} className="pt-2 text-base font-semibold" style={{ color: "var(--text-primary)" }}>
              {renderInline(line.slice(3), onCitationClick)}
            </h3>
          );
        }
        if (line.startsWith("# ")) {
          return (
            <h2 key={idx} className="pt-2 text-xl font-semibold" style={{ color: "var(--text-primary)" }}>
              {renderInline(line.slice(2), onCitationClick)}
            </h2>
          );
        }
        if (line.startsWith("- ") || line.startsWith("* ")) {
          return (
            <div key={idx} className="flex items-start gap-2 pl-1">
              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: "var(--accent)" }} />
              <span>{renderInline(line.slice(2), onCitationClick)}</span>
            </div>
          );
        }
        return <p key={idx}>{renderInline(line, onCitationClick)}</p>;
      })}
    </div>
  );
}
