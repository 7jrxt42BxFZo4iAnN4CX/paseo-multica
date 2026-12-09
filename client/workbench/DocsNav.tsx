import { t } from "./i18n";
import { Icon, Modal } from "@getpaseo/plugin/client/ui";
import { useEffect, useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { asList, useQuery } from "./api";
import { Empty, ErrorNote, IconBtn, LoadingRow, useUi, type Ui } from "./bits";
import { useWorkbench } from "./context";
import { childDocs, childFolders } from "./docs";
import { DocDeleteDialog, DocMoveDialog, DocNameDialog, type DocNameForm, type DocTarget } from "./DocsDialogs";
import type { DocFolder, DocSearchHit, DocSummary } from "./model";

export function DocsNav() {
  return (
    <View style={{ paddingTop: 2 }}>
      <DocsTreePanel variant="sidebar" />
    </View>
  );
}

/** 知识库树：侧栏与窄屏首页共用；所有写操作都在这里收口。 */
export function DocsTreePanel({ variant }: { variant: "sidebar" | "page" }) {
  const ctx = useWorkbench();
  const { theme, compact, api, workspaceId, bump, page, params, navigate } = ctx;
  const ui = useUi(theme, compact);
  const key = `${workspaceId}:${bump}`;
  const [search, setSearch] = useState("");
  const [needle, setNeedle] = useState("");
  const [nameForm, setNameForm] = useState<DocNameForm | null>(null);
  const [menuFor, setMenuFor] = useState<DocTarget | null>(null);
  const [moveFor, setMoveFor] = useState<DocTarget | null>(null);
  const [deleteFor, setDeleteFor] = useState<DocTarget | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setNeedle(search.trim()), 250);
    return () => clearTimeout(timer);
  }, [search]);

  const tree = useQuery<{ folders: DocFolder[]; docs: DocSummary[] }>(
    api,
    "/api/docs",
    {
      select: (data) => ({
        folders: asList<DocFolder>(data, "folders"),
        docs: asList<DocSummary>(data, "docs"),
      }),
    },
    key,
  );
  const hits = useQuery<DocSearchHit[]>(
    api,
    needle ? "/api/docs/search" : null,
    { query: { q: needle, limit: 30 }, select: (data) => asList<DocSearchHit>(data, "docs") },
    `${key}:${needle}`,
  );
  const folders = tree.data?.folders ?? [];
  const docs = tree.data?.docs ?? [];

  const startCreate = (mode: "create-doc" | "create-folder", parentId: string | null) => {
    setNameForm({ mode, parentId });
  };

  const openMenu = (target: DocTarget) => {
    setMenuFor(target);
  };

  const menuAction = (action: "new-doc" | "new-folder" | "rename" | "move" | "delete") => {
    const target = menuFor;
    setMenuFor(null);
    if (!target) return;
    const parentId = target.kind === "folder" ? target.item.id : target.item.folder_id;
    if (action === "new-doc") return startCreate("create-doc", parentId);
    if (action === "new-folder") return startCreate("create-folder", parentId);
    if (action === "rename") {
      return setNameForm({
        mode: target.kind === "doc" ? "rename-doc" : "rename-folder",
        target,
      });
    }
    if (action === "move") return setMoveFor(target);
    setDeleteFor(target);
  };

  const header = (
    <View style={{ gap: 8 }}>
      <View style={[ui.s.row, { gap: 4 }]}>
        <Text style={{ flex: 1, color: ui.c.fg, fontSize: variant === "page" ? 20 : 15, fontWeight: "600" }}>
          {t("Docs.1")}
        </Text>
        <IconBtn ui={ui} icon="FolderPlus" label={t("Docs.3")} size={15} onPress={() => startCreate("create-folder", null)} />
        <IconBtn ui={ui} icon="Plus" label={t("Docs.2")} size={16} onPress={() => startCreate("create-doc", null)} />
      </View>
      <View
        style={[
          ui.s.row,
          {
            gap: 7,
            paddingHorizontal: 9,
            borderRadius: 9,
            borderWidth: 1,
            borderColor: ui.c.border,
            backgroundColor: ui.c.surface1,
            minHeight: 34,
          },
        ]}
      >
        <Icon name="Search" size={14} color={ui.c.muted} />
        <TextInput
          value={search}
          onChangeText={setSearch}
          placeholder={t("Docs.7")}
          placeholderTextColor={ui.c.muted}
          style={{ flex: 1, color: ui.c.fg, fontSize: 12.5, paddingVertical: 6 }}
          autoCapitalize="none"
          autoCorrect={false}
        />
        {search ? (
          <Pressable accessibilityRole="button" accessibilityLabel={t("Docs.15")} onPress={() => setSearch("")}>
            <Icon name="X" size={13} color={ui.c.muted} />
          </Pressable>
        ) : null}
      </View>
    </View>
  );

  const body = needle ? (
    <View style={{ paddingTop: 6, gap: 2 }}>
      {hits.loading && !hits.data ? <LoadingRow ui={ui} label={t("Docs.37")} /> : null}
      {hits.error ? <ErrorNote ui={ui} message={hits.error} onRetry={hits.refresh} /> : null}
      {!hits.loading && hits.data && hits.data.length === 0 ? (
        <Text style={[ui.s.tiny, { padding: 10 }]}>{t("Docs.32")}</Text>
      ) : null}
      {(hits.data ?? []).map((hit) => (
        <Pressable
          key={hit.id}
          accessibilityRole="button"
          accessibilityLabel={hit.title || t("Docs.12")}
          onPress={() => {
            setSearch("");
            navigate("docs", { id: hit.id });
          }}
          style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
            { paddingHorizontal: 8, paddingVertical: 6, borderRadius: 7, gap: 2 },
            hovered && { backgroundColor: ui.c.fillHover },
            pressed && ui.s.pressed,
            page === "docs" && params.id === hit.id && { backgroundColor: ui.c.fillStrong },
          ]}
        >
          <View style={[ui.s.row, { gap: 6 }]}>
            <Icon name="FileText" size={13} color={ui.c.muted} />
            <Text numberOfLines={1} style={{ flex: 1, color: ui.c.fg, fontSize: 12.5 }}>
              {hit.title || t("Docs.12")}
            </Text>
            <Text style={{ color: ui.c.faint, fontSize: 10 }}>
              {hit.match_source === "content" ? t("Docs.34") : t("Docs.33")}
            </Text>
          </View>
          {hit.matched_snippet ? (
            <Text numberOfLines={2} style={{ color: ui.c.muted, fontSize: 11, paddingLeft: 19 }}>
              {hit.matched_snippet}
            </Text>
          ) : null}
        </Pressable>
      ))}
    </View>
  ) : tree.loading && !tree.data ? (
    <LoadingRow ui={ui} label={t("Docs.37")} />
  ) : tree.error ? (
    <View style={{ paddingTop: 8 }}>
      <ErrorNote ui={ui} message={tree.error} onRetry={tree.refresh} />
    </View>
  ) : folders.length === 0 && docs.length === 0 ? (
    variant === "page" ? (
      <Empty
        ui={ui}
        icon="FileText"
        title={t("Docs.8")}
        description={t("Docs.9")}
        action={<BtnForCreate ui={ui} onCreate={() => startCreate("create-doc", null)} />}
      />
    ) : (
      <View style={{ padding: 10, gap: 4 }}>
        <Text style={ui.s.body}>{t("Docs.8")}</Text>
        <Text style={ui.s.tiny}>{t("Docs.9")}</Text>
      </View>
    )
  ) : (
    <TreeRows
      ui={ui}
      folders={folders}
      docs={docs}
      parentId={null}
      depth={0}
      selectedDocId={page === "docs" ? params.id ?? null : null}
      selectedFolderId={page === "docs" ? params.folderId ?? null : null}
      onOpenDoc={(id) => navigate("docs", { id })}
      onOpenFolder={(id) => navigate("docs", { folderId: id })}
      onMenu={openMenu}
    />
  );

  const content = (
    <View style={{ gap: 8, paddingTop: variant === "page" ? 2 : 0 }}>
      {header}
      {body}
    </View>
  );

  return (
    <>
      {content}
      <DocNameDialog form={nameForm} onClose={() => setNameForm(null)} />
      <DocMoveDialog target={moveFor} folders={folders} onClose={() => setMoveFor(null)} />
      <DocDeleteDialog target={deleteFor} onClose={() => setDeleteFor(null)} />
      <Modal
        title={t("Docs.18")}
        icon={<Icon name="MoreHorizontal" size={16} color={ui.c.muted} />}
        open={Boolean(menuFor)}
        onOpenChange={(next) => {
          if (!next) setMenuFor(null);
        }}
      >
        <Modal.Content>
          <View style={{ gap: 2 }}>
            <MenuRow
              ui={ui}
              icon="FilePlus2"
              label={menuFor?.kind === "folder" ? t("Docs.19") : t("Docs.106")}
              onPress={() => menuAction("new-doc")}
            />
            {menuFor?.kind === "folder" ? (
              <MenuRow ui={ui} icon="FolderPlus" label={t("Docs.20")} onPress={() => menuAction("new-folder")} />
            ) : null}
            <MenuRow ui={ui} icon="Pencil" label={t("Docs.4")} onPress={() => menuAction("rename")} />
            <MenuRow ui={ui} icon="FolderInput" label={t("Docs.5")} onPress={() => menuAction("move")} />
            <MenuRow ui={ui} icon="Trash2" label={t("Docs.6")} tone="danger" onPress={() => menuAction("delete")} />
          </View>
        </Modal.Content>
      </Modal>
    </>
  );
}

function BtnForCreate({ ui, onCreate }: { ui: Ui; onCreate(): void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("Docs.2")}
      onPress={onCreate}
      style={({ pressed }) => [
        {
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          borderRadius: 8,
          backgroundColor: ui.c.primary,
          paddingHorizontal: 12,
          paddingVertical: 7,
        },
        pressed && ui.s.pressed,
      ]}
    >
      <Icon name="Plus" size={14} color={ui.c.primaryFg} />
      <Text style={{ color: ui.c.primaryFg, fontSize: 12.5, fontWeight: "500" }}>{t("Docs.2")}</Text>
    </Pressable>
  );
}

function MenuRow({
  ui,
  icon,
  label,
  tone,
  onPress,
}: {
  ui: Ui;
  icon: string;
  label: string;
  tone?: "danger";
  onPress(): void;
}) {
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

function TreeRows({
  ui,
  folders,
  docs,
  parentId,
  depth,
  selectedDocId,
  selectedFolderId,
  onOpenDoc,
  onOpenFolder,
  onMenu,
}: {
  ui: Ui;
  folders: DocFolder[];
  docs: DocSummary[];
  parentId: string | null;
  depth: number;
  selectedDocId: string | null;
  selectedFolderId: string | null;
  onOpenDoc(id: string): void;
  onOpenFolder(id: string): void;
  onMenu(target: DocTarget): void;
}) {
  const children = childFolders(folders, parentId);
  const childDocList = childDocs(docs, parentId);
  return (
    <View>
      {children.map((folder) => (
        <FolderTreeRow
          key={folder.id}
          ui={ui}
          folder={folder}
          folders={folders}
          docs={docs}
          depth={depth}
          selectedDocId={selectedDocId}
          selectedFolderId={selectedFolderId}
          onOpenDoc={onOpenDoc}
          onOpenFolder={onOpenFolder}
          onMenu={onMenu}
        />
      ))}
      {childDocList.map((doc) => (
        <DocTreeRow
          key={doc.id}
          ui={ui}
          doc={doc}
          depth={depth}
          selected={doc.id === selectedDocId}
          onOpen={() => onOpenDoc(doc.id)}
          onMenu={() => onMenu({ kind: "doc", item: doc })}
        />
      ))}
    </View>
  );
}

function FolderTreeRow({
  ui,
  folder,
  folders,
  docs,
  depth,
  selectedDocId,
  selectedFolderId,
  onOpenDoc,
  onOpenFolder,
  onMenu,
}: {
  ui: Ui;
  folder: DocFolder;
  folders: DocFolder[];
  docs: DocSummary[];
  depth: number;
  selectedDocId: string | null;
  selectedFolderId: string | null;
  onOpenDoc(id: string): void;
  onOpenFolder(id: string): void;
  onMenu(target: DocTarget): void;
}) {
  const [open, setOpen] = useState(true);
  const selected = folder.id === selectedFolderId;
  return (
    <View>
      <View style={[ui.s.row, { minHeight: 30, paddingLeft: 2 + depth * 12, borderRadius: 7 }, selected && { backgroundColor: ui.c.fillStrong }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={open ? t("Docs.36") : t("Docs.35")}
          accessibilityState={{ expanded: open }}
          onPress={() => setOpen((value) => !value)}
          style={({ pressed }) => [{ width: 18, height: 26, alignItems: "center", justifyContent: "center" }, pressed && ui.s.pressed]}
        >
          <Icon name={open ? "ChevronDown" : "ChevronRight"} size={12} color={ui.c.faint} />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={folder.title || t("Docs.12")}
          onPress={() => onOpenFolder(folder.id)}
          style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
            { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 5, borderRadius: 6 },
            hovered && { backgroundColor: ui.c.fillHover },
            pressed && ui.s.pressed,
          ]}
        >
          <Icon name={open ? "FolderOpen" : "Folder"} size={14} color={ui.c.muted} />
          <Text numberOfLines={1} style={{ flex: 1, color: ui.c.fg, fontSize: 12.5, fontWeight: selected ? "500" : "400" }}>
            {folder.title || t("Docs.12")}
          </Text>
        </Pressable>
        <IconBtn ui={ui} icon="MoreHorizontal" label={t("Docs.18")} size={14} onPress={() => onMenu({ kind: "folder", item: folder })} />
      </View>
      {open ? (
        <TreeRows
          ui={ui}
          folders={folders}
          docs={docs}
          parentId={folder.id}
          depth={depth + 1}
          selectedDocId={selectedDocId}
          selectedFolderId={selectedFolderId}
          onOpenDoc={onOpenDoc}
          onOpenFolder={onOpenFolder}
          onMenu={onMenu}
        />
      ) : null}
    </View>
  );
}

function DocTreeRow({
  ui,
  doc,
  depth,
  selected,
  onOpen,
  onMenu,
}: {
  ui: Ui;
  doc: DocSummary;
  depth: number;
  selected: boolean;
  onOpen(): void;
  onMenu(): void;
}) {
  return (
    <View style={[ui.s.row, { minHeight: 30, paddingLeft: 2 + depth * 12, borderRadius: 7 }, selected && { backgroundColor: ui.c.fillStrong }]}>
      <View style={{ width: 18 }} />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={doc.title || t("Docs.12")}
        accessibilityState={{ selected }}
        onPress={onOpen}
        style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
          { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 5, borderRadius: 6 },
          hovered && !selected && { backgroundColor: ui.c.fillHover },
          pressed && ui.s.pressed,
        ]}
      >
        <Icon name="FileText" size={13.5} color={selected ? ui.c.fg : ui.c.muted} />
        <Text
          numberOfLines={1}
          style={{ flex: 1, color: ui.c.fg, fontSize: 12.5, fontWeight: selected ? "500" : "400" }}
        >
          {doc.title || t("Docs.12")}
        </Text>
      </Pressable>
      <IconBtn ui={ui} icon="MoreHorizontal" label={t("Docs.18")} size={14} onPress={onMenu} />
    </View>
  );
}
