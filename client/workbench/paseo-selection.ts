/** A session belongs to a Paseo workspace only when it explicitly names that workspace. */
export function agentBelongsToWorkspace(workspaceId: string, agentWorkspaceId: string | null | undefined): boolean {
  return Boolean(workspaceId) && agentWorkspaceId === workspaceId;
}

/** Never guess the main agent: it must be the verified parent session of this workspace. */
export function selectMainAgent<T extends { id: string }>(
  agents: T[],
  parentAgentId?: string | null,
): T | null {
  if (!parentAgentId) return null;
  return agents.find((agent) => agent.id === parentAgentId) ?? null;
}
