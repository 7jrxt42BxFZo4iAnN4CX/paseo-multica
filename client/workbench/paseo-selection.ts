/** A session belongs to a Paseo workspace only when it explicitly names that workspace. */
export function agentBelongsToWorkspace(workspaceId: string, agentWorkspaceId: string | null | undefined): boolean {
  return Boolean(workspaceId) && agentWorkspaceId === workspaceId;
}

export interface MainAgentCandidate {
  id: string;
  /** `paseo.parent-agent-id` label: absent on the workspace root/main session. */
  parentAgentId?: string | null;
}

/**
 * Pick the verified main agent without guessing an arbitrary workspace session:
 * the host-provided parent session first, otherwise the single root session
 * (the one that has no `paseo.parent-agent-id` label). Ambiguous or missing
 * roots require an explicit session choice.
 */
export function selectMainAgent<T extends MainAgentCandidate>(
  agents: T[],
  parentAgentId?: string | null,
): T | null {
  if (parentAgentId) {
    const exact = agents.find((agent) => agent.id === parentAgentId);
    if (exact) return exact;
  }
  const roots = agents.filter((agent) => !agent.parentAgentId);
  return roots.length === 1 ? roots[0]! : null;
}
