import { usePaseo } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useEffect, useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { Btn, OverlayModal, Select, type Ui } from "./bits";
import { useWorkbench } from "./context";
import { t } from "./i18n";
import type { Issue } from "./model";
import { agentBelongsToWorkspace, selectMainAgent } from "./paseo-selection";

export function buildIssuePrompt(issue: Issue, note: string): string {
  const parts: string[] = [];
  parts.push(`${t("PaseoPanel.105")} ${issue.identifier}: ${issue.title}`);
  const meta: string[] = [];
  if (issue.status) meta.push(`${t("PaseoPanel.113")} ${issue.status}`);
  if (issue.priority && issue.priority !== "none") meta.push(`${t("PaseoPanel.114")} ${issue.priority}`);
  if (meta.length) parts.push(`${t("PaseoPanel.107")} ${meta.join(", ")}`);
  parts.push("", t("PaseoPanel.106"), t("PaseoPanel.119"), "<<<MULTICA_CONTENT", issue.description?.trim() || "-", "MULTICA_CONTENT>>>");
  const trimmed = note.trim();
  if (trimmed) parts.push("", t("PaseoPanel.108"), trimmed);
  return parts.join("\n");
}

export type WorkspaceAgent = {
  id: string;
  provider: string;
  model: string | null;
  providerUnavailable: boolean;
  title: string | null;
  createdAt: string;
  parentAgentId?: string | null;
};

export type PaseoClient = ReturnType<typeof usePaseo>;

export async function loadWorkspaceAgents(paseo: PaseoClient, workspaceId: string): Promise<WorkspaceAgent[]> {
  const agents: WorkspaceAgent[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  // Follow page cursors so workspaces with more than one page of agents still
  // expose the main/existing sessions in the picker.
  for (let page = 0; page < 10; page++) {
    const result = await paseo.agents.list({
      filter: { includeArchived: false, includeBackground: false },
      scope: "active",
      page: { limit: 100, ...(cursor ? { cursor } : {}) },
    });
    for (const entry of result.entries) {
      const agent = entry.agent;
      // Require an explicit match: an unbound session must never be treated as
      // belonging to whichever workspace happens to be open.
      if (!agentBelongsToWorkspace(workspaceId, agent.workspaceId) || seen.has(agent.id)) continue;
      seen.add(agent.id);
      agents.push({
        id: agent.id,
        provider: agent.provider,
        model: agent.model ?? null,
        providerUnavailable:
          (agent as unknown as { providerUnavailable?: boolean }).providerUnavailable === true,
        title: agent.title ?? null,
        createdAt: agent.createdAt,
        parentAgentId:
          typeof (agent as { labels?: Record<string, string> }).labels?.["paseo.parent-agent-id"] === "string"
            ? (agent as { labels?: Record<string, string> }).labels!["paseo.parent-agent-id"]
            : null,
      });
    }
    const pageInfo = result.pageInfo as { hasMore?: boolean; nextCursor?: string | null } | undefined;
    if (!pageInfo?.hasMore || !pageInfo.nextCursor) break;
    cursor = pageInfo.nextCursor;
  }
  return agents.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
}

/** Paseo expects `config.provider` in "provider/model" format. */
function providerModelSpec(provider: string, model: string): string {
  return model.startsWith(`${provider}/`) ? model : `${provider}/${model}`;
}

/** Paseo expects `config.provider` in "provider/model" format. */
async function resolveProviderModelSpec(paseo: PaseoClient, agents: WorkspaceAgent[]): Promise<string> {
  const fromAgent = agents.find((agent) => Boolean(agent.model) && !agent.providerUnavailable);
  if (fromAgent?.model) return providerModelSpec(fromAgent.provider, fromAgent.model);
  try {
    const snapshot = await paseo.providers.snapshot();
    const entries = ((snapshot as { entries?: Array<{
      provider?: string;
      enabled?: boolean;
      status?: string;
      models?: Array<{ id?: string; isDefault?: boolean; isSelectable?: boolean }>;
    }> }).entries ?? []);
    for (const entry of entries) {
      if (!entry.provider || entry.enabled === false || entry.status !== "ready") continue;
      const models = (entry.models ?? []).filter((model) => model.id && model.isSelectable !== false);
      const chosen = models.find((model) => model.isDefault) ?? models[0];
      if (chosen?.id) return providerModelSpec(entry.provider, chosen.id);
    }
  } catch {
    // fall through to the error below
  }
  throw new Error(t("PaseoPanel.52"));
}

async function sendPromptToMain(opts: {
  paseo: PaseoClient;
  workspaceId: string;
  parentAgentId?: string | null;
  issue: Issue;
  prompt: string;
}): Promise<{ agentId: string; title: string | null }> {
  const agents = await loadWorkspaceAgents(opts.paseo, opts.workspaceId);
  if (agents.length === 0) {
    throw new Error(t("PaseoPanel.51"));
  }
  const main = selectMainAgent(agents, opts.parentAgentId);
  if (!main) {
    // Never guess the main agent: without a verified parent session the task
    // and comment content could go to an unrelated conversation.
    throw new Error(t("PaseoPanel.104"));
  }
  const handle = opts.paseo.agents.ref(main.id);
  await handle.send(opts.prompt, { activeTurnBehavior: "steer" });
  try {
    if (typeof handle.setMetadata === "function") {
      await handle.setMetadata({ "multica.issue": opts.issue.identifier });
    }
  } catch {
    // metadata is best-effort; the prompt already carries the full issue
  }
  return { agentId: main.id, title: main.title };
}

export type PaseoDispatchTarget = "main" | "new" | (string & {});

/**
 * Dispatch an issue prompt to Paseo: the main agent, a brand-new session in the same
 * workspace, or an existing agent/session id.
 */
export async function dispatchIssueToPaseo(opts: {
  paseo: PaseoClient;
  workspaceId: string;
  parentAgentId?: string | null;
  issue: Issue;
  prompt: string;
  target: PaseoDispatchTarget;
  title?: string;
}): Promise<{ kind: "main" | "new" | "agent"; agentId: string; title: string | null }> {
  if (opts.target === "main") {
    const result = await sendPromptToMain({
      paseo: opts.paseo,
      workspaceId: opts.workspaceId,
      parentAgentId: opts.parentAgentId,
      issue: opts.issue,
      prompt: opts.prompt,
    });
    return { kind: "main", agentId: result.agentId, title: result.title };
  }
  if (opts.target === "new") {
    const agents = await loadWorkspaceAgents(opts.paseo, opts.workspaceId);
    const providerSpec = await resolveProviderModelSpec(opts.paseo, agents);
    const handle = await opts.paseo.workspaces.ref(opts.workspaceId).agents.create({
      config: { provider: providerSpec },
      prompt: opts.prompt,
      title: opts.title ?? `${opts.issue.identifier} · ${opts.issue.title}`.slice(0, 120),
      metadata: { "multica.issue": opts.issue.identifier },
    });
    return { kind: "new", agentId: handle.id, title: opts.title ?? opts.issue.title };
  }
  const agentId = opts.target;
  const agents = await loadWorkspaceAgents(opts.paseo, opts.workspaceId);
  const found = agents.find((agent) => agent.id === agentId);
  if (!found) throw new Error(t("PaseoPanel.78"));
  const handle = opts.paseo.agents.ref(agentId);
  await handle.send(opts.prompt, { activeTurnBehavior: "steer" });
  try {
    if (typeof handle.setMetadata === "function") {
      await handle.setMetadata({ "multica.issue": opts.issue.identifier });
    }
  } catch {
    // metadata is best-effort
  }
  return { kind: "agent", agentId, title: found.title };
}

/** Forward a comment/reply posted in Multica to the main Paseo agent of the workspace. */
export async function relayCommentToMain(opts: {
  paseo: PaseoClient;
  workspaceId: string;
  parentAgentId?: string | null;
  issue: Issue;
  comment: string;
  parentComment?: { id: string; content: string } | null;
}): Promise<{ agentId: string; title: string | null }> {
  const text = opts.comment.trim();
  if (!text) return { agentId: "", title: null };
  const parts: string[] = [];
  parts.push(`${t("PaseoPanel.105")} ${opts.issue.identifier}: ${opts.issue.title}`);
  const meta: string[] = [];
  if (opts.issue.status) meta.push(`${t("PaseoPanel.113")} ${opts.issue.status}`);
  if (opts.issue.priority && opts.issue.priority !== "none") meta.push(`${t("PaseoPanel.114")} ${opts.issue.priority}`);
  if (meta.length) parts.push(`${t("PaseoPanel.107")} ${meta.join(", ")}`);
  parts.push("", t("PaseoPanel.106"), t("PaseoPanel.119"), "<<<MULTICA_CONTENT", opts.issue.description?.trim() || "-", "MULTICA_CONTENT>>>");
  if (opts.parentComment) {
    parts.push(
      "",
      t("PaseoPanel.110"),
      text,
      "",
      t("PaseoPanel.111", { a: opts.parentComment.id }),
      t("PaseoPanel.119"),
      "<<<MULTICA_CONTENT",
      opts.parentComment.content.trim().slice(0, 4000),
      "MULTICA_CONTENT>>>",
    );
  } else {
    parts.push("", t("PaseoPanel.109"), text);
  }
  return sendPromptToMain({
    paseo: opts.paseo,
    workspaceId: opts.workspaceId,
    parentAgentId: opts.parentAgentId,
    issue: opts.issue,
    prompt: parts.join("\n"),
  });
}

export function PaseoIssueActions({ ui, issue }: { ui: Ui; issue: Issue }) {
  const { toast, hostWorkspaceId, hostParentAgentId, paseoMode } = useWorkbench();
  const paseo = usePaseo();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<"main" | "new" | "existing" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sessions, setSessions] = useState<WorkspaceAgent[]>([]);
  const [sessionId, setSessionId] = useState("");

  const workspaceId = hostWorkspaceId ?? "";

  useEffect(() => {
    if (!open || !workspaceId) return;
    let alive = true;
    void loadWorkspaceAgents(paseo, workspaceId)
      .then((agents) => {
        if (!alive) return;
        setSessions(agents);
        setSessionId((current) => (agents.some((agent) => agent.id === current) ? current : ""));
      })
      .catch(() => {
        if (alive) setSessions([]);
      });
    return () => {
      alive = false;
    };
  }, [open, paseo, workspaceId]);

  if (!paseoMode || !hostWorkspaceId) return null;

  const sendToMain = async (prompt: string) => {
    await sendPromptToMain({ paseo, workspaceId, parentAgentId: hostParentAgentId, issue, prompt });
  };

  const openNewSession = async (prompt: string) => {
    const agents = await loadWorkspaceAgents(paseo, workspaceId);
    const providerSpec = await resolveProviderModelSpec(paseo, agents);
    await paseo.workspaces.ref(workspaceId).agents.create({
      config: { provider: providerSpec },
      prompt,
      title: `${issue.identifier} · ${issue.title}`.slice(0, 120),
      metadata: { "multica.issue": issue.identifier },
    });
  };

  const submit = async (action: "main" | "new" | "existing") => {
    if (busy) return;
    if (action === "existing" && !sessionId) {
      setError(t("PaseoPanel.47"));
      return;
    }
    setBusy(action);
    setError(null);
    const prompt = buildIssuePrompt(issue, note);
    try {
      if (action === "existing") {
        await dispatchIssueToPaseo({
          paseo,
          workspaceId,
          parentAgentId: hostParentAgentId,
          issue,
          prompt,
          target: sessionId,
        });
      } else if (action === "main") await sendToMain(prompt);
      else await openNewSession(prompt);
      setOpen(false);
      setNote("");
      toast.show(
        action === "main"
          ? t("PaseoPanel.48")
          : action === "existing"
            ? t("PaseoPanel.49")
            : t("PaseoPanel.50"),
        { variant: "success" },
      );
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      setError(message);
      toast.error(message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("PaseoPanel.37")}
        onPress={() => setOpen(true)}
        style={({ pressed }) => [ui.s.iconBtn, pressed && ui.s.pressed]}
      >
        <Icon name="Send" size={16} color={ui.c.muted} />
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("PaseoPanel.38")}
        onPress={() => setOpen(true)}
        style={({ pressed }) => [ui.s.iconBtn, pressed && ui.s.pressed]}
      >
        <Icon name="MessageSquarePlus" size={16} color={ui.c.muted} />
      </Pressable>
      <OverlayModal
        ui={ui}
        open={open}
        onClose={() => {
          setOpen(false);
          setError(null);
          setNote("");
        }}
        title={`${issue.identifier} → Paseo`}
        icon={<Icon name="Send" size={16} color={ui.c.muted} />}
        maxWidth={540}
      >
        <View style={{ gap: 10, padding: 4 }}>
          <Text style={ui.s.muted} numberOfLines={2}>
            {issue.title}
          </Text>
          <Text style={ui.s.label}>{t("PaseoPanel.39")}</Text>
          <TextInput
            value={note}
            onChangeText={setNote}
            placeholder={t("PaseoPanel.40")}
            placeholderTextColor={ui.c.faint}
            multiline
            style={[ui.s.input, ui.s.inputMulti, { minHeight: 90 }]}
          />
          <Text style={ui.s.tiny}>{t("PaseoPanel.41")}</Text>
          {error ? <Text style={{ fontSize: 12, color: ui.c.danger }}>{error}</Text> : null}
          <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
            <Btn
              ui={ui}
              label={busy === "main" ? t("PaseoPanel.42") : t("PaseoPanel.43")}
              icon="Send"
              tone="primary"
              disabled={Boolean(busy)}
              onPress={() => void submit("main")}
            />
            <Btn
              ui={ui}
              label={busy === "new" ? t("PaseoPanel.11") : t("PaseoPanel.44")}
              icon="MessageSquarePlus"
              disabled={Boolean(busy)}
              onPress={() => void submit("new")}
            />
          </View>
          {sessions.length > 0 ? (
            <View style={{ gap: 6 }}>
              <Text style={ui.s.label}>{t("PaseoPanel.45")}</Text>
              <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Select
                    ui={ui}
                    value={sessionId}
                    onChange={setSessionId}
                    searchable={false}
                    options={sessions.map((agent) => ({
                      value: agent.id,
                      label: agent.title || `${agent.provider} · ${agent.id.slice(0, 8)}`,
                      icon: "Bot",
                    }))}
                  />
                </View>
                <Btn
                  ui={ui}
                  label={busy === "existing" ? t("PaseoPanel.42") : t("PaseoPanel.46")}
                  disabled={Boolean(busy) || !sessionId}
                  onPress={() => void submit("existing")}
                />
              </View>
            </View>
          ) : null}
        </View>
      </OverlayModal>
    </>
  );
}
