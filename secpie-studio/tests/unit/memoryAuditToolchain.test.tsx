import { fireEvent, render, screen } from "@testing-library/preact";
import { describe, expect, it, vi } from "vitest";
import { RightInspector } from "../../src/components/ide/RightInspector";
import { ToolchainSection } from "../../src/components/overlays/ToolchainSection";
import { AuditTab } from "../../src/components/tabs/AuditTab";
import { MemoryLoopTab } from "../../src/components/tabs/MemoryLoopTab";
import type {
  AuditAndProvenance,
  FixAttempt,
  MemoryEntry,
  ProfileSyncState,
  ToolStatus,
} from "../../src/lib/types";

const SAMPLE_MEMORIES: MemoryEntry[] = [
  {
    entry_id: "m-1",
    repo_id: "demo",
    agent_id: "backend-expert",
    kind: "VerifiedFix",
    tags: ["sql"],
    content: "Parameterize SQL queries with bound args.",
    confidence: 0.95,
    hits: 3,
    created_at: "2026-12-21T10:00:00Z",
    expires_at: null,
    encryptedAtRest: true,
    scrubbedBeforeWrite: true,
  },
  {
    entry_id: "m-2",
    repo_id: "demo",
    agent_id: "frontend-expert",
    kind: "Convention",
    tags: ["a11y"],
    content: "Keep Esc focus return on modals.",
    confidence: 0.9,
    hits: 1,
    created_at: "2026-12-21T11:00:00Z",
    expires_at: null,
    encryptedAtRest: true,
    scrubbedBeforeWrite: true,
  },
];

const SAMPLE_ATTEMPTS: FixAttempt[] = [
  {
    iteration: 1,
    maxIterations: 3,
    failingRules: ["SECPIE-OWASP-001"],
    memoryUsed: ["m-1"],
    proposedFile: "src/ledger.rs",
    status: "fixed",
    note: "Replaced format! SQL with bound parameter.",
    diffSummary: "- format!(\"SELECT ...\")\n+ sqlx::query(...)",
    decision: "pending",
  },
  {
    iteration: 2,
    maxIterations: 3,
    failingRules: ["SECPIE-SUP-001"],
    memoryUsed: [],
    proposedFile: "rules/opengrep/secpie-baseline.yml",
    status: "blocked_protected",
    note: "Anti-tamper guard blocked mutation inside rules/.",
    diffSummary: "Blocked protected path write",
    decision: "pending",
  },
];

const SAMPLE_AUDIT: AuditAndProvenance = {
  auditEvents: [
    {
      event_id: "evt-100",
      created_at: "2026-12-21T17:30:00Z",
      actor_user_id: "local-dev",
      sso_group: "community",
      agent_id: "backend-expert",
      model_profile_id: "local-rtx3080",
      prompt_sha256: "9f86d081884c7d659a2feaa0c55ad015",
      redacted_entities: { api_key: 2, pan: 1 },
      human_override_reason: null,
      ci_platform: null,
      pr_ref: null,
    },
  ],
  provenanceTags: [
    {
      tag_id: "tag-1",
      repo_id: "demo",
      commit_sha: null,
      pr_ref: null,
      file_path: "src/ledger.rs",
      line_ranges: [[2, 5]],
      agent_id: "backend-expert",
      model_profile_id: "local-rtx3080",
      rule_pack_version: "0.3.0",
      actor_user_id: "local-dev",
      created_at: "2026-12-21T17:31:00Z",
    },
  ],
};

describe("Memory, Audit & Optional Toolchain (TC-16 & TC-17)", () => {
  it("TC-16: disables blocked_protected actions, updates decisions, and renders SHA-256 audit digests", () => {
    render(<MemoryLoopTab memories={SAMPLE_MEMORIES} attempts={SAMPLE_ATTEMPTS} />);

    expect(screen.getAllByTestId("memory-entry-card")).toHaveLength(2);

    const filterSelect = screen.getByLabelText("Filter memory kind");
    fireEvent.change(filterSelect, { target: { value: "VerifiedFix" } });
    expect(screen.getAllByTestId("memory-entry-card")).toHaveLength(1);
    expect(screen.getByTestId("memory-entry-card")).toHaveTextContent("FieldCipher");

    const protectedApprove = screen.getByTestId("autofix-approve-btn-2");
    expect(protectedApprove).toBeDisabled();

    const rejectNormal = screen.getByTestId("autofix-reject-btn-1");
    expect(rejectNormal).toBeEnabled();
    fireEvent.click(rejectNormal);
    expect(screen.getByText("decision: rejected")).toBeInTheDocument();

    render(<AuditTab data={SAMPLE_AUDIT} />);
    const auditRow = screen.getByTestId("audit-event-row");
    expect(auditRow).toHaveTextContent("9f86d081884c7d65...");
    expect(auditRow).toHaveTextContent("api_key: 2");
    expect(screen.getByTestId("provenance-row")).toHaveTextContent("src/ledger.rs");
  });

  it("TC-17: renders optional missing tools with copyable winget install commands", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", {
      writable: true,
      configurable: true,
      value: { writeText },
    });
    const onAnnounce = vi.fn();

    const tools: ToolStatus[] = [
      { name: "opengrep", installed: false, detail: "optional" },
      { name: "gitleaks", installed: false, detail: "optional" },
      { name: "osv-scanner", installed: false, detail: "optional" },
      { name: "llama-server", installed: false, detail: "optional" },
    ];

    render(<ToolchainSection tools={tools} onRefresh={vi.fn()} onAnnounce={onAnnounce} />);

    expect(screen.getByTestId("tool-card-gitleaks")).toHaveTextContent("Optional");
    expect(screen.getByTestId("tool-card-gitleaks")).toHaveTextContent("winget install Gitleaks.Gitleaks");

    fireEvent.click(screen.getByTestId("tool-copy-cmd-gitleaks"));
    expect(writeText).toHaveBeenCalledWith("winget install Gitleaks.Gitleaks");

    const sync: ProfileSyncState = {
      activeProfile: "rtx3080",
      recommendedProfile: "rtx3080",
      source: "auto",
      inferenceMode: "gpu",
      highContext: false,
    };
    render(
      <RightInspector
        activeTab="evals"
        profileSync={sync}
        findings={[]}
        agents={[]}
        memories={[]}
        attempts={[]}
        auditData={null}
        evalResult={{
          kind: "fixtures_missing",
          status: "eval_fixtures_missing",
          message: "Golden eval fixtures are only included in source clones.",
        }}
        onChangeTab={vi.fn()}
        onSelectFinding={vi.fn()}
      />,
    );
    expect(screen.getByTestId("evals-missing-info-card")).toHaveTextContent(
      "Developer Evals Suite (Source Repository Only)",
    );
    expect(screen.queryByTestId("global-error-banner")).toBeNull();
  });
});
