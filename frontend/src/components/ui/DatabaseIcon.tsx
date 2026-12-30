"use client";

import React from "react";

export const SCHOLARLY_DATABASES = [
  { id: "openalex", label: "OpenAlex" },
  { id: "semanticscholar", label: "Semantic Scholar" },
  { id: "arxiv", label: "arXiv" },
  { id: "pubmed", label: "PubMed" },
  { id: "crossref", label: "Crossref" },
  { id: "europepmc", label: "Europe PMC" },
  { id: "doaj", label: "DOAJ" },
  { id: "openaire", label: "OpenAIRE" },
  { id: "hal", label: "HAL" },
] as const;

export function DatabaseIcon({ provider, className = "h-3.5 w-3.5 shrink-0" }: { provider: string; className?: string }) {
  const key = (provider || "").toLowerCase();

  switch (key) {
    case "openalex":
      // OpenAlex: crimson/coral open network rings & node
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <circle cx="12" cy="12" r="9.5" fill="#E11D48" fillOpacity="0.14" stroke="#E11D48" strokeWidth="1.8" />
          <circle cx="12" cy="7.5" r="2.1" fill="#E11D48" />
          <circle cx="8" cy="15" r="2.1" fill="#E11D48" />
          <circle cx="16" cy="15" r="2.1" fill="#E11D48" />
          <path d="M12 9.5L8.9 13.4M12 9.5L15.1 13.4M10 15H14" stroke="#E11D48" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      );

    case "semanticscholar":
      // Semantic Scholar: iconic blue & gold layered chevron/book pages
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path d="M4 6.5L11.5 9.5V19.5L4 16.5V6.5Z" fill="#1857B6" />
          <path d="M20 6.5L12.5 9.5V19.5L20 16.5V6.5Z" fill="#2563EB" />
          <path d="M6.5 4L12 6.2L17.5 4L12 8.2L6.5 4Z" fill="#F4A100" />
        </svg>
      );

    case "arxiv":
      // arXiv: Cornell/arXiv red crossed ribbon mark
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <rect x="2" y="2" width="20" height="20" rx="5" fill="#B31B1B" fillOpacity="0.13" />
          <path d="M6.5 6.5L17.5 17.5" stroke="#B31B1B" strokeWidth="2.8" strokeLinecap="round" />
          <path d="M17.5 6.5L6.5 17.5" stroke="#64748B" strokeWidth="2.4" strokeLinecap="round" />
          <circle cx="12" cy="12" r="2.2" fill="#B31B1B" />
        </svg>
      );

    case "pubmed":
      // PubMed / NCBI: medical blue shield + book/caduceus lines
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path d="M12 2.5L4.5 5.5V11.5C4.5 16.4 7.7 20.6 12 22C16.3 20.6 19.5 16.4 19.5 11.5V5.5L12 2.5Z" fill="#20558A" fillOpacity="0.16" stroke="#20558A" strokeWidth="1.7" />
          <path d="M12 6.5V17.5M8.5 10.5H15.5" stroke="#20558A" strokeWidth="2.2" strokeLinecap="round" />
        </svg>
      );

    case "crossref":
      // Crossref: iconic multi-color interlocking geometric prism
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path d="M4 7.5L12 3.5L20 7.5L12 11.5L4 7.5Z" fill="#EF4444" />
          <path d="M4 12.5L12 16.5V21L4 17V12.5Z" fill="#38BDF8" />
          <path d="M20 12.5L12 16.5V21L20 17V12.5Z" fill="#FACC15" />
          <path d="M4 7.5L12 11.5V16.5L4 12.5V7.5Z" fill="#334155" />
        </svg>
      );

    case "europepmc":
      // Europe PMC: EMBL-EBI green/teal life-science circle + helix/leaf
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <circle cx="12" cy="12" r="9.5" fill="#0D9488" fillOpacity="0.15" stroke="#0D9488" strokeWidth="1.7" />
          <path d="M7.5 15.5C9.5 9.5 14.5 14.5 16.5 8.5" stroke="#0D9488" strokeWidth="2" strokeLinecap="round" />
          <circle cx="8" cy="9" r="1.5" fill="#15803D" />
          <circle cx="16" cy="15" r="1.5" fill="#15803D" />
        </svg>
      );

    case "doaj":
      // DOAJ: open-access amber/orange unlocked emblem
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <circle cx="12" cy="14" r="6.5" fill="#EA580C" fillOpacity="0.16" stroke="#EA580C" strokeWidth="1.9" />
          <path d="M9.5 9V7C9.5 5.1 10.9 3.5 12.8 3.5C14.7 3.5 16 4.8 16 6.5" stroke="#EA580C" strokeWidth="1.9" strokeLinecap="round" />
          <circle cx="12" cy="14" r="2.2" fill="#EA580C" />
        </svg>
      );

    case "openaire":
      // OpenAIRE: sky-blue & indigo orbital research graph
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <ellipse cx="12" cy="12" rx="9.5" ry="5" transform="rotate(-25 12 12)" stroke="#0284C7" strokeWidth="1.7" />
          <ellipse cx="12" cy="12" rx="9.5" ry="5" transform="rotate(25 12 12)" stroke="#4F46E5" strokeWidth="1.7" />
          <circle cx="12" cy="12" r="2.5" fill="#0284C7" />
        </svg>
      );

    case "hal":
      // HAL Open Archive: navy & gold open-archive "H" badge
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <rect x="3" y="3" width="18" height="18" rx="4.5" fill="#1D4ED8" fillOpacity="0.14" stroke="#1D4ED8" strokeWidth="1.7" />
          <path d="M8 7.5V16.5M16 7.5V16.5M8 12H16" stroke="#1D4ED8" strokeWidth="2.2" strokeLinecap="round" />
          <circle cx="16" cy="7.5" r="1.8" fill="#F59E0B" />
        </svg>
      );

    default:
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <circle cx="12" cy="12" r="8" stroke="currentColor" strokeWidth="1.8" />
        </svg>
      );
  }
}
