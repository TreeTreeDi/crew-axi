import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Plus, X } from "kubai-icons-react/line";
import { MarkdownView } from "@/components/MarkdownView";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { SegmentedControl } from "@/components/ui/segmented-control";
import {
  apiCreateSop,
  apiDeleteSop,
  apiDuplicateSop,
  apiFetchSop,
  apiFetchSops,
  apiPreviewMarkdown,
  apiSetDefaultSop,
  apiUpdateSop,
  type SopDeliveryMode,
  type SopDetail,
  type SopListItem,
  type SopSource,
} from "@/lib/api";
import type { Translator } from "@/lib/i18n";

const KNOWN_REQUIRES = ["screenshots", "dev_url"] as const;

export const FIXTURE_SOPS: SopListItem[] = [
  {
    id: "development",
    name: "Development",
    description: "Implement a user-visible change end to end.",
    requires: ["screenshots", "dev_url"],
    delivery_mode: "inbox",
    source: "global",
    isDefault: true,
    overridden: false,
  },
  {
    id: "bugfix",
    name: "Bugfix",
    description: "Reproduce and fix a defect.",
    requires: ["screenshots", "dev_url"],
    delivery_mode: "inbox",
    source: "global",
    isDefault: false,
    overridden: false,
  },
  {
    id: "review",
    name: "Review",
    description: "Read-only review. No delivery artifacts.",
    requires: [],
    delivery_mode: "direct",
    source: "global",
    isDefault: false,
    overridden: false,
  },
];

const FIXTURE_BODIES: Record<string, string> = {
  development: "# Development\n\nShip a working slice with screenshots and a live URL.\n",
  bugfix: "# Bugfix\n\nReproduce, patch the cause, prove the fix.\n",
  review: "# Review\n\nRead-only. Lead with approve / request changes / block.\n",
};

interface SopViewProps {
  demo?: boolean;
  onToast: (msg: string) => void;
  t: Translator;
}

interface SopForm {
  id: string;
  name: string;
  description: string;
  requires: string[];
  delivery_mode: SopDeliveryMode;
  body: string;
  scope: SopSource;
}

function emptyForm(): SopForm {
  return {
    id: "",
    name: "",
    description: "",
    requires: [],
    delivery_mode: "inbox",
    body: "",
    scope: "global",
  };
}

function deliveryLabel(mode: SopDeliveryMode, t: Translator): string {
  if (mode === "direct") return t("sopDeliveryDirect");
  if (mode === "on_demand") return t("sopDeliveryOnDemand");
  return t("sopDeliveryInbox");
}

function requireLabel(id: string, t: Translator): string {
  if (id === "screenshots") return t("sopRequireScreenshots");
  if (id === "dev_url") return t("sopRequireDevUrl");
  return id;
}

export function SopView({ demo = false, onToast, t }: SopViewProps) {
  const [items, setItems] = useState<SopListItem[]>(demo ? FIXTURE_SOPS : []);
  const [loading, setLoading] = useState(!demo);
  const [mode, setMode] = useState<"list" | "edit">("list");
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState<SopForm>(emptyForm);
  const [originalId, setOriginalId] = useState<string | null>(null);
  const [previewHtml, setPreviewHtml] = useState("");
  const [saving, setSaving] = useState(false);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [requireDraft, setRequireDraft] = useState("");
  const previewTimer = useRef<number | undefined>(undefined);

  const loadList = async () => {
    if (demo) {
      setItems(FIXTURE_SOPS);
      setLoading(false);
      return;
    }
    try {
      const data = await apiFetchSops();
      setItems(data.sops);
    } catch (e) {
      onToast(e instanceof Error ? e.message : t("sopLoadFailed"));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadList();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [demo]);

  useEffect(() => {
    window.clearTimeout(previewTimer.current);
    const body = form.body;
    if (!body.trim()) {
      setPreviewHtml("");
      return;
    }
    if (demo) {
      setPreviewHtml("");
      return;
    }
    previewTimer.current = window.setTimeout(() => {
      void apiPreviewMarkdown(body).then(setPreviewHtml);
    }, 220);
    return () => window.clearTimeout(previewTimer.current);
  }, [form.body, demo]);

  const openCreate = () => {
    setCreating(true);
    setOriginalId(null);
    setForm(emptyForm());
    setPreviewHtml("");
    setMode("edit");
  };

  const openEdit = async (item: SopListItem) => {
    setCreating(false);
    setOriginalId(item.id);
    if (demo) {
      setForm({
        id: item.id,
        name: item.name,
        description: item.description,
        requires: [...item.requires],
        delivery_mode: item.delivery_mode,
        body: FIXTURE_BODIES[item.id] ?? "",
        scope: item.source,
      });
      setMode("edit");
      return;
    }
    try {
      const detail = await apiFetchSop(item.id, item.source);
      setForm({
        id: detail.id,
        name: detail.name,
        description: detail.description,
        requires: [...detail.requires],
        delivery_mode: detail.delivery_mode,
        body: detail.body,
        scope: detail.source,
      });
      setPreviewHtml(detail.previewHtml);
      setMode("edit");
    } catch (e) {
      onToast(e instanceof Error ? e.message : t("sopLoadFailed"));
    }
  };

  const backToList = () => {
    setMode("list");
    setCreating(false);
    setOriginalId(null);
    setForm(emptyForm());
  };

  const toggleRequire = (id: string) => {
    setForm((prev) => ({
      ...prev,
      requires: prev.requires.includes(id)
        ? prev.requires.filter((x) => x !== id)
        : [...prev.requires, id],
    }));
  };

  const addCustomRequire = () => {
    const next = requireDraft.trim().toLowerCase().replace(/[^a-z0-9_]/g, "");
    if (!next) return;
    setForm((prev) => ({
      ...prev,
      requires: prev.requires.includes(next) ? prev.requires : [...prev.requires, next],
    }));
    setRequireDraft("");
  };

  const saveForm = async () => {
    if (saving) return;
    setSaving(true);
    try {
      if (demo) {
        const nextItem: SopListItem = {
          id: form.id.trim().toLowerCase(),
          name: form.name.trim(),
          description: form.description.trim(),
          requires: form.requires,
          delivery_mode: form.delivery_mode,
          source: form.scope,
          isDefault: items.find((s) => s.id === form.id)?.isDefault ?? false,
          overridden: form.scope === "project",
        };
        setItems((prev) => {
          const without = prev.filter((s) => s.id !== nextItem.id && s.id !== originalId);
          return [...without, nextItem];
        });
        onToast(creating ? t("sopCreated", { id: nextItem.id }) : t("sopSaved", { id: nextItem.id }));
        backToList();
        return;
      }
      let saved: SopDetail;
      if (creating) {
        saved = await apiCreateSop(form);
        onToast(t("sopCreated", { id: saved.id }));
      } else {
        saved = await apiUpdateSop(originalId ?? form.id, form);
        onToast(t("sopSaved", { id: saved.id }));
      }
      await loadList();
      backToList();
    } catch (e) {
      onToast(e instanceof Error ? e.message : t("sopSaveFailed"));
    } finally {
      setSaving(false);
    }
  };

  const duplicateItem = async (item: SopListItem) => {
    try {
      if (demo) {
        const id = `${item.id}-copy`;
        setItems((prev) => [
          ...prev,
          { ...item, id, isDefault: false, name: `${item.name} copy` },
        ]);
        onToast(t("sopDuplicated", { id }));
        return;
      }
      const saved = await apiDuplicateSop(item.id, undefined, item.source);
      onToast(t("sopDuplicated", { id: saved.id }));
      await loadList();
    } catch (e) {
      onToast(e instanceof Error ? e.message : t("sopSaveFailed"));
    }
  };

  const setDefault = async (item: SopListItem) => {
    try {
      if (demo) {
        setItems((prev) => prev.map((s) => ({ ...s, isDefault: s.id === item.id })));
        onToast(t("sopDefaultSet", { id: item.id }));
        return;
      }
      if (item.isDefault) {
        await apiSetDefaultSop(null);
        onToast(t("sopDefaultCleared"));
      } else {
        await apiSetDefaultSop(item.id);
        onToast(t("sopDefaultSet", { id: item.id }));
      }
      await loadList();
    } catch (e) {
      onToast(e instanceof Error ? e.message : t("sopSaveFailed"));
    }
  };

  const confirmDelete = async () => {
    if (!deleteId) return;
    const target = items.find((s) => s.id === deleteId);
    try {
      if (demo) {
        setItems((prev) => prev.filter((s) => s.id !== deleteId));
        onToast(t("sopDeleted", { id: deleteId }));
      } else {
        const data = await apiDeleteSop(deleteId, target?.source);
        setItems(data.sops);
        onToast(t("sopDeleted", { id: deleteId }));
      }
      if (originalId === deleteId) backToList();
    } catch (e) {
      onToast(e instanceof Error ? e.message : t("sopSaveFailed"));
    } finally {
      setDeleteId(null);
    }
  };

  const knownSet = useMemo(() => new Set<string>(KNOWN_REQUIRES), []);

  if (mode === "edit") {
    return (
      <div className="sop-panel">
        <div className="sop-editor-head">
          <Button variant="ghost" size="sm" onClick={backToList}>
            <ArrowLeft size={12} trigger="parent" />
            {t("back")}
          </Button>
          <span className="sop-editor-title">{creating ? t("sopNew") : t("sopEdit")}</span>
        </div>

        <div className="sop-form">
          <label className="sop-field">
            <span>{t("sopId")}</span>
            <Input
              value={form.id}
              disabled={!creating}
              placeholder={t("sopIdPlaceholder")}
              onChange={(e) => setForm((p) => ({ ...p, id: e.target.value }))}
            />
          </label>
          <label className="sop-field">
            <span>{t("sopName")}</span>
            <Input
              value={form.name}
              placeholder={t("sopNamePlaceholder")}
              onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
            />
          </label>
          <label className="sop-field sop-field-wide">
            <span>{t("sopDescription")}</span>
            <Input
              value={form.description}
              placeholder={t("sopDescPlaceholder")}
              onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))}
            />
          </label>
          <div className="sop-field">
            <span>{t("sopScope")}</span>
            <SegmentedControl<SopSource>
              label={t("sopScope")}
              value={form.scope}
              onValueChange={(scope) => setForm((p) => ({ ...p, scope }))}
              options={[
                { value: "global", label: t("sopGlobal") },
                { value: "project", label: t("sopProject") },
              ]}
            />
          </div>
          <div className="sop-field sop-field-wide">
            <span>{t("sopDelivery")}</span>
            <SegmentedControl<SopDeliveryMode>
              label={t("sopDelivery")}
              value={form.delivery_mode}
              onValueChange={(delivery_mode) => setForm((p) => ({ ...p, delivery_mode }))}
              options={[
                { value: "direct", label: t("sopDeliveryDirect"), title: t("sopDeliveryDirectHint") },
                { value: "inbox", label: t("sopDeliveryInbox"), title: t("sopDeliveryInboxHint") },
                { value: "on_demand", label: t("sopDeliveryOnDemand"), title: t("sopDeliveryOnDemandHint") },
              ]}
            />
          </div>
          <div className="sop-field sop-field-wide">
            <span>{t("sopRequires")}</span>
            <div className="sop-requires">
              {KNOWN_REQUIRES.map((id) => (
                <button
                  key={id}
                  type="button"
                  className={`sop-chip ${form.requires.includes(id) ? "on" : ""}`}
                  onClick={() => toggleRequire(id)}
                >
                  {requireLabel(id, t)}
                </button>
              ))}
              {form.requires
                .filter((id) => !knownSet.has(id))
                .map((id) => (
                  <button
                    key={id}
                    type="button"
                    className="sop-chip on"
                    onClick={() => toggleRequire(id)}
                  >
                    {id}
                    <X size={10} trigger="parent" />
                  </button>
                ))}
              <div className="sop-require-add">
                <Input
                  value={requireDraft}
                  placeholder={t("sopRequireAdd")}
                  onChange={(e) => setRequireDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addCustomRequire();
                    }
                  }}
                />
              </div>
            </div>
          </div>
        </div>

        <div className="sop-md-split">
          <label className="sop-md-pane">
            <span>{t("sopBody")}</span>
            <textarea
              className="sop-textarea"
              value={form.body}
              spellCheck={false}
              onChange={(e) => setForm((p) => ({ ...p, body: e.target.value }))}
            />
          </label>
          <div className="sop-md-pane">
            <span>{t("sopPreview")}</span>
            {previewHtml ? (
              <div className="sop-preview md-body md-compact" dangerouslySetInnerHTML={{ __html: previewHtml }} />
            ) : demo && form.body.trim() ? (
              <div className="sop-preview">
                <MarkdownView content={form.body} compact />
              </div>
            ) : (
              <div className="sop-preview sop-preview-empty">{t("sopNoPreview")}</div>
            )}
          </div>
        </div>

        <div className="sop-editor-foot">
          <Button variant="primary" onClick={() => void saveForm()} disabled={saving || !form.id.trim() || !form.name.trim()}>
            {saving ? t("saving") : creating ? t("sopCreate") : t("save")}
          </Button>
          {!creating && originalId && (
            <Button variant="destructive" onClick={() => setDeleteId(originalId)}>
              {t("sopDelete")}
            </Button>
          )}
        </div>

        <DeleteDialog
          open={deleteId !== null}
          id={deleteId}
          onOpenChange={(open) => {
            if (!open) setDeleteId(null);
          }}
          onConfirm={() => void confirmDelete()}
          t={t}
        />
      </div>
    );
  }

  return (
    <div className="sop-panel">
      <div className="sop-list-head">
        <span className="sop-list-title">{t("sopList")}</span>
        <Button size="sm" onClick={openCreate}>
          <Plus size={12} trigger="parent" />
          {t("sopNew")}
        </Button>
      </div>

      {loading ? (
        <div className="empty">
          <div className="empty-title">{t("loading")}</div>
        </div>
      ) : items.length === 0 ? (
        <div className="empty">
          <div className="empty-title">{t("sopEmpty")}</div>
          <div className="text-meta">{t("sopEmptyHint")}</div>
        </div>
      ) : (
        <div className="sop-list">
          {items.map((item) => (
            <div key={`${item.source}-${item.id}`} className="sop-card">
              <button type="button" className="sop-card-main" onClick={() => void openEdit(item)}>
                <div className="sop-card-top">
                  <span className="sop-card-name">{item.name}</span>
                  <span className="sop-card-id mono">{item.id}</span>
                  {item.isDefault && <Badge variant="live">{t("sopDefault")}</Badge>}
                  {item.overridden && <Badge variant="outline">{t("sopOverride")}</Badge>}
                  <Badge variant="outline">{deliveryLabel(item.delivery_mode, t)}</Badge>
                  <Badge variant="ghost">{item.source === "project" ? t("sopProject") : t("sopGlobal")}</Badge>
                </div>
                {item.description && <p className="sop-card-desc">{item.description}</p>}
                {item.requires.length > 0 && (
                  <div className="sop-card-requires">
                    {item.requires.map((req) => (
                      <span key={req} className="sop-chip on tiny">
                        {requireLabel(req, t)}
                      </span>
                    ))}
                  </div>
                )}
              </button>
              <div className="sop-card-acts">
                <Button variant="ghost" size="xs" onClick={() => void setDefault(item)}>
                  {item.isDefault ? t("sopClearDefault") : t("sopSetDefault")}
                </Button>
                <Button variant="ghost" size="xs" onClick={() => void duplicateItem(item)}>
                  {t("sopDuplicate")}
                </Button>
                <Button variant="ghost" size="xs" onClick={() => setDeleteId(item.id)}>
                  {t("sopDelete")}
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      <DeleteDialog
        open={deleteId !== null}
        id={deleteId}
        onOpenChange={(open) => {
          if (!open) setDeleteId(null);
        }}
        onConfirm={() => void confirmDelete()}
        t={t}
      />
    </div>
  );
}

function DeleteDialog({
  open,
  id,
  onOpenChange,
  onConfirm,
  t,
}: {
  open: boolean;
  id: string | null;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
  t: Translator;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("sopConfirmDelete")}</DialogTitle>
          <DialogDescription>{t("sopConfirmDeleteBody", { id: id ?? "" })}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t("cancel")}
          </Button>
          <Button variant="destructive" onClick={onConfirm}>
            {t("sopDelete")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
