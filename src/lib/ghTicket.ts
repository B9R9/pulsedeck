import { useEffect, useState } from "react";
import { api } from "./api";
import type { GhBranchGroup, GhBranchRow, GhOverview, GhPrGroup, GhPrRow } from "./api";

export const PR_GROUP_LABEL: Record<GhPrGroup, string> = {
  ready: "Prête à relire",
  changesRequested: "Changements demandés",
  ciFailed: "CI en échec",
  approved: "Approuvée",
  draft: "Brouillon",
};

export const BRANCH_GROUP_LABEL: Record<GhBranchGroup, string> = {
  active: "Active",
  merged: "Mergée",
  stale: "Inactive",
  archived: "Archivée",
  protected: "Protégée",
};

const cache = new Map<string, GhOverview>();

/** Charge l'aperçu GitHub (branches et PRs) pour un dépôt, sans bloquer si indisponible. */
export function useGhOverview(repo: string | undefined): GhOverview | null {
  const key = repo?.trim() ?? "";
  const [ov, setOv] = useState<GhOverview | null>(() => (key ? cache.get(key) ?? null : null));

  useEffect(() => {
    if (!key) {
      setOv(null);
      return;
    }
    let cancelled = false;
    const load = () => {
      api
        .ghOverview(key)
        .then((res) => {
          cache.set(key, res);
          if (!cancelled) setOv(res);
        })
        .catch(() => {
          // Dépôt non GitHub ou CLI gh indisponible : on reste silencieux.
        });
    };
    load();
    const id = setInterval(load, 60_000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [key]);

  return ov;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Associe un ticket à sa branche et sa PR éventuelles par correspondance exacte de l'ID. */
export function matchTicketGit(
  ticketId: string,
  ov: GhOverview | null,
): { branch: GhBranchRow | null; pr: GhPrRow | null } {
  if (!ov || !ticketId) return { branch: null, pr: null };
  const re = new RegExp(`(^|[^a-z0-9])${escapeRegExp(ticketId)}([^a-z0-9]|$)`, "i");
  const branch = ov.branches.find((b) => re.test(b.name)) ?? null;
  const pr = ov.prs.find((p) => (branch && p.headRef === branch.name) || re.test(p.headRef) || re.test(p.title)) ?? null;
  return { branch, pr };
}
