import type { PluginWorkspaceSnapshot } from "@getpaseo/plugin";
import type { PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { useWorkspace } from "@getpaseo/plugin/client";
import { Icon, Loading, Modal } from "@getpaseo/plugin/client/ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Modal as RNModal, Pressable, ScrollView, Text, View } from "react-native";
import { asList, useApi, useQuery } from "./api";
import { Empty, ErrorNote, injectChrome, useUi } from "./bits";
import { WorkbenchProvider, useWorkbench, type PageKey } from "./context";
import { t } from "./i18n";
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
  // Poll projects and key the query by the Paseo workspace: the daemon may not
  // have bootstrapped/selected the active Multica workspace yet when the panel
  // mounts, and a server/workspace switch in Settings must refresh the list.
  const projectsQuery = useQuery<Project[]>(
    api,
    "/api/projects",
    {
      query: { limit: 200 },
      pollMs: 5000,
      select: (data) => asList<Project>(data, "projects"),
    },
    `panel:projects:${workspaceId}`,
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
  // workspace tab's saved project choice and drop transient detail state. Depend
  // on workspaceId (not the tab object identity) so host re-renders don't reset
  // an open issue/filter.
  useEffect(() => {
    setChoice(readChoice(tab.state));
    setPage("issues");
    setIssueId(null);
    setView("all");
    setNotice(null);
    setPickerOpen(false);
    setCreating(false);
  }, [workspaceId]);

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

  const workspaceIdRef = useRef(workspaceId);
  workspaceIdRef.current = workspaceId;

  const createProject = useCallback(async () => {
    const title = workspaceProjectName.trim();
    if (!title || creating) return;
    const originWorkspace = workspaceIdRef.current;
    setCreating(true);
    try {
      const result = await api({
        method: "POST",
        path: "/api/projects",
        body: { title, status: "planned", priority: "none" },
      });
      if (!result.ok) {
        setNotice(result.error ?? t("PaseoPanel.19"));
        return;
      }
      const created =
        result.data && typeof result.data === "object"
          ? (result.data as { id?: unknown })
          : null;
      const id = typeof created?.id === "string" ? created.id : "";
      projectsQuery.refresh();
      if (id && workspaceIdRef.current === originWorkspace) {
        chooseProject(id);
      }
    } catch (cause) {
      setNotice(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (workspaceIdRef.current === originWorkspace) setCreating(false);
    }
  }, [api, chooseProject, creating, projectsQuery, workspaceProjectName]);

  const openOutside = useCallback(
    (next: PageKey, nextParams: Record<string, string>) => {
      if (openScreen) {
        openScreen({ screenId: SCREEN_ID, params: { page: next, ...nextParams } });
        return;
      }
      setNotice(t("PaseoPanel.1"));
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
    const result: Record<string, string> = { view };
    if (resolvedProjectId) result.project = resolvedProjectId;
    if (page === "issue" && issueId) result.id = issueId;
    return result;
  }, [page, issueId, view, resolvedProjectId]);

  return (
    <WorkbenchProvider
      theme={theme}
      compact={layout.compact}
      page={page}
      params={providerParams}
      navigate={navigate}
      hostWorkspaceId={workspaceId}
      hostParentAgentId={snapshot?.parentAgent?.id ?? null}
    >
      <PanelScaffold
        theme={theme}
        compact={layout.compact}
        page={page}
        issueId={issueId}
        notice={notice}
        projects={projects}
        projectsLoading={projectsQuery.loading && projects.length === 0}
        projectsError={projectsQuery.error}
        choice={choice}
        resolvedProject={resolvedProject}
        autoProject={autoProject}
        pickerOpen={pickerOpen}
        onPickerOpenChange={setPickerOpen}
        onChooseProject={chooseProject}
        onRefreshProjects={() => projectsQuery.refresh()}
        workspaceProjectName={workspaceProjectName}
        creating={creating}
        onCreateProject={() => void createProject()}
        onCloseIssue={() => {
          setPage("issues");
          setIssueId(null);
        }}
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
  onRefreshProjects,
  workspaceProjectName,
  creating,
  onCreateProject,
  onCloseIssue,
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
  onRefreshProjects(): void;
  workspaceProjectName: string;
  creating: boolean;
  onCreateProject(): void;
  onCloseIssue(): void;
}) {
  const ctx = useWorkbench();
  const ui = useUi(theme, compact);
  const dk = ctx.density === "dense" ? 2 : ctx.density === "compact" ? 1 : 0;
  const modalContentStyle = {
    padding: dk === 2 ? 12 : dk === 1 ? 16 : 24,
    gap: dk === 2 ? 8 : dk === 1 ? 10 : 16,
  };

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
          title={t("PaseoPanel.2")}
          description={ctx.bootstrapError ?? t("PaseoPanel.3")}
        />
      </View>
    );
  }

  const allLabel = t("PaseoPanel.4");
  const label =
    choice === "all"
      ? allLabel
      : resolvedProject
        ? resolvedProject.title
        : choice === "auto" && autoProject
          ? autoProject.title
          : choice === "auto"
            ? projectsLoading
              ? t("PaseoPanel.5")
              : allLabel
            : allLabel;

  const projectMissing = choice === "auto" && !projectsLoading && !autoProject;

  const projectControl = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("PaseoPanel.6", { a: label })}
      onPress={() => onPickerOpenChange(true)}
      style={({ pressed }) => [
        {
          flexDirection: "row",
          alignItems: "center",
          gap: 5,
          paddingHorizontal: 8,
          height: 30,
          maxWidth: compact ? 130 : 180,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: ui.c.border,
          backgroundColor: ui.c.card,
        },
        pressed && ui.s.pressed,
      ]}
    >
      <Icon name="FolderKanban" size={13} color={ui.c.muted} />
      <Text numberOfLines={1} style={{ color: ui.c.fg, fontSize: 12, fontWeight: "600" }}>
        {label}
      </Text>
      <Icon name="ChevronDown" size={12} color={ui.c.muted} />
    </Pressable>
  );

  const noticeBar = notice ? (
    <View style={{ paddingHorizontal: 10, paddingVertical: 6, backgroundColor: ui.c.fill }}>
      <Text style={{ fontSize: 12, color: ui.c.fg }}>{notice}</Text>
    </View>
  ) : null;

  return (
    <View style={{ flex: 1, backgroundColor: ui.c.canvas }}>
      {noticeBar}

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
            {workspaceProjectName ? t("PaseoPanel.7", { a: workspaceProjectName }) : t("PaseoPanel.8")}
          </Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            {workspaceProjectName ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("PaseoPanel.9", { a: workspaceProjectName })}
                disabled={creating}
                onPress={onCreateProject}
              >
                <Text style={{ fontSize: 11, color: ui.c.brand, fontWeight: "600" }}>
                  {creating ? t("PaseoPanel.11") : t("PaseoPanel.10", { a: workspaceProjectName })}
                </Text>
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("PaseoPanel.13")}
              onPress={() => onPickerOpenChange(true)}
            >
              <Text style={{ fontSize: 11, color: ui.c.brand, fontWeight: "600" }}>{t("PaseoPanel.12")}</Text>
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
        {page === "issue" && issueId && !ctx.issuePopup ? (
          <IssueDetailPage key={issueId} issueId={issueId} />
        ) : (
          <IssuesPage
            key={`${ctx.workspaceId}:${resolvedProject?.id ?? "all"}`}
            hideProjectChip
            embedded
            projectControl={projectControl}
          />
        )}
      </View>

      {ctx.issuePopup && page === "issue" && issueId ? (
        <RNModal transparent visible animationType="fade" onRequestClose={onCloseIssue}>
          <View
            style={{
              flex: 1,
              backgroundColor: ui.c.scrim,
              alignItems: "center",
              justifyContent: "center",
              padding: compact ? 8 : 20,
            }}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("PaseoPanel.69")}
              onPress={onCloseIssue}
              style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}
            />
            <View
              style={{
                width: "94%",
                maxWidth: 1180,
                height: "88%",
                maxHeight: 940,
                backgroundColor: ui.c.canvas,
                borderRadius: 14,
                borderWidth: 1,
                borderColor: ui.c.border,
                overflow: "hidden",
                boxShadow: ui.c.shadowLift,
              }}
            >
              {noticeBar}
              <IssueDetailPage key={issueId} issueId={issueId} onClose={onCloseIssue} />
            </View>
          </View>
        </RNModal>
      ) : null}

      <Modal
        title={t("PaseoPanel.14")}
        icon={<Icon name="FolderKanban" size={16} color={ui.c.muted} />}
        open={pickerOpen}
        onOpenChange={onPickerOpenChange}
      >
        <Modal.Content contentContainerStyle={modalContentStyle}>
          <ScrollView style={{ maxHeight: 420 }} contentContainerStyle={{ gap: 2 }}>
            <PickerRow
              ui={ui}
              active={choice === "auto"}
              icon="Sparkles"
              label={autoProject ? t("PaseoPanel.15", { a: autoProject.title }) : t("PaseoPanel.16")}
              onPress={() => onChooseProject("auto")}
            />
            <PickerRow
              ui={ui}
              active={choice === "all"}
              icon="Layers"
              label={t("PaseoPanel.17")}
              onPress={() => onChooseProject("all")}
            />
            {projects.length > 0 ? (
              <Text style={[ui.s.label, { paddingHorizontal: 8, paddingTop: 10 }]}>{t("PaseoPanel.18")}</Text>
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
