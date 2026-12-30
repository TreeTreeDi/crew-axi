import { useMemo, useState } from "react";
import { Check, ChevronLeft, ChevronRight, Clock, Copy, ExternalLink, RotateCw, Undo2 } from "kubai-icons-react/line";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  deliveryAssetUrl,
  type DeliveryCheckStatus,
  type DeliveryRecordStatus,
  type InboxItem,
  type InboxPayload,
  type JobDeliveryStatus,
} from "@/lib/api";
import type { Translator } from "@/lib/i18n";

const DEMO_SHOT =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAQAAAAABCAYAAAD5b4QOAAAAD0lEQVR42mP8z8BQz0AEYBwASjEBhQeN0a8AAAAASUVORK5CYII=";

interface InboxViewProps {
  inbox: InboxPayload | null;
  currentJobId: string | null;
  onCurrentJobId: (id: string | null) => void;
  loading: boolean;
  busy?: boolean;
  demo?: boolean;
  onAccept: (id: string, note?: string) => void | Promise<void>;
  onRevise: (id: string, feedback: string) => void | Promise<void>;
  onDefer: (id: string) => void | Promise<void>;
  onRestartDev?: (id: string) => void | Promise<void>;
  onCopy: (text: string, label: string) => void;
  t: Translator;
}

function statusKey(status: JobDeliveryStatus): string {
  switch (status) {
    case "pending":
      return "deliveryPending";
    case "delivered":
      return "deliveryDelivered";
    case "validation_failed":
      return "deliveryValidationFailed";
    case "blocked":
      return "deliveryBlocked";
    case "revision_requested":
      return "deliveryRevisionRequested";
    case "accepted":
      return "deliveryAccepted";
    default:
      return "deliveryPending";
  }
}

function recordStatusKey(status: DeliveryRecordStatus): string {
  if (status === "ready") return "deliveryRecordReady";
  if (status === "needs_decision") return "deliveryRecordNeedsDecision";
  return "deliveryRecordBlocked";
}

function checkLabel(status: DeliveryCheckStatus, t: Translator): string {
  if (status === "pass") return t("deliveryCheckPass");
  if (status === "fail") return t("deliveryCheckFail");
  return t("deliveryCheckSkip");
}

function shotSrc(jobId: string, version: number, path: string, demo: boolean): string {
  if (demo) return DEMO_SHOT;
  return deliveryAssetUrl(jobId, version, path);
}

export function InboxView({
  inbox,
  currentJobId,
  onCurrentJobId,
  loading,
  busy = false,
  demo = false,
  onAccept,
  onRevise,
  onDefer,
  onRestartDev,
  onCopy,
  t,
}: InboxViewProps) {
  const items = inbox?.items ?? [];
  const index = useMemo(() => {
    if (items.length === 0) return -1;
    const found = currentJobId ? items.findIndex((item) => item.job_id === currentJobId) : 0;
    return found >= 0 ? found : 0;
  }, [items, currentJobId]);
  const item = index >= 0 ? items[index] : null;

  const [zoom, setZoom] = useState<{ src: string; label: string } | null>(null);
  const [reviseOpen, setReviseOpen] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [feedbackError, setFeedbackError] = useState(false);

  const go = (nextIndex: number) => {
    const next = items[nextIndex];
    if (next) onCurrentJobId(next.job_id);
  };

  const openRevise = () => {
    setFeedback("");
    setFeedbackError(false);
    setReviseOpen(true);
  };

  const submitRevise = () => {
    const text = feedback.trim();
    if (!text || !item) {
      setFeedbackError(true);
      return;
    }
    setReviseOpen(false);
    void onRevise(item.job_id, text);
  };

  if (loading && !inbox) {
    return (
      <div className="inbox-layout">
        <div className="empty grow">
          <div className="empty-title">{t("loading")}</div>
        </div>
      </div>
    );
  }

  if (!item) {
    return (
      <div className="inbox-layout">
        <div className="empty grow">
          <div className="empty-title">{t("inboxEmpty")}</div>
          <div className="empty-cmd">{t("inboxEmptyHint")}</div>
        </div>
      </div>
    );
  }

  const record = item.delivery;
  const version = item.delivery_version ?? record?.version ?? 1;
  const errors = item.delivery_errors;
  const sourceLabel = item.source === "multica" ? t("inboxSourceMultica") : t("inboxSourceLocal");
  const previewUrl = item.dev_url || record?.dev_url;
  const devAlive = item.dev_alive === true;
  const showRestart =
    Boolean(onRestartDev) && item.dev_restartable === true && item.dev_alive !== true;

  return (
    <div className="inbox-layout">
      <div className="inbox-toolbar">
        <div className="inbox-toolbar-meta">
          <span className="inbox-counter">{t("inboxCounter", { current: index + 1, total: items.length })}</span>
          <span className="inbox-job-id">{item.job_id}</span>
          {item.sop_name && <span className="job-sop-badge">{item.sop_name}</span>}
          <span className="inbox-source-badge">{sourceLabel}</span>
          <span className="delivery-ver-label">v{version}</span>
          {item.delivery_status && (
            <span className={`delivery-pill compact ${item.delivery_status}`}>
              {t(statusKey(item.delivery_status))}
            </span>
          )}
        </div>
        <div className="cluster">
          <Button
            variant="ghost"
            size="icon-sm"
            disabled={index <= 0 || busy}
            onClick={() => go(index - 1)}
            aria-label={t("inboxPrev")}
          >
            <ChevronLeft size={14} trigger="parent" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            disabled={index >= items.length - 1 || busy}
            onClick={() => go(index + 1)}
            aria-label={t("inboxNext")}
          >
            <ChevronRight size={14} trigger="parent" />
          </Button>
        </div>
      </div>

      <div className="inbox-wrap">
        <div className="inbox-card">
          <p className="inbox-title">{item.title}</p>
          {item.prompt && item.prompt !== item.title && (
            <p className="inbox-prompt">
              <span className="trace-section-lbl">{t("inboxPrompt")}</span>
              {item.prompt}
            </p>
          )}

          <div className="delivery-stack">
            <div className="delivery-meta">
              {record && (
                <span className={`delivery-pill record-${record.status}`}>
                  {t(recordStatusKey(record.status))}
                </span>
              )}
              {item.external_url && (
                <a className="delivery-link" href={item.external_url} target="_blank" rel="noreferrer">
                  {item.external_url}
                </a>
              )}
            </div>

            {record?.summary && (
              <section className="delivery-block">
                <div className="trace-section-lbl">{t("deliverySummary")}</div>
                <p className="delivery-copy">{record.summary}</p>
              </section>
            )}

            {(previewUrl || showRestart) && (
              <section className="delivery-block">
                <div className="trace-section-lbl">{t("deliveryDevUrl")}</div>
                <div className="inbox-url-row">
                  {previewUrl && (
                    <a className="delivery-link" href={previewUrl} target="_blank" rel="noreferrer">
                      {previewUrl}
                    </a>
                  )}
                  {item.dev_alive !== undefined && (
                    <span className={`inbox-dev-badge ${devAlive ? "running" : "stopped"}`}>
                      {devAlive ? t("inboxDevRunning") : t("inboxDevStopped")}
                    </span>
                  )}
                  {previewUrl && (
                    <>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={t("inboxOpenUrl")}
                        onClick={() => window.open(previewUrl, "_blank", "noopener")}
                      >
                        <ExternalLink size={13} trigger="parent" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={t("inboxCopyUrl")}
                        onClick={() => onCopy(previewUrl, t("inboxCopiedUrl"))}
                      >
                        <Copy size={13} trigger="parent" />
                      </Button>
                    </>
                  )}
                  {showRestart && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      aria-label={t("inboxRestartDev")}
                      onClick={() => void onRestartDev?.(item.job_id)}
                    >
                      <RotateCw size={13} trigger="parent" />
                      {t("inboxRestartDev")}
                    </Button>
                  )}
                </div>
              </section>
            )}

            {record?.screenshots && record.screenshots.length > 0 && (
              <section className="delivery-block">
                <div className="trace-section-lbl">{t("deliveryScreenshots")}</div>
                <div className="delivery-shots">
                  {record.screenshots.map((shot) => {
                    const src = shotSrc(item.job_id, version, shot.path, demo);
                    const label = shot.label || shot.path;
                    return (
                      <button
                        key={shot.path}
                        type="button"
                        className="delivery-shot"
                        onClick={() => setZoom({ src, label })}
                        aria-label={t("deliveryZoom")}
                      >
                        <img src={src} alt={label} />
                        <span>{label}</span>
                      </button>
                    );
                  })}
                </div>
              </section>
            )}

            {record?.diff_stat && (
              <details className="inbox-diff">
                <summary>
                  <span>{t("deliveryDiff")}</span>
                  <span className="inbox-diff-preview">{record.diff_stat.split("\n")[0]}</span>
                </summary>
                <pre className="delivery-diff">{record.diff_stat}</pre>
              </details>
            )}

            {record?.checks && record.checks.length > 0 && (
              <section className="delivery-block">
                <div className="trace-section-lbl">{t("deliveryChecks")}</div>
                <ul className="delivery-checks">
                  {record.checks.map((check) => (
                    <li key={check.name} className={`delivery-check ${check.status}`}>
                      <span className="delivery-check-mark" aria-hidden>
                        {check.status === "pass" ? "✓" : check.status === "fail" ? "×" : "–"}
                      </span>
                      <span className="delivery-check-name">{check.name}</span>
                      <span className="delivery-check-status">{checkLabel(check.status, t)}</span>
                      {check.detail && <span className="delivery-check-detail">{check.detail}</span>}
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {record?.notes && (
              <section className="delivery-block">
                <div className="trace-section-lbl">{t("deliveryNotes")}</div>
                <p className="delivery-copy">{record.notes}</p>
              </section>
            )}

            {errors && errors.length > 0 && (
              <section className="delivery-block">
                <div className="trace-section-lbl">{t("deliveryErrors")}</div>
                <ul className="delivery-errors">
                  {errors.map((err) => (
                    <li key={err}>{err}</li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        </div>
      </div>

      <div className="inbox-actions">
        <Button variant="primary" disabled={busy} onClick={() => void onAccept(item.job_id)}>
          <Check size={13} trigger="parent" />
          {t("inboxAccept")}
        </Button>
        <Button variant="outline" disabled={busy} onClick={openRevise}>
          <Undo2 size={13} trigger="parent" />
          {t("inboxRevise")}
        </Button>
        <Button variant="ghost" disabled={busy} onClick={() => void onDefer(item.job_id)}>
          <Clock size={13} trigger="parent" />
          {t("inboxDefer")}
        </Button>
      </div>

      <Dialog open={Boolean(zoom)} onOpenChange={(open) => !open && setZoom(null)}>
        <DialogContent className="delivery-lightbox sm:max-w-3xl" showCloseButton>
          <DialogTitle className="sr-only">{zoom?.label ?? t("deliveryZoom")}</DialogTitle>
          <DialogDescription className="sr-only">{t("deliveryCloseZoom")}</DialogDescription>
          {zoom && <img className="delivery-lightbox-img" src={zoom.src} alt={zoom.label} />}
          {zoom && <div className="delivery-lightbox-cap">{zoom.label}</div>}
        </DialogContent>
      </Dialog>

      <Dialog open={reviseOpen} onOpenChange={setReviseOpen}>
        <DialogContent className="inbox-feedback-dialog" showCloseButton>
          <DialogHeader>
            <DialogTitle>{t("inboxFeedbackTitle")}</DialogTitle>
            <DialogDescription>{t("inboxFeedbackHint")}</DialogDescription>
          </DialogHeader>
          <textarea
            className="inbox-feedback"
            rows={4}
            value={feedback}
            onChange={(e) => {
              setFeedback(e.target.value);
              if (feedbackError && e.target.value.trim()) setFeedbackError(false);
            }}
            placeholder={t("inboxFeedbackPlaceholder")}
            autoFocus
          />
          {feedbackError && <p className="inbox-feedback-error">{t("inboxFeedbackRequired")}</p>}
          <DialogFooter>
            <Button variant="ghost" size="sm" onClick={() => setReviseOpen(false)}>
              {t("cancel")}
            </Button>
            <Button variant="primary" size="sm" onClick={submitRevise}>
              {t("inboxFeedbackConfirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
