import { usePaseo } from "@getpaseo/plugin/client";
import { Icon, Modal } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { Btn, type Ui } from "./bits";
import { useWorkbench } from "./context";
import type { Issue } from "./model";

function buildIssuePrompt(issue: Issue, note: string): string {
  const parts: string[] = [];
  parts.push(`Задача Multica ${issue.identifier}: ${issue.title}`);
  const meta: string[] = [];
  if (issue.status) meta.push(`статус ${issue.status}`);
  if (issue.priority && issue.priority !== "none") meta.push(`приоритет ${issue.priority}`);
  if (meta.length) parts.push(`Контекст: ${meta.join(", ")}`);
  parts.push("", "Описание:", issue.description?.trim() || "(пусто)");
  const trimmed = note.trim();
  if (trimmed) parts.push("", "Комментарий от пользователя:", trimmed);
  parts.push(
    "",
    "Отметь работу в Multica через MCP-инструменты (update_issue/add_comment): переведи задачу в in_progress, по завершении добавь комментарий с результатом и переведи в in_review.",
  );
  return parts.join("\n");
}

type WorkspaceAgent = {
  id: string;
  provider: string;
  title: string | null;
  createdAt: string;
};

type PaseoClient = ReturnType<typeof usePaseo>;

async function loadWorkspaceAgents(paseo: PaseoClient, workspaceId: string): Promise<WorkspaceAgent[]> {
  const result = await paseo.agents.list({
    filter: { includeArchived: false, includeBackground: false },
    scope: "active",
    page: { limit: 100 },
  });
  return result.entries
    .map((entry) => entry.agent)
    .filter((agent) => agent.workspaceId === workspaceId)
    .map((agent) => ({
      id: agent.id,
      provider: agent.provider,
      title: agent.title ?? null,
      createdAt: agent.createdAt,
    }))
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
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
    throw new Error("В этом workspace Paseo нет активного агента — создайте новую сессию");
  }
  const main =
    (opts.parentAgentId ? agents.find((agent) => agent.id === opts.parentAgentId) : undefined) ?? agents[0]!;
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
  parts.push(`Задача Multica ${opts.issue.identifier}: ${opts.issue.title}`);
  const meta: string[] = [];
  if (opts.issue.status) meta.push(`статус ${opts.issue.status}`);
  if (opts.issue.priority && opts.issue.priority !== "none") meta.push(`приоритет ${opts.issue.priority}`);
  if (meta.length) parts.push(`Контекст: ${meta.join(", ")}`);
  parts.push("", "Описание:", opts.issue.description?.trim() || "(пусто)");
  if (opts.parentComment) {
    parts.push(
      "",
      "Новый ответ пользователя на комментарий в задаче:",
      text,
      "",
      `Отвечает на комментарий ${opts.parentComment.id}:`,
      opts.parentComment.content.trim().slice(0, 4000),
      "",
      `Ответь на этот комментарий в Multica через MCP add_comment (parent_comment_id: "${opts.parentComment.id}") и при необходимости обнови задачу через update_issue.`,
    );
  } else {
    parts.push(
      "",
      "Новый комментарий пользователя в задаче:",
      text,
      "",
      "Ответь на комментарий в Multica через MCP add_comment и при необходимости обнови задачу через update_issue.",
    );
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
  const { toast, hostWorkspaceId, hostParentAgentId } = useWorkbench();
  const paseo = usePaseo();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<"main" | "new" | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!hostWorkspaceId) return null;
  const workspaceId = hostWorkspaceId;

  const sendToMain = async (prompt: string) => {
    await sendPromptToMain({ paseo, workspaceId, parentAgentId: hostParentAgentId, issue, prompt });
  };

  const openNewSession = async (prompt: string) => {
    const agents = await loadWorkspaceAgents(paseo, workspaceId);
    const firstProvider = agents[0]?.provider;
    const available = firstProvider ? null : await paseo.providers.listAvailable();
    const resolvedProvider = firstProvider ?? available?.providers?.find((entry) => entry.available)?.provider;
    if (!resolvedProvider) {
      throw new Error("В Paseo нет доступного провайдера для новой сессии");
    }
    await paseo.workspaces.ref(workspaceId).agents.create({
      config: { provider: resolvedProvider },
      prompt,
      title: `${issue.identifier} · ${issue.title}`.slice(0, 120),
      metadata: { "multica.issue": issue.identifier },
    });
  };

  const submit = async (action: "main" | "new") => {
    if (busy) return;
    setBusy(action);
    setError(null);
    const prompt = buildIssuePrompt(issue, note);
    try {
      if (action === "main") await sendToMain(prompt);
      else await openNewSession(prompt);
      setOpen(false);
      setNote("");
      toast.show(action === "main" ? "Отправлено главному агенту" : "Создана новая сессия", {
        variant: "success",
      });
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
        accessibilityLabel="Отправить главному агенту Paseo"
        onPress={() => setOpen(true)}
        style={({ pressed }) => [ui.s.iconBtn, pressed && ui.s.pressed]}
      >
        <Icon name="Send" size={16} color={ui.c.muted} />
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Открыть новую сессию Paseo с задачей"
        onPress={() => setOpen(true)}
        style={({ pressed }) => [ui.s.iconBtn, pressed && ui.s.pressed]}
      >
        <Icon name="MessageSquarePlus" size={16} color={ui.c.muted} />
      </Pressable>
      <Modal
        title={`${issue.identifier} → Paseo`}
        icon={<Icon name="Send" size={16} color={ui.c.muted} />}
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setError(null);
        }}
      >
        <Modal.Content>
          <View style={{ gap: 10, padding: 4 }}>
            <Text style={ui.s.muted} numberOfLines={2}>
              {issue.title}
            </Text>
            <Text style={ui.s.label}>Комментарий / уточнение (необязательно)</Text>
            <TextInput
              value={note}
              onChangeText={setNote}
              placeholder="Что сделать или на что обратить внимание…"
              placeholderTextColor={ui.c.faint}
              multiline
              style={[ui.s.input, ui.s.inputMulti, { minHeight: 90 }]}
            />
            <Text style={ui.s.tiny}>
              Задача и её описание приложатся к сообщению автоматически.
            </Text>
            {error ? <Text style={{ fontSize: 12, color: ui.c.danger }}>{error}</Text> : null}
            <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
              <Btn
                ui={ui}
                label={busy === "main" ? "Отправляю…" : "Главному"}
                icon="Send"
                tone="primary"
                disabled={Boolean(busy)}
                onPress={() => void submit("main")}
              />
              <Btn
                ui={ui}
                label={busy === "new" ? "Создаю…" : "Новая сессия"}
                icon="MessageSquarePlus"
                disabled={Boolean(busy)}
                onPress={() => void submit("new")}
              />
            </View>
          </View>
        </Modal.Content>
      </Modal>
    </>
  );
}
