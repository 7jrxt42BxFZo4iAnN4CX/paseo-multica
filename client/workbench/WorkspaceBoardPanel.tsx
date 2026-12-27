import type { PluginWorkspaceSnapshot } from "@getpaseo/plugin";
import type { PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { useWorkspace } from "@getpaseo/plugin/client";
import { Icon, Loading, Modal } from "@getpaseo/plugin/client/ui";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { asList, useApi, useQuery } from "./api";
import { Empty, ErrorNote, injectChrome, useUi } from "./bits";
import { WorkbenchProvider, useWorkbench, type PageKey } from "./context";
import { IssueDetailPage } from "./pages/IssueDetail";
import { IssuesPage } from "./pages/Issues";
import type { Project } from "./model";

/**
 * Workspace panel: the Multica board for the Paseo project this workspace belongs to.
 *
 * Mapping strategy (per workspace panel tab, persisted in tab.state):
 *   - "auto" (default): match the Paseo project display name / folder name against Multica project titles
 *   - "*": all issues of the connected Multica workspace
 *   - "<project id>": explicit Multica project chosen by the user
 * Switching to another chat/workspace mounts that workspace's panel with its own state, so each
 * project gets its own board automatically.
 */
const SCREEN_ID = "multica";
const PANEL_ID = "multica-board";

type ProjectChoice = "auto" | "all" | string;

function readChoice(state: unknown): ProjectChoice {
  if (state && typeof state === "object") {
    const project = (state as { project?: unknown }).project;
    if (typeof project === "string" && project.length > 0) return project;
  }
  return "auto";
}

function writeChoice(project: ProjectChoice): { project: string } {
  return { project };
}

function normalizeName(value: string | null | undefined): string {
  return (value ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

function baseName(path: string | null | undefined): string {
  if (!path) return "";
  const parts = path.replace(/\\/g, "/").replace(/\/+$/, "").split("/");
  return parts[parts.length - 1] ?? "";
}

function candidates(snapshot: PluginWorkspaceSnapshot | null): string[] {
  if (!snapshot) return [];
  const values = [
    snapshot.projectDisplayName,
    baseName(snapshot.projectRootPath),
    baseName(snapshot.directory),
    snapshot.name,
    snapshot.title ?? "",
  ];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const normalized = normalizeName(value);
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized);
      result.push(normalized);
    }
  }
  return result;
}

function matchProject(projects: Project[], names: string[]): Project | null {
  if (names.length === 0 || projects.length === 0) return null;
  for (const name of names) {
    const exact = projects.find((project) => normalizeName(project.title) === name);
    if (exact) return exact;
  }
  for (const name of names) {
    if (name.length < 4) continue;
    const partial = projects.filter((project) => {
      const title = normalizeName(project.title);
      return title.length >= 4 && (title.includes(name) || name.includes(title));
    });
    if (partial.length === 1) return partial[0];
  }
  return null;
}

type OpenScreenFn = (input: { screenId: string; params?: Record<string, string> }) => void;

export function MulticaBoardPanel(props: PluginWorkspacePanelProps) {
  const { theme, layout, workspaceId, tab } = props;
  const openScreen =
    (props as unknown as { openScreen?: OpenScreenFn }).openScreen ?? undefined;

  const snapshot = useWorkspace(workspaceId);
  const api = useApi();
  const projectsQuery = useQuery<Project[]>(
    api,
    "/api/projects",
    { query: { limit: 50 }, select: (data) => asList<Project>(data, "projects") },
    "panel:projects",
  );
  const projects = projectsQuery.data ?? [];
  const names = useMemo(() => candidates(snapshot), [snapshot]);

  const [choice, setChoice] = useState<ProjectChoice>(() => readChoice(tab.state));
  const [page, setPage] = useState<"issues" | "issue">("issues");
  const [issueId, setIssueId] = useState<string | null>(null);
  const [view, setView] = useState("all");
  const [notice, setNotice] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [creating, setCreating] = useState(false);

  // Paseo may reuse the panel component while switching workspaces: re-read this
  // workspace tab's saved project choice and drop transient detail state.
  useEffect(() => {
    setChoice(readChoice(tab.state));
    setPage("issues");
    setIssueId(null);
    setView("all");
    setNotice(null);
    setPickerOpen(false);
  }, [workspaceId, tab]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(timer);
  }, [notice]);

  const autoProject = useMemo(() => matchProject(projects, names), [projects, names]);
  const resolvedProject = useMemo(() => {
    if (choice === "auto") return autoProject;
    if (choice === "all") return null;
    return projects.find((project) => project.id === choice) ?? null;
  }, [choice, autoProject, projects]);
  const resolvedProjectId = resolvedProject?.id ?? null;

  const chooseProject = useCallback(
    (next: ProjectChoice) => {
      setChoice(next);
      tab.setState(writeChoice(next));
      setPickerOpen(false);
      setPage("issues");
      setIssueId(null);
    },
    [tab],
  );

  const workspaceProjectName = useMemo(() => {
    if (!snapshot) return "";
    return snapshot.projectDisplayName || baseName(snapshot.projectRootPath) || snapshot.name || "";
  }, [snapshot]);

  const createProject = useCallback(async () => {
    const title = workspaceProjectName.trim();
    if (!title || creating) return;
    setCreating(true);
    try {
      const result = await api({
        method: "POST",
        path: "/api/projects",
        body: { title, status: "planned", priority: "none" },
      });
      if (!result.ok) {
        setNotice(result.error ?? "Не удалось создать проект Multica");
        return;
      }
      const created =
        result.data && typeof result.data === "object"
          ? (result.data as { id?: unknown })
          : null;
      const id = typeof created?.id === "string" ? created.id : "";
      projectsQuery.refresh();
      if (id) {
        chooseProject(id);
      }
    } catch (cause) {
      setNotice(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setCreating(false);
    }
  }, [api, chooseProject, creating, projectsQuery, workspaceProjectName]);

  const openOutside = useCallback(
    (next: PageKey, nextParams: Record<string, string>) => {
      if (openScreen) {
        openScreen({ screenId: SCREEN_ID, params: { page: next, ...nextParams } });
        return;
      }
      setNotice("Откройте этот раздел из полного окна Multica в боковой панели");
    },
    [openScreen],
  );

  const navigate = useCallback(
    (next: PageKey, nextParams: Record<string, string> = {}) => {
      if (next === "issue" && nextParams.id) {
        setIssueId(nextParams.id);
        setPage("issue");
        return;
      }
      if (next === "issues") {
        setIssueId(null);
        setPage("issues");
        if (typeof nextParams.view === "string" && nextParams.view) setView(nextParams.view);
        return;
      }
      openOutside(next, nextParams);
    },
    [openOutside],
  );

  const providerParams: Record<string, string> = useMemo(() => {
    if (page === "issue" && issueId) return { id: issueId };
    const result: Record<string, string> = { view };
    if (resolvedProjectId) result.project = resolvedProjectId;
    return result;
  }, [page, issueId, view, resolvedProjectId]);

  return (
    <WorkbenchProvider
      theme={theme}
      compact={layout.compact}
      page={page}
      params={providerParams}
      navigate={navigate}
    >
      <PanelScaffold
        theme={theme}
        compact={layout.compact}
        page={page}
        issueId={issueId}
        notice={notice}
        projects={projects}
        projectsLoading={projectsQuery.loading}
        projectsError={projectsQuery.error}
        choice={choice}
        resolvedProject={resolvedProject}
        autoProject={autoProject}
        pickerOpen={pickerOpen}
        onPickerOpenChange={setPickerOpen}
        onChooseProject={chooseProject}
        hasFullScreen={Boolean(openScreen)}
        onOpenFullScreen={() => {
          if (!openScreen) return;
          openScreen({
            screenId: SCREEN_ID,
            params: {
              page: "issues",
              ...(resolvedProjectId ? { project: resolvedProjectId } : {}),
            },
          });
        }}
        onRefreshProjects={() => projectsQuery.refresh()}
        workspaceProjectName={workspaceProjectName}
        creating={creating}
        onCreateProject={() => void createProject()}
      />
    </WorkbenchProvider>
  );
}

function PanelScaffold({
  theme,
  compact,
  page,
  issueId,
  notice,
  projects,
  projectsLoading,
  projectsError,
  choice,
  resolvedProject,
  autoProject,
  pickerOpen,
  onPickerOpenChange,
  onChooseProject,
  hasFullScreen,
  onOpenFullScreen,
  onRefreshProjects,
  workspaceProjectName,
  creating,
  onCreateProject,
}: {
  theme: PluginWorkspacePanelProps["theme"];
  compact: boolean;
  page: "issues" | "issue";
  issueId: string | null;
  notice: string | null;
  projects: Project[];
  projectsLoading: boolean;
  projectsError: string | null;
  choice: ProjectChoice;
  resolvedProject: Project | null;
  autoProject: Project | null;
  pickerOpen: boolean;
  onPickerOpenChange(open: boolean): void;
  onChooseProject(choice: ProjectChoice): void;
  hasFullScreen: boolean;
  onOpenFullScreen(): void;
  onRefreshProjects(): void;
  workspaceProjectName: string;
  creating: boolean;
  onCreateProject(): void;
}) {
  const ctx = useWorkbench();
  const ui = useUi(theme, compact);

  useEffect(() => {
    injectChrome(ui.c.dark, ui.c.scrollThumb, ui.c.scrollThumbHover);
  }, [ui.c.dark, ui.c.scrollThumb, ui.c.scrollThumbHover]);

  if (ctx.loading) {
    return (
      <View style={{ flex: 1, backgroundColor: ui.c.canvas, alignItems: "center", justifyContent: "center" }}>
        <Loading />
      </View>
    );
  }

  if (!ctx.server) {
    return (
      <View style={{ flex: 1, backgroundColor: ui.c.canvas, padding: compact ? 12 : 16 }}>
        <Empty
          ui={ui}
          icon="PlugZap"
          title="Multica не подключена"
          description={ctx.bootstrapError ?? "Настройте сервер в Multica → Settings → Connections."}
        />
      </View>
    );
  }

  const label =
    choice === "all"
      ? "Все задачи"
      : resolvedProject
        ? resolvedProject.title
        : choice === "auto" && autoProject
          ? autoProject.title
          : choice === "auto"
            ? projectsLoading
              ? "Проект…"
              : "Все задачи"
            : "Все задачи";

  const projectMissing = choice === "auto" && !projectsLoading && !autoProject;

  return (
    <View style={{ flex: 1, backgroundColor: ui.c.canvas }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          paddingHorizontal: compact ? 8 : 10,
          paddingVertical: 6,
          borderBottomWidth: 1,
          borderBottomColor: ui.c.line,
          backgroundColor: ui.c.surface0,
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Проект Multica: ${label}`}
          onPress={() => onPickerOpenChange(true)}
          style={({ pressed }) => [
            {
              flex: 1,
              minWidth: 0,
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              paddingHorizontal: 8,
              height: 28,
              borderRadius: 8,
              borderWidth: 1,
              borderColor: ui.c.border,
              backgroundColor: ui.c.card,
            },
            pressed && ui.s.pressed,
          ]}
        >
          <Icon name="FolderKanban" size={13} color={ui.c.muted} />
          <Text numberOfLines={1} style={{ flex: 1, color: ui.c.fg, fontSize: 12, fontWeight: "600" }}>
            {label}
          </Text>
          <Icon name="ChevronDown" size={12} color={ui.c.muted} />
        </Pressable>
        {hasFullScreen ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Открыть Multica на весь экран"
            onPress={onOpenFullScreen}
            style={({ pressed }) => [
              {
                width: 28,
                height: 28,
                borderRadius: 8,
                borderWidth: 1,
                borderColor: ui.c.border,
                backgroundColor: ui.c.card,
                alignItems: "center",
                justifyContent: "center",
              },
              pressed && ui.s.pressed,
            ]}
          >
            <Icon name="Maximize2" size={13} color={ui.c.muted} />
          </Pressable>
        ) : null}
      </View>

      {notice ? (
        <View style={{ paddingHorizontal: 10, paddingVertical: 6, backgroundColor: ui.c.fill }}>
          <Text style={{ fontSize: 12, color: ui.c.fg }}>{notice}</Text>
        </View>
      ) : null}

      {projectMissing ? (
        <View
          style={{
            gap: 5,
            paddingHorizontal: 10,
            paddingVertical: 6,
            backgroundColor: ui.c.fill,
          }}
        >
          <Text numberOfLines={2} style={{ fontSize: 11, color: ui.c.muted }}>
            {workspaceProjectName
              ? `В Multica нет проекта «${workspaceProjectName}» — показаны все задачи.`
              : "Проект Paseo не определён — показаны все задачи."}
          </Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            {workspaceProjectName ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Создать проект Multica ${workspaceProjectName}`}
                disabled={creating}
                onPress={onCreateProject}
              >
                <Text style={{ fontSize: 11, color: ui.c.brand, fontWeight: "600" }}>
                  {creating ? "Создаю…" : `Создать проект «${workspaceProjectName}»`}
                </Text>
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Выбрать проект Multica"
              onPress={() => onPickerOpenChange(true)}
            >
              <Text style={{ fontSize: 11, color: ui.c.brand, fontWeight: "600" }}>Выбрать проект</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {projectsError ? (
        <View style={{ padding: 8 }}>
          <ErrorNote ui={ui} message={projectsError} onRetry={onRefreshProjects} />
        </View>
      ) : null}

      <View style={{ flex: 1, minHeight: 0 }}>
        {page === "issue" && issueId ? (
          <IssueDetailPage key={issueId} issueId={issueId} />
        ) : (
          <IssuesPage key={`${ctx.workspaceId}:${resolvedProject?.id ?? "all"}`} hideProjectChip />
        )}
      </View>

      <Modal
        title="Проект Multica для этой панели"
        icon={<Icon name="FolderKanban" size={16} color={ui.c.muted} />}
        open={pickerOpen}
        onOpenChange={onPickerOpenChange}
      >
        <Modal.Content>
          <ScrollView style={{ maxHeight: 420 }} contentContainerStyle={{ gap: 2 }}>
            <PickerRow
              ui={ui}
              active={choice === "auto"}
              icon="Sparkles"
              label={autoProject ? `Авто по имени проекта: ${autoProject.title}` : "Авто по имени проекта Paseo"}
              onPress={() => onChooseProject("auto")}
            />
            <PickerRow
              ui={ui}
              active={choice === "all"}
              icon="Layers"
              label="Все задачи workspace"
              onPress={() => onChooseProject("all")}
            />
            {projects.length > 0 ? (
              <Text style={[ui.s.label, { paddingHorizontal: 8, paddingTop: 10 }]}>Проекты Multica</Text>
            ) : null}
            {projects.map((project) => (
              <PickerRow
                key={project.id}
                ui={ui}
                active={choice === project.id}
                icon="FolderKanban"
                label={project.title}
                onPress={() => onChooseProject(project.id)}
              />
            ))}
          </ScrollView>
        </Modal.Content>
      </Modal>
    </View>
  );
}

function PickerRow({
  ui,
  active,
  icon,
  label,
  onPress,
}: {
  ui: ReturnType<typeof useUi>;
  active: boolean;
  icon: string;
  label: string;
  onPress(): void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={({ pressed }) => [ui.s.menuItem, active && ui.s.hoverSurface, pressed && ui.s.pressed]}
    >
      <Icon name={icon} size={14} color={active ? ui.c.fg : ui.c.muted} />
      <Text
        numberOfLines={1}
        style={{ flex: 1, fontSize: 14, color: ui.c.fg, fontWeight: active ? "600" : "400" }}
      >
        {label}
      </Text>
      {active ? <Icon name="Check" size={14} color={ui.c.brand} /> : null}
    </Pressable>
  );
}

export const multicaBoardPanel = {
  id: PANEL_ID,
  title: "Multica",
  locations: ["workspace", "explorer"] as const,
  Component: MulticaBoardPanel,
};
