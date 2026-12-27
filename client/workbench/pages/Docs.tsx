import { t } from "../i18n";
import { Icon, Modal } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import { Platform, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { asList, asRecord, useQuery } from "../api";
import { Btn, Chips, Empty, ErrorNote, IconBtn, LoadingRow, useUi, type Ui } from "../bits";
import { MarkdownWithHtml } from "../MarkdownWithHtml";
import { useWorkbench } from "../context";
import { captureDocAnchor, childDocs, childFolders, folderAncestors, revealDocQuote, type DocAnchor } from "../docs";
import { DocDeleteDialog, DocMoveDialog, DocNameDialog, type DocTarget } from "../DocsDialogs";
import { DocsTreePanel } from "../DocsNav";
import { useKeyboardInset } from "../../use-keyboard-inset";
import {
  displayMentions,
  relTime,
  type Agent,
  type Doc,
  type DocComment,
  type DocFolder,
  type DocSummary,
  type DocTaskRun,
  type DocVersion,
} from "../model";

interface MemberRow {
  id: string;
  user_id: string;
  name?: string;
  email?: string;
}

type LocalStore = { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void };
function draftKey(workspaceId: string, docId: string): string {
  return `multica.docDraft.${workspaceId}.${docId}`;
}
function draftStore(): LocalStore | null {
  return (globalThis as { localStorage?: LocalStore }).localStorage ?? null;
}
function readDraft(workspaceId: string, docId: string): { title: string; content: string } | null {
  try {
    const raw = draftStore()?.getItem(draftKey(workspaceId, docId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { title?: unknown; content?: unknown };
    if (typeof parsed.title !== "string" || typeof parsed.content !== "string") return null;
    return { title: parsed.title, content: parsed.content };
  } catch {
    return null;
  }
}
function writeDraft(workspaceId: string, docId: string, draft: { title: string; content: string }): void {
  try {
    draftStore()?.setItem(draftKey(workspaceId, docId), JSON.stringify(draft));
  } catch {
    // 存储不可用时仅保留内存草稿
  }
}
function clearDraft(workspaceId: string, docId: string): void {
  try {
    draftStore()?.removeItem(draftKey(workspaceId, docId));
  } catch {
    // ignore
  }
}

export function DocsPage({ docId, folderId, edit }: { docId?: string; folderId?: string; edit?: string }) {
  const ctx = useWorkbench();
  const { theme, compact } = ctx;
  const ui = useUi(theme, compact);
  if (docId) return <DocDetailPage docId={docId} edit={edit === "1"} />;
  if (folderId) return <DocFolderPage folderId={folderId} />;
  return (
    <ScrollView contentContainerStyle={{ padding: compact ? 12 : 18, paddingBottom: 48 }}>
      <View style={{ maxWidth: 720, width: "100%", alignSelf: "center" }}>
        <DocsTreePanel variant="page" />
      </View>
    </ScrollView>
  );
}

function useDocsTree() {
  const { api, workspaceId, bump } = useWorkbench();
  return useQuery<{ folders: DocFolder[]; docs: DocSummary[] }>(
    api,
    "/api/docs",
    {
      select: (data) => ({
        folders: asList<DocFolder>(data, "folders"),
        docs: asList<DocSummary>(data, "docs"),
      }),
    },
    `${workspaceId}:${bump}`,
  );
}

function useActors() {
  const { api, workspaceId, bump, user, paseoMode } = useWorkbench();
  const agents = useQuery<Agent[]>(
    api,
    paseoMode ? null : "/api/agents",
    { query: { limit: 100 }, select: (data) => asList<Agent>(data, "agents") },
    `${workspaceId}:${bump}:doc-agents:${paseoMode ? "off" : "on"}`,
  );
  const members = useQuery<MemberRow[]>(
    api,
    workspaceId ? `/api/workspaces/${workspaceId}/members` : null,
    { select: (data) => asList<MemberRow>(data, "members") },
    `${workspaceId}:${bump}:doc-members`,
  );
  const name = (type: string, id: string): string => {
    if (type === "agent") {
      return agents.data?.find((agent) => agent.id === id)?.name ?? t("AgentDetail.23");
    }
    if (user?.id === id) return user.name;
    const member = members.data?.find((row) => row.user_id === id) ?? members.data?.find((row) => row.id === id);
    return member?.name ?? member?.email ?? t("Execution.11");
  };
  return { agents: agents.data ?? [], name };
}

function DocFolderPage({ folderId }: { folderId: string }) {
  const ctx = useWorkbench();
  const { theme, compact, navigate } = ctx;
  const ui = useUi(theme, compact);
  const tree = useDocsTree();
  const folders = tree.data?.folders ?? [];
  const docs = tree.data?.docs ?? [];
  const folder = folders.find((item) => item.id === folderId);
  const [nameForm, setNameForm] = useState<"doc" | "folder" | null>(null);
  const parentId = folderId;
  const dialogForm = useMemo(
    () => (nameForm ? { mode: nameForm === "doc" ? ("create-doc" as const) : ("create-folder" as const), parentId } : null),
    [nameForm, parentId],
  );
  const ancestors = folderAncestors(folders, folder?.parent_id ?? null);
  const children = childFolders(folders, folderId);
  const childDocumentList = childDocs(docs, folderId);

  return (
    <ScrollView contentContainerStyle={{ padding: compact ? 12 : 18, paddingBottom: 48, gap: 12 }}>
      <Breadcrumbs
        ui={ui}
        items={[
          { label: t("Docs.1"), onPress: () => navigate("docs") },
          ...ancestors.map((item) => ({
            label: item.title || t("Docs.12"),
            onPress: () => navigate("docs", { folderId: item.id }),
          })),
        ]}
        current={folder?.title ?? t("Docs.12")}
      />
      {tree.error ? (
        <ErrorNote ui={ui} message={tree.error} onRetry={tree.refresh} />
      ) : !folder && tree.loading ? (
        <LoadingRow ui={ui} label={t("Docs.37")} />
      ) : !folder ? (
        <Empty ui={ui} icon="FolderX" title={t("Docs.95")} description={t("Docs.54")} action={<Btn ui={ui} label={t("Docs.55")} onPress={() => navigate("docs")} />} />
      ) : (
        <>
          <View style={[ui.s.row, { gap: 10, flexWrap: "wrap" }]}>
            <View style={ui.s.grow}>
              <Text style={[ui.s.title, { fontSize: compact ? 18 : 21 }]}>{folder?.title || t("Docs.12")}</Text>
              <Text style={ui.s.muted}>
                {ancestors.map((item) => item.title).join(" / ") || t("Docs.1")}
              </Text>
            </View>
            <Btn ui={ui} label={t("Docs.2")} icon="FilePlus2" tone="primary" onPress={() => setNameForm("doc")} />
            <Btn ui={ui} label={t("Docs.3")} icon="FolderPlus" onPress={() => setNameForm("folder")} />
          </View>
          {children.length === 0 && childDocumentList.length === 0 ? (
            <Empty
              ui={ui}
              icon="Folder"
              title={t("Docs.10")}
              description={t("Docs.11")}
              action={<Btn ui={ui} label={t("Docs.2")} icon="Plus" tone="primary" onPress={() => setNameForm("doc")} />}
            />
          ) : (
            <View style={{ gap: 2 }}>
              {children.map((item) => (
                <DocListRow
                  key={item.id}
                  ui={ui}
                  icon="Folder"
                  title={item.title || t("Docs.12")}
                  meta={t("Docs.99")}
                  onPress={() => navigate("docs", { folderId: item.id })}
                />
              ))}
              {childDocumentList.map((item) => (
                <DocListRow
                  key={item.id}
                  ui={ui}
                  icon="FileText"
                  title={item.title || t("Docs.12")}
                  meta={relTime(item.updated_at)}
                  onPress={() => navigate("docs", { id: item.id })}
                />
              ))}
            </View>
          )}
        </>
      )}
      <DocNameDialog
        form={dialogForm}
        onClose={() => setNameForm(null)}
      />
    </ScrollView>
  );
}

function DocListRow({ ui, icon, title, meta, onPress }: { ui: Ui; icon: string; title: string; meta: string; onPress(): void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={onPress}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
        ui.s.row,
        {
          gap: 10,
          paddingHorizontal: 12,
          paddingVertical: 9,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: ui.c.border,
          backgroundColor: ui.c.surface0,
        },
        hovered && { borderColor: ui.c.faint },
        pressed && ui.s.pressed,
      ]}
    >
      <Icon name={icon} size={16} color={ui.c.muted} />
      <Text numberOfLines={1} style={{ flex: 1, color: ui.c.fg, fontSize: 13.5 }}>
        {title}
      </Text>
      <Text style={{ color: ui.c.faint, fontSize: 11 }}>{meta}</Text>
    </Pressable>
  );
}

function Breadcrumbs({ ui, items, current }: { ui: Ui; items: { label: string; onPress(): void }[]; current: string }) {
  return (
    <View style={[ui.s.row, { gap: 5, flexWrap: "wrap" }]}>
      {items.map((item, index) => (
        <View key={`${item.label}:${index}`} style={[ui.s.row, { gap: 5 }]}>
          <Pressable accessibilityRole="button" accessibilityLabel={item.label} onPress={item.onPress}>
            <Text style={{ color: ui.c.muted, fontSize: 12 }}>{item.label}</Text>
          </Pressable>
          <Icon name="ChevronRight" size={11} color={ui.c.faint} />
        </View>
      ))}
      <Text numberOfLines={1} style={{ color: ui.c.fg, fontSize: 12, fontWeight: "500" }}>{current}</Text>
    </View>
  );
}

function DocDetailPage({ docId, edit }: { docId: string; edit: boolean }) {
  const ctx = useWorkbench();
  const { theme, compact, stacked, narrow, api, workspaceId, invalidate, navigate, toast } = ctx;
  const ui = useUi(theme, compact);
  const rootRef = useRef<ComponentRef<typeof View>>(null);
  const keyboardInset = useKeyboardInset(rootRef);
  const tree = useDocsTree();
  const folders = tree.data?.folders ?? [];
  const folderOptions = useMemo(() => folderAncestors(folders, tree.data?.docs.find((doc) => doc.id === docId)?.folder_id ?? null), [folders, tree.data?.docs, docId]);

  const doc = useQuery<Doc>(
    api,
    `/api/docs/${docId}`,
    { select: (data) => asRecord(data) as unknown as Doc },
    `${workspaceId}:${docId}`,
  );
  const current = doc.data && doc.data.id === docId ? doc.data : null;
  const [editing, setEditing] = useState(edit);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [previewContent, setPreviewContent] = useState("");
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [editorTab, setEditorTab] = useState<"edit" | "preview">("edit");
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [guard, setGuard] = useState<{ from: string } | null>(null);
  const [selectionAnchor, setSelectionAnchor] = useState<DocAnchor | null>(null);
  const drafts = useRef<Record<string, { title: string; content: string }>>({});
  const lastDocId = useRef(docId);
  const skipGuard = useRef(false);
  const bodyId = `doc-body-${docId}`;
  const bodyElement = () =>
    (globalThis as { document?: { getElementById(id: string): unknown } }).document?.getElementById(bodyId) as
      | { contains(node: unknown): boolean; textContent?: string | null }
      | null
      | undefined;

  useEffect(() => {
    if (edit) navigate("docs", { id: docId });
  }, [edit, docId, navigate]);

  useEffect(() => {
    if (!current) return;
    if (!editing) {
      const stored = readDraft(workspaceId, current.id);
      if (stored && (stored.title !== current.title || stored.content !== current.content)) {
        drafts.current[current.id] = stored;
        setEditing(true);
        setTitle(stored.title);
        setContent(stored.content);
        setDirty(true);
        return;
      }
    }
    const draft = editing ? drafts.current[current.id] : undefined;
    if (draft) {
      setTitle(draft.title);
      setContent(draft.content);
      return;
    }
    if (!editing || !dirty) {
      setTitle(current.title);
      setContent(current.content);
    }
  }, [current, editing, dirty, workspaceId]);

  useEffect(() => {
    if (lastDocId.current === docId) return;
    const previous = lastDocId.current;
    lastDocId.current = docId;
    setHistoryOpen(false);
    setMoveOpen(false);
    setDeleteOpen(false);
    setMoreOpen(false);
    setCommentsOpen(false);
    if (skipGuard.current) {
      skipGuard.current = false;
      return;
    }
    if (edit) {
      setEditing(true);
      setDirty(false);
      setConflict(false);
    } else if (editing && dirty) setGuard({ from: previous });
    else {
      setEditing(false);
      setDirty(false);
      setConflict(false);
    }
  }, [docId, edit, editing, dirty]);

  useEffect(() => {
    setSelectionAnchor(null);
  }, [docId]);

  useEffect(() => {
    if (!editing || !dirty || !current) return;
    const timer = setTimeout(() => writeDraft(workspaceId, current.id, { title, content }), 400);
    return () => clearTimeout(timer);
  }, [editing, dirty, current, title, content, workspaceId]);

  useEffect(() => {
    if (!editing) return;
    const timer = setTimeout(() => setPreviewContent(content), 150);
    return () => clearTimeout(timer);
  }, [content, editing]);

  useEffect(() => {
    type DomEvent = { target?: unknown };
    type Selection = { isCollapsed: boolean; rangeCount: number; getRangeAt(index: number): { startContainer: unknown } };
    const dom = (globalThis as {
      document?: {
        addEventListener(type: string, fn: (event: DomEvent) => void): void;
        removeEventListener(type: string, fn: (event: DomEvent) => void): void;
        getElementById(id: string): unknown;
      };
      window?: { getSelection?(): Selection | null };
    }).document;
    const win = (globalThis as { window?: { getSelection?(): Selection | null } }).window;
    if (!dom || !win?.getSelection) return;
    const root = () =>
      dom.getElementById(bodyId) as { contains(node: unknown): boolean; textContent?: string | null } | null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const sync = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        const selection = win.getSelection?.();
        if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return;
        const node = selection.getRangeAt(0).startContainer;
        const element = root();
        if (!element || !element.contains(node)) return;
        setSelectionAnchor(captureDocAnchor(element));
      }, 80);
    };
    const clearIfClickInside = (event: DomEvent) => {
      const selection = win.getSelection?.();
      const element = root();
      if (!selection?.isCollapsed || !element || !event.target || !element.contains(event.target)) return;
      setSelectionAnchor(null);
    };
    dom.addEventListener("selectionchange", sync);
    dom.addEventListener("mouseup", clearIfClickInside);
    return () => {
      dom.removeEventListener("selectionchange", sync);
      dom.removeEventListener("mouseup", clearIfClickInside);
      if (timer) clearTimeout(timer);
    };
  }, [bodyId]);

  const changeTitle = (value: string) => {
    setTitle(value);
    setDirty(true);
    if (current) drafts.current[current.id] = { title: value, content };
  };
  const changeContent = (value: string) => {
    setContent(value);
    setDirty(true);
    if (current) drafts.current[current.id] = { title, content: value };
  };

  const beginEdit = () => {
    if (!current) return;
    setEditing(true);
    setDirty(false);
    setConflict(false);
    setTitle(current.title);
    setContent(current.content);
    setPreviewContent(current.content);
    setEditorTab("edit");
    setSelectionAnchor(null);
  };

  const cancelEdit = () => {
    if (!current) return;
    if (dirty) {
      setDiscardOpen(true);
      return;
    }
    setEditing(false);
  };

  const discard = () => {
    if (current) {
      delete drafts.current[current.id];
      clearDraft(workspaceId, current.id);
    }
    setDiscardOpen(false);
    setEditing(false);
    setDirty(false);
    setConflict(false);
    if (current) {
      setTitle(current.title);
      setContent(current.content);
    }
  };

  const save = async () => {
    if (!current) return;
    setSaving(true);
    const result = await api({
      method: "PATCH",
      path: `/api/docs/${current.id}`,
      body: { base_revision: current.revision, title, content },
    });
    setSaving(false);
    if (!result.ok) {
      if (result.status === 409) {
        setConflict(true);
        toast.error(t("Docs.51"));
      } else {
        toast.error(result.error ?? t("Docs.31"));
      }
      return;
    }
    delete drafts.current[current.id];
    clearDraft(workspaceId, current.id);
    doc.setData(result.data as Doc);
    setEditing(false);
    setDirty(false);
    setConflict(false);
    invalidate();
    toast.show(t("Docs.44"), { variant: "success" });
  };

  const reloadLatest = async () => {
    if (!current) return;
    const result = await api({ method: "GET", path: `/api/docs/${current.id}` });
    if (!result.ok) return toast.error(result.error ?? t("Docs.13"));
    const latest = result.data as Doc;
    doc.setData(latest);
    delete drafts.current[latest.id];
    clearDraft(workspaceId, latest.id);
    setTitle(latest.title);
    setContent(latest.content);
    setDirty(false);
    setConflict(false);
  };

  const docTarget: DocTarget | null = useMemo(() => (current ? { kind: "doc", item: current } : null), [current]);
  const ancestors = folderOptions;
  const titleForHeader = current?.title || t("Docs.12");

  return (
    <View ref={rootRef} style={[{ flex: 1 }, keyboardInset > 0 ? { marginBottom: keyboardInset } : null]}>
      <View
        style={[
          ui.s.row,
          {
            gap: 8,
            paddingHorizontal: compact ? 12 : 18,
            paddingVertical: 10,
            borderBottomWidth: 1,
            borderBottomColor: ui.c.line,
            flexWrap: "wrap",
          },
        ]}
      >
        {compact || stacked ? (
          <IconBtn ui={ui} icon="ArrowLeft" label={t("Docs.55")} onPress={() => navigate("docs")} size={16} />
        ) : null}
        <View style={{ flex: 1, minWidth: 160 }}>
          <Breadcrumbs
            ui={ui}
            items={[
              { label: t("Docs.1"), onPress: () => navigate("docs") },
              ...ancestors.map((folder) => ({
                label: folder.title || t("Docs.12"),
                onPress: () => navigate("docs", { folderId: folder.id }),
              })),
            ]}
            current={titleForHeader}
          />
        </View>
        {editing ? (
          <>
            <Btn ui={ui} label={t("Docs.15")} onPress={cancelEdit} disabled={saving} />
            <Btn ui={ui} label={t("Docs.42")} icon="Save" tone="primary" busy={saving} onPress={() => void save()} />
          </>
        ) : (
          <Btn ui={ui} label={t("Docs.40")} icon="Pencil" onPress={beginEdit} disabled={!current} />
        )}
        <IconBtn
          ui={ui}
          icon="MessageSquare"
          label={t("Docs.61")}
          color={commentsOpen ? ui.c.accent : ui.c.muted}
          onPress={() => {
            if (commentsOpen) setSelectionAnchor(null);
            setCommentsOpen(!commentsOpen);
          }}
        />
        {current && !editing ? <IconBtn ui={ui} icon="RefreshCw" label={t("Docs.52")} onPress={() => { doc.refresh(); invalidate(); }} /> : null}
        {current && !editing ? <IconBtn ui={ui} icon="History" label={t("Docs.56")} onPress={() => setHistoryOpen(true)} /> : null}
        {current && !editing ? <IconBtn ui={ui} icon="MoreHorizontal" label={t("Docs.18")} onPress={() => setMoreOpen(true)} /> : null}
      </View>

      {conflict ? (
        <View style={[ui.s.row, { gap: 8, paddingHorizontal: 18, paddingVertical: 8, backgroundColor: `${ui.c.warning}18`, flexWrap: "wrap" }]}>
          <Icon name="TriangleAlert" size={14} color={ui.c.warning} />
          <Text style={{ flex: 1, minWidth: 160, color: ui.c.fg, fontSize: 12.5 }}>{t("Docs.51")}</Text>
          <Btn ui={ui} label={t("Docs.52")} onPress={() => void reloadLatest()} />
        </View>
      ) : null}

      <View style={{ flex: 1, flexDirection: compact ? "column" : "row", minHeight: 0 }}>
        <View style={{ flex: 1, minWidth: 0, minHeight: 0 }}>
          {doc.loading && !current ? (
            <LoadingRow ui={ui} label={t("Docs.37")} />
          ) : doc.error && doc.status !== 404 ? (
            <View style={{ padding: 18 }}>
              <ErrorNote ui={ui} message={doc.error} onRetry={doc.refresh} />
            </View>
          ) : doc.error ? (
            <View style={{ padding: 18 }}>
              <Empty ui={ui} icon="FileQuestion" title={t("Docs.53")} description={t("Docs.54")} action={<Btn ui={ui} label={t("Docs.55")} onPress={() => navigate("docs")} />} />
            </View>
          ) : !current ? null : editing ? (
            <ScrollView contentContainerStyle={{ padding: compact ? 12 : 18, paddingBottom: 48, gap: 12 }}>
              <TextInput
                value={title}
                onChangeText={changeTitle}
                placeholder={t("Docs.12")}
                placeholderTextColor={ui.c.faint}
                maxLength={300}
                style={[
                  ui.s.input,
                  { fontSize: compact ? 18 : 22, fontWeight: "600", paddingVertical: 8 },
                ]}
              />
              <View style={[ui.s.row, { gap: 6 }]}>
                {narrow ? (
                  <Chips
                    ui={ui}
                    options={[
                      { value: "edit", label: t("Docs.40") },
                      { value: "preview", label: t("Docs.41") },
                    ]}
                    value={editorTab}
                    onChange={(value) => setEditorTab(value)}
                  />
                ) : null}
                <View style={ui.s.grow} />
                <Text style={ui.s.tiny}>{dirty ? t("Docs.47") : t("Docs.44")}</Text>
              </View>
              <View style={{ flexDirection: narrow ? "column" : "row", gap: 12 }}>
                {(narrow ? editorTab === "edit" : true) ? (
                  <TextInput
                    value={content}
                    onChangeText={changeContent}
                    multiline
                    maxLength={200_000}
                    textAlignVertical="top"
                    placeholder={t("Docs.46")}
                    placeholderTextColor={ui.c.faint}
                    style={[
                      ui.s.input,
                      ui.s.inputCode,
                      { minHeight: 420, flex: 1, fontSize: 13, lineHeight: 20, padding: 12 },
                    ]}
                  />
                ) : null}
                {(!narrow || editorTab === "preview") ? (
                  <View
                    style={[
                      ui.s.card,
                      { flex: 1, minHeight: 420, padding: 14, backgroundColor: ui.c.surface0 },
                    ]}
                  >
                    {previewContent.trim() ? <MarkdownWithHtml ui={ui}>{previewContent}</MarkdownWithHtml> : <Text style={ui.s.tiny}>{t("Docs.46")}</Text>}
                  </View>
                ) : null}
              </View>
            </ScrollView>
          ) : (
            <ScrollView contentContainerStyle={{ padding: compact ? 12 : 18, paddingBottom: 48, alignItems: "center" }}>
              <View style={{ width: "100%", maxWidth: 900, gap: 12 }}>
                <Text style={{ color: ui.c.fg, fontSize: compact ? 20 : 24, fontWeight: "600" }}>
                  {current.title || t("Docs.12")}
                </Text>
                <Text style={ui.s.tiny}>{t("Docs.82", { a: relTime(current.updated_at) })}</Text>
                <View id={bodyId}>
                  <MarkdownWithHtml ui={ui}>{current.content || ""}</MarkdownWithHtml>
                </View>
              </View>
            </ScrollView>
          )}
        </View>
        {commentsOpen ? (
          <DocCommentsDrawer
            docId={docId}
            ui={ui}
            compact={compact || stacked}
            canAnchor={Platform.OS === "web"}
            selectionAnchor={selectionAnchor}
            onAnchorConsumed={() => setSelectionAnchor(null)}
            onClose={() => {
              setCommentsOpen(false);
              setSelectionAnchor(null);
            }}
            bodyElement={bodyElement}
          />
        ) : null}
      </View>

      {current ? (
        <DocHistoryDialog
          doc={current}
          open={historyOpen}
          onClose={() => setHistoryOpen(false)}
          onRestored={(restored) => {
            doc.setData(restored);
            delete drafts.current[restored.id];
            clearDraft(workspaceId, restored.id);
            setEditing(false);
            setDirty(false);
            invalidate();
            setHistoryOpen(false);
          }}
        />
      ) : null}
      <DocMoveDialog target={moveOpen ? docTarget : null} folders={folders} onClose={() => { setMoveOpen(false); tree.refresh(); doc.refresh(); }} />
      <DocDeleteDialog target={deleteOpen ? docTarget : null} onClose={() => setDeleteOpen(false)} />
      <Modal
        title={t("Docs.18")}
        icon={<Icon name="MoreHorizontal" size={16} color={ui.c.muted} />}
        open={moreOpen}
        onOpenChange={setMoreOpen}
      >
        <Modal.Content>
          <View style={{ gap: 2 }}>
            <MenuAction ui={ui} icon="FolderInput" label={t("Docs.5")} onPress={() => { setMoreOpen(false); setMoveOpen(true); }} />
            <MenuAction ui={ui} icon="Trash2" label={t("Docs.6")} tone="danger" onPress={() => { setMoreOpen(false); setDeleteOpen(true); }} />
          </View>
        </Modal.Content>
      </Modal>
      <Modal
        title={t("Docs.48")}
        icon={<Icon name="TriangleAlert" size={16} color={ui.c.warning} />}
        open={discardOpen}
        onOpenChange={(next) => { if (!next) setDiscardOpen(false); }}
      >
        <Modal.Content>
          <View style={{ gap: 12 }}>
            <Text style={ui.s.body}>{t("Docs.48")}</Text>
            <View style={[ui.s.row, { justifyContent: "flex-end", gap: 8 }]}>
              <Btn ui={ui} label={t("Docs.50")} onPress={() => setDiscardOpen(false)} />
              <Btn ui={ui} label={t("Docs.49")} tone="danger" onPress={discard} />
            </View>
          </View>
        </Modal.Content>
      </Modal>
      <Modal
        title={t("Docs.48")}
        icon={<Icon name="TriangleAlert" size={16} color={ui.c.warning} />}
        open={Boolean(guard)}
        onOpenChange={(next) => { if (!next && !guard) setGuard(null); }}
      >
        <Modal.Content>
          <View style={{ gap: 12 }}>
            <Text style={ui.s.body}>{t("Docs.48")}</Text>
            <View style={[ui.s.row, { justifyContent: "flex-end", gap: 8 }]}>
              <Btn
                ui={ui}
                label={t("Docs.50")}
                onPress={() => {
                  const from = guard?.from;
                  setGuard(null);
                  if (from) {
                    skipGuard.current = true;
                    navigate("docs", { id: from });
                  }
                }}
              />
              <Btn
                ui={ui}
                label={t("Docs.49")}
                tone="danger"
                onPress={() => {
                  if (guard?.from) {
                    delete drafts.current[guard.from];
                    clearDraft(workspaceId, guard.from);
                  }
                  setGuard(null);
                  setEditing(false);
                  setDirty(false);
                  setConflict(false);
                }}
              />
            </View>
          </View>
        </Modal.Content>
      </Modal>
    </View>
  );
}

function MenuAction({ ui, icon, label, tone, onPress }: { ui: Ui; icon: string; label: string; tone?: "danger"; onPress(): void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
        ui.s.menuItem,
        hovered && { backgroundColor: ui.c.fillHover },
        pressed && ui.s.pressed,
      ]}
    >
      <Icon name={icon} size={15} color={tone === "danger" ? ui.c.danger : ui.c.muted} />
      <Text style={{ flex: 1, color: tone === "danger" ? ui.c.danger : ui.c.fg, fontSize: 13 }}>{label}</Text>
    </Pressable>
  );
}

interface DocThread {
  root: DocComment;
  replies: DocComment[];
}

function groupThreads(comments: readonly DocComment[]): DocThread[] {
  const map = new Map<string, DocThread>();
  for (const comment of comments) if (!comment.parent_id) map.set(comment.id, { root: comment, replies: [] });
  for (const comment of comments) {
    if (comment.parent_id) map.get(comment.parent_id)?.replies.push(comment);
  }
  return [...map.values()];
}

function DocCommentsDrawer({
  docId,
  ui,
  compact,
  canAnchor,
  selectionAnchor,
  onAnchorConsumed,
  onClose,
  bodyElement,
}: {
  docId: string;
  ui: Ui;
  compact: boolean;
  canAnchor: boolean;
  selectionAnchor: DocAnchor | null;
  onAnchorConsumed(): void;
  onClose(): void;
  bodyElement(): { contains(node: unknown): boolean; textContent?: string | null } | null | undefined;
}) {
  const ctx = useWorkbench();
  const { api, workspaceId, invalidate, user, toast, paseoMode } = ctx;
  const actors = useActors();
  const comments = useQuery<DocComment[]>(
    api,
    `/api/docs/${docId}/comments`,
    { select: (data) => asList<DocComment>(data, "comments"), pollMs: 10000 },
    `${workspaceId}:${docId}:comments`,
  );
  const runs = useQuery<DocTaskRun[]>(
    api,
    paseoMode ? null : `/api/docs/${docId}/task-runs`,
    { select: (data) => asList<DocTaskRun>(data, "tasks"), pollMs: 5000 },
    `${workspaceId}:${docId}:runs:${paseoMode ? "off" : "on"}`,
  );
  const [tab, setTab] = useState<"open" | "resolved">("open");
  const [anchor, setAnchor] = useState<DocAnchor | null>(null);
  const [replyTo, setReplyTo] = useState<DocComment | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [mentionOpen, setMentionOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleteComment, setDeleteComment] = useState<DocComment | null>(null);
  const [stopRun, setStopRun] = useState<DocTaskRun | null>(null);
  const listRef = useRef<ScrollView | null>(null);
  const threads = useMemo(() => groupThreads(comments.data ?? []), [comments.data]);
  const visible = threads.filter((thread) => (tab === "open" ? !thread.root.resolved_at : Boolean(thread.root.resolved_at)));

  useEffect(() => {
    setTab("open");
    setAnchor(null);
    setReplyTo(null);
    setText("");
    setError(null);
    setMentionOpen(false);
  }, [docId]);

  const startDiscussion = () => {
    const next = selectionAnchor ?? captureDocAnchor(bodyElement() ?? null);
    if (!next) return toast.error(t("Docs.73"));
    setTab("open");
    setAnchor(next);
    setReplyTo(null);
    setText("");
    setError(null);
    setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 50);
  };

  const send = async () => {
    const raw = text.trim();
    const content = paseoMode ? displayMentions(raw) : raw;
    if (!content) return;
    setBusy("send");
    setError(null);
    const result = await api({
      method: "POST",
      path: `/api/docs/${docId}/comments`,
      body: {
        content,
        ...(replyTo ? { parent_id: replyTo.id } : anchor ? { anchor_quote: anchor.quote, anchor_prefix: anchor.prefix, anchor_suffix: anchor.suffix } : {}),
      },
    });
    setBusy(null);
    if (!result.ok) return setError(result.error ?? t("Docs.75"));
    setText("");
    setAnchor(null);
    setReplyTo(null);
    onAnchorConsumed();
    comments.refresh();
    runs.refresh();
    invalidate();
  };

  const setResolution = async (comment: DocComment, resolve: boolean) => {
    setBusy(comment.id);
    const result = await api({
      method: "POST",
      path: `/api/docs/${docId}/comments/${comment.id}/${resolve ? "resolve" : "reopen"}`,
    });
    setBusy(null);
    if (!result.ok) return toast.error(result.error ?? t("Docs.102"));
    comments.refresh();
  };

  const removeComment = async (comment: DocComment) => {
    setBusy(comment.id);
    const result = await api({ method: "DELETE", path: `/api/docs/${docId}/comments/${comment.id}` });
    setBusy(null);
    if (!result.ok) return toast.error(result.error ?? t("Docs.103"));
    comments.refresh();
  };

  const cancelRun = async (run: DocTaskRun) => {
    if (paseoMode) return;
    setBusy(run.id);
    const result = await api({ method: "POST", path: `/api/tasks/${run.id}/cancel` });
    setBusy(null);
    if (!result.ok) return toast.error(result.error ?? t("Docs.81"));
    runs.refresh();
  };

  const runsFor = (threadId: string) =>
    paseoMode ? [] : (runs.data ?? []).filter((run) => run.doc_thread_id === threadId);

  return (
    <View
      style={[
        compact
          ? { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, zIndex: 20 }
          : { width: 330, borderLeftWidth: 1, borderLeftColor: ui.c.line },
        { backgroundColor: ui.c.canvas, minHeight: 0 },
      ]}
    >
      <View style={[ui.s.row, { gap: 6, paddingHorizontal: 12, paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: ui.c.line }]}>
        <Text style={[ui.s.h2, { flex: 1 }]}>{t("Docs.61")}</Text>
        <Btn ui={ui} label={t("Docs.61")} icon="Quote" disabled={!canAnchor} onPress={startDiscussion} />
        <IconBtn ui={ui} icon="X" label={t("Docs.15")} onPress={onClose} size={16} />
      </View>
      <ScrollView ref={listRef} style={{ flex: 1, minHeight: 0 }} contentContainerStyle={{ padding: 10, gap: 8, paddingBottom: 24 }}>
        {!canAnchor ? <Text style={ui.s.tiny}>{t("Docs.74")}</Text> : null}
        <Chips
          ui={ui}
          options={[
            { value: "open", label: `${t("Docs.62")} ${threads.filter((thread) => !thread.root.resolved_at).length}` },
            { value: "resolved", label: `${t("Docs.63")} ${threads.filter((thread) => thread.root.resolved_at).length}` },
          ]}
          value={tab}
          onChange={(value) => setTab(value)}
        />
        {comments.error ? <ErrorNote ui={ui} message={comments.error} onRetry={comments.refresh} /> : null}
        {comments.loading && !comments.data ? <LoadingRow ui={ui} label={t("Docs.37")} /> : null}
        {!comments.loading && visible.length === 0 ? (
          <Text style={[ui.s.tiny, { paddingVertical: 12 }]}>{tab === "open" ? t("Docs.64") : t("Docs.65")}</Text>
        ) : null}
        {visible.map((thread) => (
          <View
            key={thread.root.id}
            style={[
              ui.s.card,
              { padding: 10, gap: 8 },
            ]}
          >
            {thread.root.anchor_quote ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("Docs.72", { a: thread.root.anchor_quote.slice(0, 40) })}
                onPress={() => revealDocQuote(thread.root.anchor_quote)}
                style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
                  { borderLeftWidth: 3, borderLeftColor: ui.c.accent, paddingLeft: 7, paddingVertical: 2, borderRadius: 3 },
                  hovered && { backgroundColor: ui.c.fillHover },
                  pressed && ui.s.pressed,
                ]}
              >
                <Text numberOfLines={2} style={{ color: ui.c.muted, fontSize: 11.5, fontStyle: "italic" }}>
                  {thread.root.anchor_quote}
                </Text>
              </Pressable>
            ) : null}
            <CommentMessage
              ui={ui}
              comment={thread.root}
              author={actors.name(thread.root.author_type, thread.root.author_id)}
              canDelete={thread.root.author_id === user?.id}
              busy={busy === thread.root.id}
              onDelete={() => setDeleteComment(thread.root)}
            />
            {thread.replies.map((reply) => (
              <View key={reply.id} style={{ paddingLeft: 10 }}>
                <CommentMessage
                  ui={ui}
                  comment={reply}
                  author={actors.name(reply.author_type, reply.author_id)}
                  canDelete={reply.author_id === user?.id}
                  busy={busy === reply.id}
                  onDelete={() => setDeleteComment(reply)}
                />
              </View>
            ))}
            {runsFor(thread.root.id).map((run) => (
              <View key={run.id} style={[ui.s.row, { gap: 6, flexWrap: "wrap" }]}>
                <Icon name="Bot" size={12} color={ui.c.muted} />
                <Text style={ui.s.tiny}>{actors.name("agent", run.agent_id)}</Text>
                <Text style={[ui.s.tiny, { color: run.status === "failed" ? ui.c.danger : run.status === "completed" ? ui.c.success : ui.c.accent }]}>
                  {run.error || run.failure_reason || runStatusLabel(run.status)}
                </Text>
                {run.can_cancel && !paseoMode ? (
                  <Btn ui={ui} label={t("Docs.80")} busy={busy === run.id} onPress={() => setStopRun(run)} />
                ) : null}
              </View>
            ))}
            <View style={[ui.s.row, { gap: 4, flexWrap: "wrap" }]}>
              <Btn ui={ui} label={t("Docs.66")} icon="Reply" onPress={() => { setReplyTo(thread.root); setAnchor(null); setText(""); setError(null); }} />
              {!thread.root.resolved_at ? (
                <Btn ui={ui} label={t("Docs.69")} icon="Check" onPress={() => void setResolution(thread.root, true)} busy={busy === thread.root.id} />
              ) : (
                <Btn ui={ui} label={t("Docs.70")} icon="RotateCcw" onPress={() => void setResolution(thread.root, false)} busy={busy === thread.root.id} />
              )}
            </View>
            {replyTo?.id === thread.root.id ? (
              <CommentComposer
                ui={ui}
                text={text}
                onChangeText={setText}
                busy={busy === "send"}
                error={error}
                mentionOpen={mentionOpen}
                allowMentions={!paseoMode}
                agents={actors.agents}
                onMention={() => setMentionOpen((open) => !open)}
                onPickAgent={(agent) => {
                  setText((value) => `${value}${value && !value.endsWith(" ") ? " " : ""}${agentMention(agent)} `);
                  setMentionOpen(false);
                }}
                onCancel={() => { setReplyTo(null); setText(""); setError(null); }}
                onSend={() => void send()}
              />
            ) : null}
          </View>
        ))}
        {anchor ? (
          <View style={[ui.s.card, { padding: 10, gap: 8 }]}>
            <View style={{ borderLeftWidth: 3, borderLeftColor: ui.c.accent, paddingLeft: 7 }}>
              <Text numberOfLines={3} style={{ color: ui.c.muted, fontSize: 11.5, fontStyle: "italic" }}>
                {anchor.quote}
              </Text>
            </View>
            <CommentComposer
              ui={ui}
              text={text}
              onChangeText={setText}
              busy={busy === "send"}
              error={error}
              mentionOpen={mentionOpen}
              allowMentions={!paseoMode}
              agents={actors.agents}
              onMention={() => setMentionOpen((open) => !open)}
              onPickAgent={(agent) => {
                setText((value) => `${value}${value && !value.endsWith(" ") ? " " : ""}${agentMention(agent)} `);
                setMentionOpen(false);
              }}
              onCancel={() => { setAnchor(null); setText(""); setError(null); onAnchorConsumed(); }}
              onSend={() => void send()}
            />
          </View>
        ) : null}
      </ScrollView>
      <Modal
        title={t("Docs.71")}
        icon={<Icon name="Trash2" size={16} color={ui.c.danger} />}
        open={Boolean(deleteComment)}
        onOpenChange={(next) => { if (!next) setDeleteComment(null); }}
      >
        <Modal.Content>
          <View style={{ gap: 12 }}>
            <Text style={ui.s.body}>{deleteComment?.parent_id ? t("Docs.100") : t("Docs.105")}</Text>
            <View style={[ui.s.row, { justifyContent: "flex-end", gap: 8 }]}>
              <Btn ui={ui} label={t("Docs.15")} onPress={() => setDeleteComment(null)} />
              <Btn
                ui={ui}
                label={t("Docs.6")}
                tone="danger"
                busy={Boolean(deleteComment && busy === deleteComment.id)}
                onPress={() => {
                  if (!deleteComment) return;
                  const target = deleteComment;
                  setDeleteComment(null);
                  void removeComment(target);
                }}
              />
            </View>
          </View>
        </Modal.Content>
      </Modal>
      <Modal
        title={t("Docs.80")}
        icon={<Icon name="Square" size={16} color={ui.c.warning} />}
        open={Boolean(stopRun) && !paseoMode}
        onOpenChange={(next) => { if (!next) setStopRun(null); }}
      >
        <Modal.Content>
          <View style={{ gap: 12 }}>
            <Text style={ui.s.body}>{t("Docs.101")}</Text>
            <View style={[ui.s.row, { justifyContent: "flex-end", gap: 8 }]}>
              <Btn ui={ui} label={t("Docs.15")} onPress={() => setStopRun(null)} />
              <Btn
                ui={ui}
                label={t("Docs.80")}
                tone="danger"
                busy={Boolean(stopRun && busy === stopRun.id)}
                onPress={() => {
                  if (!stopRun) return;
                  const target = stopRun;
                  setStopRun(null);
                  void cancelRun(target);
                }}
              />
            </View>
          </View>
        </Modal.Content>
      </Modal>
    </View>
  );
}

function runStatusLabel(status: string): string {
  if (status === "queued" || status === "dispatched") return t("Docs.77");
  if (status === "completed") return t("Docs.79");
  if (status === "failed" || status === "cancelled") return t("Docs.78");
  return t("Docs.76");
}

function agentMention(agent: Agent): string {
  const label = agent.name.replace(/[\[\]\r\n]/g, " ").trim() || t("AgentDetail.23");
  return `[@${label}](mention://agent/${agent.id})`;
}

function CommentMessage({
  ui,
  comment,
  author,
  canDelete,
  busy,
  onDelete,
}: {
  ui: Ui;
  comment: DocComment;
  author: string;
  canDelete: boolean;
  busy: boolean;
  onDelete(): void;
}) {
  return (
    <View style={{ gap: 3 }}>
      <View style={[ui.s.row, { gap: 6 }]}>
        <Text numberOfLines={1} style={{ color: ui.c.fg, fontSize: 12, fontWeight: "600" }}>{author}</Text>
        <Text style={{ color: ui.c.faint, fontSize: 10.5 }}>{relTime(comment.created_at)}</Text>
        <View style={ui.s.grow} />
        {canDelete ? <IconBtn ui={ui} icon="Trash2" label={t("Docs.71")} size={12} busy={busy} onPress={onDelete} /> : null}
      </View>
      <MarkdownWithHtml ui={ui} transformMarkdown={displayMentions}>
        {comment.content}
      </MarkdownWithHtml>
    </View>
  );
}

function CommentComposer({
  ui,
  text,
  onChangeText,
  busy,
  error,
  mentionOpen,
  allowMentions = true,
  agents,
  onMention,
  onPickAgent,
  onCancel,
  onSend,
}: {
  ui: Ui;
  text: string;
  onChangeText(value: string): void;
  busy: boolean;
  error: string | null;
  mentionOpen: boolean;
  allowMentions?: boolean;
  agents: Agent[];
  onMention(): void;
  onPickAgent(agent: Agent): void;
  onCancel(): void;
  onSend(): void;
}) {
  return (
    <View style={{ gap: 4 }}>
      {allowMentions && mentionOpen ? (
        <ScrollView style={{ maxHeight: 150, borderWidth: 1, borderColor: ui.c.border, borderRadius: 8 }}>
          {agents.length === 0 ? <Text style={[ui.s.tiny, { padding: 8 }]}>{t("AgentDetail.23")}</Text> : null}
          {agents.map((agent) => (
            <Pressable
              key={agent.id}
              accessibilityRole="button"
              accessibilityLabel={agent.name}
              onPress={() => onPickAgent(agent)}
              style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
                ui.s.menuItem,
                hovered && { backgroundColor: ui.c.fillHover },
                pressed && ui.s.pressed,
              ]}
            >
              <Icon name="Bot" size={13} color={ui.c.muted} />
              <Text numberOfLines={1} style={{ color: ui.c.fg, fontSize: 12 }}>{agent.name}</Text>
            </Pressable>
          ))}
        </ScrollView>
      ) : null}
      <TextInput
        value={text}
        onChangeText={onChangeText}
        multiline
        maxLength={20000}
        placeholder={allowMentions ? t("Docs.67") : t("PaseoPanel.100")}
        placeholderTextColor={ui.c.faint}
        style={[ui.s.input, { minHeight: 60, maxHeight: 160, fontSize: 13, padding: 8 }]}
      />
      {error ? <Text style={{ color: ui.c.danger, fontSize: 11.5 }}>{error}</Text> : null}
      <View style={[ui.s.row, { gap: 4 }]}>
        {allowMentions ? (
          <IconBtn ui={ui} icon="AtSign" label={t("Docs.67")} onPress={onMention} color={mentionOpen ? ui.c.brand : ui.c.muted} />
        ) : null}
        <View style={ui.s.grow} />
        <Btn ui={ui} label={t("Docs.15")} onPress={onCancel} />
        <Btn ui={ui} label={t("Docs.68")} icon="Send" tone="primary" busy={busy} disabled={!text.trim()} onPress={onSend} />
      </View>
    </View>
  );
}

function DocHistoryDialog({
  doc,
  open,
  onClose,
  onRestored,
}: {
  doc: Doc;
  open: boolean;
  onClose(): void;
  onRestored(doc: Doc): void;
}) {
  const ctx = useWorkbench();
  const { theme, compact, api, toast } = ctx;
  const ui = useUi(theme, compact);
  const [selected, setSelected] = useState<number | null>(null);
  const [preview, setPreview] = useState<DocVersion | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const list = useQuery<DocVersion[]>(
    api,
    open ? `/api/docs/${doc.id}/versions` : null,
    { select: (data) => asList<DocVersion>(data, "versions") },
    `${doc.id}:${open}`,
  );

  useEffect(() => {
    if (!open) {
      setSelected(null);
      setPreview(null);
      setError(null);
    }
  }, [open]);

  const loadVersion = async (number: number) => {
    setSelected(number);
    setLoading(true);
    setError(null);
    const result = await api({ method: "GET", path: `/api/docs/${doc.id}/versions/${number}` });
    setLoading(false);
    if (!result.ok) return setError(result.error ?? t("Docs.92"));
    setPreview(result.data as DocVersion);
  };

  const restore = async () => {
    if (!preview) return;
    setBusy(true);
    setError(null);
    const result = await api({
      method: "PATCH",
      path: `/api/docs/${doc.id}`,
      body: { base_revision: doc.revision, action: "restore", action_ref: preview.number },
    });
    setBusy(false);
    if (!result.ok) return setError(result.error ?? t("Docs.93"));
    toast.show(t("Docs.104"), { variant: "success" });
    onRestored(result.data as Doc);
  };

  return (
    <Modal
      title={t("Docs.56")}
      icon={<Icon name="History" size={16} color={ui.c.muted} />}
      open={open}
      onOpenChange={(next) => { if (!next) onClose(); }}
    >
      <Modal.Content>
        <View style={{ gap: 8 }}>
          {list.error ? <ErrorNote ui={ui} message={list.error} onRetry={list.refresh} /> : null}
          {list.loading && !list.data ? <LoadingRow ui={ui} label={t("Docs.37")} /> : null}
          <ScrollView style={{ maxHeight: 220, borderWidth: 1, borderColor: ui.c.border, borderRadius: 8 }}>
            {(list.data ?? []).map((version) => (
              <Pressable
                key={version.number}
                accessibilityRole="button"
                accessibilityLabel={`v${version.number}`}
                onPress={() => void loadVersion(version.number)}
                style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
                  { paddingHorizontal: 10, paddingVertical: 7, gap: 2 },
                  hovered && { backgroundColor: ui.c.fillHover },
                  pressed && ui.s.pressed,
                  selected === version.number && { backgroundColor: ui.c.fillStrong },
                ]}
              >
                <View style={[ui.s.row, { gap: 6 }]}>
                  <Text style={{ color: ui.c.fg, fontSize: 12, fontWeight: "500" }}>v{version.number}</Text>
                  <Text numberOfLines={1} style={{ flex: 1, color: ui.c.muted, fontSize: 11.5 }}>
                    {version.message || version.title || t("Docs.12")}
                  </Text>
                  <Text style={{ color: ui.c.faint, fontSize: 10.5 }}>{relTime(version.created_at)}</Text>
                </View>
              </Pressable>
            ))}
          </ScrollView>
          {selected !== null ? (
            <View style={{ gap: 6 }}>
              {loading ? <LoadingRow ui={ui} label={t("Docs.37")} /> : preview?.content ? (
                <ScrollView style={{ maxHeight: 220, borderWidth: 1, borderColor: ui.c.border, borderRadius: 8, padding: 10 }}>
                  <MarkdownWithHtml ui={ui}>{preview.content}</MarkdownWithHtml>
                </ScrollView>
              ) : (
                <Text style={ui.s.tiny}>{t("Docs.94")}</Text>
              )}
              {error ? <ErrorNote ui={ui} message={error} /> : null}
              <View style={[ui.s.row, { justifyContent: "flex-end", gap: 8 }]}>
                <Btn ui={ui} label={t("Docs.15")} onPress={onClose} />
                <Btn ui={ui} label={t("Docs.58")} icon="RotateCcw" tone="primary" busy={busy} disabled={!preview} onPress={() => void restore()} />
              </View>
            </View>
          ) : error ? <ErrorNote ui={ui} message={error} /> : null}
        </View>
      </Modal.Content>
    </Modal>
  );
}
