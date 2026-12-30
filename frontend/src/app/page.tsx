"use client";

import React from "react";
import { TopNavShell } from "@/components/TopNavShell";
import { AnalyzeHub } from "@/components/hubs/AnalyzeHub";
import { DiscoverHub } from "@/components/hubs/DiscoverHub";
import { LibraryWriteHub } from "@/components/hubs/LibraryWriteHub";
import { SynthesizeHub } from "@/components/hubs/SynthesizeHub";
import { useWorkspace } from "@/context/WorkspaceContext";

export default function HomePage() {
  const { activePillar } = useWorkspace();

  return (
    <TopNavShell>
      <div className={activePillar === "discover" ? "block" : "hidden"}>
        <DiscoverHub />
      </div>
      <div className={activePillar === "synthesize" ? "block" : "hidden"}>
        <SynthesizeHub />
      </div>
      <div className={activePillar === "analyze" ? "block" : "hidden"}>
        <AnalyzeHub />
      </div>
      <div className={activePillar === "library" ? "block" : "hidden"}>
        <LibraryWriteHub />
      </div>
    </TopNavShell>
  );
}
