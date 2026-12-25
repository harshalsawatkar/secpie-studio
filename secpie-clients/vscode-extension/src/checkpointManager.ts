import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import type { CheckpointSummary, PendingFileEdit } from "./protocol";
import { canonicalJail, computeLineDiffStats } from "./workspaceTools";

export { computeLineDiffStats };

export const DIFF_SCHEME = "secpie-diff";

export class SecPieDiffProvider implements vscode.TextDocumentContentProvider {
  private readonly emitter = new vscode.EventEmitter<vscode.Uri>();
  public readonly onDidChange = this.emitter.event;
  private readonly docs = new Map<string, string>();

  public setContent(key: string, content: string): vscode.Uri {
    const uri = vscode.Uri.parse(`${DIFF_SCHEME}://preview/${encodeURIComponent(key)}`);
    this.docs.set(uri.toString(), content);
    this.emitter.fire(uri);
    return uri;
  }

  public provideTextDocumentContent(uri: vscode.Uri): string {
    return this.docs.get(uri.toString()) ?? "";
  }

  public dispose(): void {
    this.emitter.dispose();
  }
}

interface StoredCheckpoint {
  summary: CheckpointSummary;
  snapshots: Record<string, string | null>;
}

export class CheckpointManager {
  private readonly pending = new Map<string, PendingFileEdit>();
  private readonly checkpoints: StoredCheckpoint[] = [];

  constructor(private readonly diffProvider: SecPieDiffProvider) {}

  public recordProposedEdit(
    root: string,
    relPath: string,
    originalContent: string,
    proposedContent: string,
  ): PendingFileEdit {
    const norm = relPath.replace(/\\/g, "/");
    const full = canonicalJail(root, norm);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, proposedContent, "utf8");
    const prior = this.pending.get(norm);
    const baseline = prior && prior.status === "pending" ? prior.originalContent : originalContent;
    const stats = computeLineDiffStats(baseline, proposedContent);
    const entry: PendingFileEdit = {
      relPath: norm,
      additions: stats.additions,
      deletions: stats.deletions,
      originalContent: baseline,
      proposedContent,
      status: "pending",
    };
    this.pending.set(norm, entry);
    return entry;
  }

  public listPendingEdits(): PendingFileEdit[] {
    return Array.from(this.pending.values()).map((e) => ({ ...e }));
  }

  public listCheckpoints(): CheckpointSummary[] {
    return this.checkpoints.map((c) => ({ ...c.summary }));
  }

  public createCheckpoint(label: string, messageId: string, snapshots: Record<string, string | null>): CheckpointSummary {
    const id = `cp-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const summary: CheckpointSummary = {
      id,
      label: label.slice(0, 80),
      timestamp: new Date().toISOString(),
      messageId,
      filesChanged: Object.keys(snapshots),
    };
    this.checkpoints.push({ summary, snapshots });
    return { ...summary };
  }

  public async openDiff(root: string, relPath: string): Promise<PendingFileEdit | null> {
    const norm = relPath.replace(/\\/g, "/");
    const edit = this.pending.get(norm);
    if (!edit) return null;
    const origUri = this.diffProvider.setContent(`orig/${norm}`, edit.originalContent);
    const absUri = vscode.Uri.file(canonicalJail(root, norm));
    await vscode.commands.executeCommand("vscode.diff", origUri, absUri, `SecPie Diff: ${norm}`);
    return { ...edit };
  }

  public keepFile(relPath: string): boolean {
    const norm = relPath.replace(/\\/g, "/");
    const edit = this.pending.get(norm);
    if (!edit) return false;
    this.pending.set(norm, { ...edit, status: "kept" });
    return true;
  }

  public revertFile(root: string, relPath: string): boolean {
    const norm = relPath.replace(/\\/g, "/");
    const edit = this.pending.get(norm);
    if (!edit) return false;
    const full = canonicalJail(root, norm);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, edit.originalContent, "utf8");
    this.pending.set(norm, { ...edit, status: "reverted" });
    return true;
  }

  public acceptAll(): number {
    let count = 0;
    for (const [k, e] of this.pending.entries()) {
      if (e.status === "pending") {
        this.pending.set(k, { ...e, status: "kept" });
        count += 1;
      }
    }
    return count;
  }

  public rejectAll(root: string): number {
    let count = 0;
    for (const [k, e] of this.pending.entries()) {
      if (e.status === "pending") {
        this.revertFile(root, k);
        count += 1;
      }
    }
    return count;
  }

  public rewindToCheckpoint(root: string, checkpointId: string, restoreFiles: boolean): CheckpointSummary | null {
    const idx = this.checkpoints.findIndex((c) => c.summary.id === checkpointId);
    if (idx < 0) return null;
    const target = this.checkpoints[idx];
    if (restoreFiles) {
      for (const [rel, content] of Object.entries(target.snapshots)) {
        const full = canonicalJail(root, rel);
        if (content === null) {
          if (fs.existsSync(full)) fs.unlinkSync(full);
        } else {
          fs.mkdirSync(path.dirname(full), { recursive: true });
          fs.writeFileSync(full, content, "utf8");
        }
        this.pending.delete(rel.replace(/\\/g, "/"));
      }
    }
    this.checkpoints.splice(idx + 1);
    return { ...target.summary };
  }

  public clearAll(): void {
    this.pending.clear();
    this.checkpoints.length = 0;
  }
}
