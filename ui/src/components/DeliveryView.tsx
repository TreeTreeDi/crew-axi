import { useMemo, useState } from "react";
import { SegmentedControl } from "@/components/ui/segmented-control";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  deliveryAssetUrl,
  type DeliveryCheckStatus,
  type DeliveryRecord,
  type DeliveryRecordStatus,
  type JobDeliveriesPayload,
  type JobDeliveryStatus,
} from "@/lib/api";
import type { Translator } from "@/lib/i18n";

const DEMO_SHOT =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAQAAAAABCAYAAAD5b4QOAAAAD0lEQVR42mP8z8BQz0AEYBwASjEBhQeN0a8AAAAASUVORK5CYII=";

interface DeliveryViewProps {
  jobId: string;
  deliveries: JobDeliveriesPayload | null;
  loading: boolean;
  jobDeliveryStatus?: JobDeliveryStatus;
  jobDeliveryErrors?: string[];
  demo?: boolean;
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

export function DeliveryView({
  jobId,
  deliveries,
  loading,
  jobDeliveryStatus,
  jobDeliveryErrors,
  demo = false,
  t,
}: DeliveryViewProps) {
  const versions = deliveries?.versions ?? [];
  const latest = deliveries?.latest_version ?? (versions.length > 0 ? versions[versions.length - 1].version : null);
  const [picked, setPicked] = useState<string | null>(null);
  const [zoom, setZoom] = useState<{ src: string; label: string } | null>(null);

  const selectedVersion = useMemo(() => {
    if (versions.length === 0) return null;
    const want = picked ? Number.parseInt(picked.replace(/^v/, ""), 10) : latest;
    return versions.find((v) => v.version === want) ?? versions[versions.length - 1];
  }, [versions, picked, latest]);

  if (loading && !deliveries) {
    return (
      <div className="empty grow">
        <div className="empty-title">{t("loading")}</div>
      </div>
    );
  }

  if (!selectedVersion) {
    const waiting = jobDeliveryStatus === "pending";
    return (
      <div className="empty grow">
        <div className="empty-title">{waiting ? t("deliveryWaiting") : t("deliveryEmpty")}</div>
        {jobDeliveryStatus && (
          <div className={`delivery-pill ${jobDeliveryStatus}`}>{t(statusKey(jobDeliveryStatus))}</div>
        )}
        {jobDeliveryStatus === "validation_failed" && jobDeliveryErrors && jobDeliveryErrors.length > 0 && (
          <ul className="delivery-errors">
            {jobDeliveryErrors.map((err) => (
              <li key={err}>{err}</li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  const record: DeliveryRecord | null = selectedVersion.delivery;
  const errors =
    selectedVersion.errors && selectedVersion.errors.length > 0
      ? selectedVersion.errors
      : selectedVersion.version === latest
        ? jobDeliveryErrors
        : undefined;

  return (
    <div className="delivery-stack">
      {versions.length > 1 && (
        <div className="delivery-toolbar">
          <SegmentedControl
            label={t("deliveryVersion")}
            value={`v${selectedVersion.version}`}
            onValueChange={setPicked}
            options={versions.map((v) => ({
              value: `v${v.version}`,
              label: `v${v.version}`,
            }))}
          />
        </div>
      )}
      {versions.length === 1 && (
        <div className="delivery-toolbar">
          <span className="delivery-ver-label">v{selectedVersion.version}</span>
        </div>
      )}

      <div className="delivery-meta">
        {jobDeliveryStatus && (
          <span className={`delivery-pill ${jobDeliveryStatus}`}>{t(statusKey(jobDeliveryStatus))}</span>
        )}
        {record && (
          <span className={`delivery-pill record-${record.status}`}>{t(recordStatusKey(record.status))}</span>
        )}
      </div>

      {record?.summary && (
        <section className="delivery-block">
          <div className="trace-section-lbl">{t("deliverySummary")}</div>
          <p className="delivery-copy">{record.summary}</p>
        </section>
      )}

      {record?.dev_url && (
        <section className="delivery-block">
          <div className="trace-section-lbl">{t("deliveryDevUrl")}</div>
          <a className="delivery-link" href={record.dev_url} target="_blank" rel="noreferrer">
            {record.dev_url}
          </a>
        </section>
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

      {record?.diff_stat && (
        <section className="delivery-block">
          <div className="trace-section-lbl">{t("deliveryDiff")}</div>
          <pre className="delivery-diff">{record.diff_stat}</pre>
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

      {record?.screenshots && record.screenshots.length > 0 && (
        <section className="delivery-block">
          <div className="trace-section-lbl">{t("deliveryScreenshots")}</div>
          <div className="delivery-shots">
            {record.screenshots.map((shot) => {
              const src = shotSrc(jobId, selectedVersion.version, shot.path, demo);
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

      <Dialog open={Boolean(zoom)} onOpenChange={(open) => !open && setZoom(null)}>
        <DialogContent className="delivery-lightbox sm:max-w-3xl" showCloseButton>
          <DialogTitle className="sr-only">{zoom?.label ?? t("deliveryZoom")}</DialogTitle>
          <DialogDescription className="sr-only">{t("deliveryCloseZoom")}</DialogDescription>
          {zoom && <img className="delivery-lightbox-img" src={zoom.src} alt={zoom.label} />}
          {zoom && <div className="delivery-lightbox-cap">{zoom.label}</div>}
        </DialogContent>
      </Dialog>
    </div>
  );
}
