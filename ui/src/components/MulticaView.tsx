import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  EMPTY_MULTICA,
  apiFetchMulticaConfig,
  apiSaveMulticaConfig,
  apiTestMulticaConnection,
  type MulticaConfig,
  type MulticaConnectionResult,
} from "@/lib/api";
import type { Translator } from "@/lib/i18n";

export const FIXTURE_MULTICA: MulticaConfig = {
  enabled: false,
  server_url: "",
  workspace: "",
};

interface MulticaViewProps {
  demo?: boolean;
  onToast: (msg: string) => void;
  t: Translator;
}

function asForm(cfg: MulticaConfig): MulticaConfig {
  return {
    enabled: cfg.enabled === true,
    cli_bin: cfg.cli_bin ?? "",
    server_url: cfg.server_url ?? "",
    workspace: cfg.workspace ?? "",
    default_project: cfg.default_project ?? "",
    default_agent: cfg.default_agent ?? "",
    issue_template: cfg.issue_template ?? "",
  };
}

function toPayload(form: MulticaConfig): MulticaConfig {
  const out: MulticaConfig = { enabled: form.enabled === true };
  const cli_bin = form.cli_bin?.trim();
  const server_url = form.server_url?.trim();
  const workspace = form.workspace?.trim();
  const default_project = form.default_project?.trim();
  const default_agent = form.default_agent?.trim();
  const issue_template = form.issue_template?.trim();
  if (cli_bin) out.cli_bin = cli_bin;
  if (server_url) out.server_url = server_url;
  if (workspace) out.workspace = workspace;
  if (default_project) out.default_project = default_project;
  if (default_agent) out.default_agent = default_agent;
  if (issue_template) out.issue_template = issue_template;
  return out;
}

export function MulticaView({ demo = false, onToast, t }: MulticaViewProps) {
  const [form, setForm] = useState<MulticaConfig>(asForm(demo ? FIXTURE_MULTICA : EMPTY_MULTICA));
  const [loading, setLoading] = useState(!demo);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState<MulticaConnectionResult | null>(null);

  useEffect(() => {
    if (demo) return;
    let cancelled = false;
    void (async () => {
      try {
        const cfg = await apiFetchMulticaConfig();
        if (!cancelled) setForm(asForm(cfg));
      } catch (e) {
        if (!cancelled) onToast(e instanceof Error ? e.message : t("multicaLoadFailed"));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [demo, onToast, t]);

  const patch = (partial: Partial<MulticaConfig>) => {
    setForm((prev) => ({ ...prev, ...partial }));
    setTest(null);
  };

  const handleSave = async () => {
    if (saving) return;
    if (demo) {
      onToast(t("multicaSaved"));
      return;
    }
    setSaving(true);
    try {
      const saved = await apiSaveMulticaConfig(toPayload(form));
      setForm(asForm(saved));
      onToast(t("multicaSaved"));
    } catch (e) {
      onToast(e instanceof Error ? e.message : t("multicaSaveFailed"));
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    if (testing) return;
    if (demo) {
      setTest({
        ok: true,
        cli_found: true,
        cli_version: "0.11.23",
        server_reachable: true,
        workspace: form.workspace || "demo",
        message: "Multica CLI connected · v0.11.23 · workspace demo",
      });
      return;
    }
    setTesting(true);
    try {
      const result = await apiTestMulticaConnection(toPayload(form));
      setTest(result);
    } catch (e) {
      setTest({
        ok: false,
        cli_found: false,
        message: e instanceof Error ? e.message : t("multicaTestFail"),
      });
    } finally {
      setTesting(false);
    }
  };

  if (loading) {
    return (
      <div className="empty">
        <div className="empty-title">{t("loading")}</div>
      </div>
    );
  }

  return (
    <div className="multica-panel">
      <div className="multica-enable">
        <Switch
          checked={form.enabled}
          onCheckedChange={(checked) => patch({ enabled: checked })}
          aria-label={t("multicaEnable")}
        />
        <div className="multica-enable-copy">
          <span className="multica-enable-title">{t("multicaEnable")}</span>
          <p className="multica-note">{t("multicaStandalone")}</p>
        </div>
      </div>

      <div className="sop-form">
        <label className="sop-field">
          <span>{t("multicaServerUrl")}</span>
          <Input
            value={form.server_url ?? ""}
            placeholder="https://api.multica.ai"
            onChange={(e) => patch({ server_url: e.target.value })}
            autoComplete="off"
          />
        </label>
        <label className="sop-field">
          <span>{t("multicaWorkspace")}</span>
          <Input
            value={form.workspace ?? ""}
            placeholder={t("multicaWorkspaceHint")}
            onChange={(e) => patch({ workspace: e.target.value })}
            autoComplete="off"
          />
        </label>
        <label className="sop-field">
          <span>{t("multicaDefaultProject")}</span>
          <Input
            value={form.default_project ?? ""}
            placeholder={t("multicaProjectHint")}
            onChange={(e) => patch({ default_project: e.target.value })}
            autoComplete="off"
          />
        </label>
        <label className="sop-field">
          <span>{t("multicaDefaultAgent")}</span>
          <Input
            value={form.default_agent ?? ""}
            placeholder={t("multicaAgentHint")}
            onChange={(e) => patch({ default_agent: e.target.value })}
            autoComplete="off"
          />
        </label>
        <label className="sop-field sop-field-wide">
          <span>{t("multicaIssueTemplate")}</span>
          <textarea
            className="sop-textarea multica-template"
            value={form.issue_template ?? ""}
            placeholder={t("multicaTemplateHint")}
            onChange={(e) => patch({ issue_template: e.target.value })}
            rows={6}
          />
        </label>
      </div>

      <details className="multica-advanced">
        <summary>{t("multicaAdvanced")}</summary>
        <label className="sop-field">
          <span>{t("multicaCliBin")}</span>
          <Input
            value={form.cli_bin ?? ""}
            placeholder="multica"
            onChange={(e) => patch({ cli_bin: e.target.value })}
            autoComplete="off"
          />
          <p className="multica-note">{t("multicaCliBinHint")}</p>
        </label>
      </details>

      <div className="multica-actions">
        <Button variant="primary" onClick={() => void handleSave()} disabled={saving}>
          {saving ? t("saving") : t("save")}
        </Button>
        <Button onClick={() => void handleTest()} disabled={testing}>
          {testing ? t("multicaTesting") : t("multicaTest")}
        </Button>
      </div>

      {test && (
        <div
          className={`multica-status ${test.ok ? "ok" : "fail"}`}
          role="status"
          aria-live="polite"
        >
          <strong>{test.ok ? t("multicaTestPass") : t("multicaTestFail")}</strong>
          <p>{test.message}</p>
          {test.details && <pre>{test.details}</pre>}
        </div>
      )}
    </div>
  );
}
