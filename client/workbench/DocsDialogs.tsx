import { t } from "./i18n";
import { Icon, Modal } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useState } from "react";
import { Text, View } from "react-native";
import { Btn, ErrorNote, Field, Select, useUi } from "./bits";
import { useWorkbench } from "./context";
import { folderChoices, folderSelfAndDescendants } from "./docs";
import type { DocFolder, DocSummary } from "./model";

export type DocTarget = { kind: "doc"; item: DocSummary } | { kind: "folder"; item: DocFolder };

export type DocNameForm = {
  mode: "create-doc" | "create-folder" | "rename-doc" | "rename-folder";
  parentId?: string | null;
  target?: DocTarget;
};

function formTitle(form: DocNameForm): string {
  if (form.mode === "create-doc") return t("Docs.2");
  if (form.mode === "create-folder") return t("Docs.3");
  return t("Docs.4");
}

export function DocNameDialog({ form, onClose }: { form: DocNameForm | null; onClose(): void }) {
  const ctx = useWorkbench();
  const { theme, compact, api, invalidate, navigate } = ctx;
  const ui = useUi(theme, compact);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!form) return;
    setName(form.target?.item.title ?? "");
    setError(null);
  }, [form]);

  const submit = async () => {
    if (!form) return;
    const title = name.trim();
    if (!title) return setError(t("Docs.17"));
    setBusy(true);
    setError(null);
    let result;
    if (form.mode === "create-doc") {
      result = await api({ method: "POST", path: "/api/docs", body: { title, content: "", folder_id: form.parentId ?? null } });
    } else if (form.mode === "create-folder") {
      result = await api({ method: "POST", path: "/api/doc-folders", body: { title, parent_id: form.parentId ?? null } });
    } else if (form.mode === "rename-doc") {
      if (!form.target || form.target.kind !== "doc") return;
      result = await api({
        method: "PATCH",
        path: `/api/docs/${form.target.item.id}`,
        body: { title, base_revision: form.target.item.revision },
      });
    } else {
      if (!form.target || form.target.kind !== "folder") return;
      result = await api({ method: "PATCH", path: `/api/doc-folders/${form.target.item.id}`, body: { title } });
    }
    setBusy(false);
    if (!result?.ok) return setError(result?.error ?? t("Docs.31"));
    invalidate();
    if (form.mode === "create-doc") {
      const created = result.data as { id?: string } | null;
      if (created?.id) navigate("docs", { id: created.id, edit: "1" });
    }
    onClose();
  };

  return (
    <Modal
      title={form ? formTitle(form) : t("Docs.1")}
      icon={<Icon name="FileText" size={16} color={ui.c.muted} />}
      open={Boolean(form)}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <Modal.Content>
        <View style={{ gap: 12 }}>
          <Field
            ui={ui}
            label={form?.mode.includes("folder") ? t("Docs.98") : t("Docs.45")}
            value={name}
            onChangeText={setName}
            autoFocus
            maxLength={form?.mode.includes("folder") ? 200 : 300}
            placeholder={form?.mode.includes("folder") ? t("Docs.98") : t("Docs.12")}
          />
          {error ? <ErrorNote ui={ui} message={error} /> : null}
          <View style={[ui.s.row, { justifyContent: "flex-end", gap: 8 }]}>
            <Btn ui={ui} label={t("Docs.15")} onPress={onClose} />
            <Btn
              ui={ui}
              label={form?.target ? t("Docs.4") : t("Docs.16")}
              tone="primary"
              busy={busy}
              disabled={!name.trim()}
              onPress={() => void submit()}
            />
          </View>
        </View>
      </Modal.Content>
    </Modal>
  );
}

export function DocMoveDialog({
  target,
  folders,
  onClose,
}: {
  target: DocTarget | null;
  folders: readonly DocFolder[];
  onClose(): void;
}) {
  const ctx = useWorkbench();
  const { theme, compact, api, toast, invalidate } = ctx;
  const ui = useUi(theme, compact);
  const [destination, setDestination] = useState("__root__");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!target) return;
    const current = target.kind === "doc" ? target.item.folder_id : target.item.parent_id;
    setDestination(current ?? "__root__");
    setError(null);
  }, [target]);

  const choices = useMemo(() => {
    const exclude = target?.kind === "folder" ? folderSelfAndDescendants(folders, target.item.id) : undefined;
    return folderChoices(folders, exclude, t("Docs.23"));
  }, [folders, target]);

  const submit = async () => {
    if (!target) return;
    setBusy(true);
    setError(null);
    const root = destination === "__root__";
    const result =
      target.kind === "doc"
        ? await api({
            method: "POST",
            path: `/api/docs/${target.item.id}/move`,
            body: { folder_id: root ? null : destination },
          })
        : await api({
            method: "POST",
            path: `/api/doc-folders/${target.item.id}/move`,
            body: { parent_id: root ? null : destination },
          });
    setBusy(false);
    if (!result.ok) return setError(result.error ?? t("Docs.30"));
    invalidate();
    toast.show(t("Docs.96"), { variant: "success" });
    onClose();
  };

  return (
    <Modal
      title={target ? t("Docs.21", { a: target.item.title || t("Docs.12") }) : t("Docs.5")}
      icon={<Icon name="FolderInput" size={16} color={ui.c.muted} />}
      open={Boolean(target)}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <Modal.Content>
        <View style={{ gap: 12 }}>
          <View style={ui.s.gap6}>
            <Text style={ui.s.label}>{t("Docs.22")}</Text>
            <Select ui={ui} value={destination} options={choices} onChange={setDestination} />
          </View>
          {error ? <ErrorNote ui={ui} message={error} /> : null}
          <View style={[ui.s.row, { justifyContent: "flex-end", gap: 8 }]}>
            <Btn ui={ui} label={t("Docs.15")} onPress={onClose} />
            <Btn ui={ui} label={t("Docs.24")} tone="primary" busy={busy} onPress={() => void submit()} />
          </View>
        </View>
      </Modal.Content>
    </Modal>
  );
}

export function DocDeleteDialog({ target, onClose }: { target: DocTarget | null; onClose(): void }) {
  const ctx = useWorkbench();
  const { theme, compact, api, toast, invalidate, navigate, page, params } = ctx;
  const ui = useUi(theme, compact);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => setError(null), [target]);

  const remove = async () => {
    if (!target) return;
    setBusy(true);
    setError(null);
    const result = await api({
      method: "DELETE",
      path: target.kind === "doc" ? `/api/docs/${target.item.id}` : `/api/doc-folders/${target.item.id}`,
    });
    setBusy(false);
    if (!result.ok) {
      const message = result.code === "folder_not_empty" ? t("Docs.28", { a: target.item.title }) : result.error ?? t("Docs.29");
      return setError(message);
    }
    invalidate();
    toast.show(t("Docs.97"), { variant: "success" });
    if (target.kind === "doc" && page === "docs" && params.id === target.item.id) navigate("docs");
    if (target.kind === "folder" && page === "docs" && params.folderId === target.item.id) navigate("docs");
    onClose();
  };

  return (
    <Modal
      title={target?.kind === "folder" ? t("Docs.27") : t("Docs.25")}
      icon={<Icon name="Trash2" size={16} color={ui.c.danger} />}
      open={Boolean(target)}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <Modal.Content>
        <View style={{ gap: 12 }}>
          <Text style={ui.s.body}>
            {target?.kind === "folder"
              ? t("Docs.28", { a: target.item.title || t("Docs.12") })
              : t("Docs.26", { a: target?.item.title || t("Docs.12") })}
          </Text>
          {error ? <ErrorNote ui={ui} message={error} /> : null}
          <View style={[ui.s.row, { justifyContent: "flex-end", gap: 8 }]}>
            <Btn ui={ui} label={t("Docs.15")} onPress={onClose} />
            <Btn ui={ui} label={t("Docs.6")} tone="danger" busy={busy} onPress={() => void remove()} />
          </View>
        </View>
      </Modal.Content>
    </Modal>
  );
}
