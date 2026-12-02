"use client";

import { Columns2, Download, FileText, ImageIcon } from "lucide-react";
import { type ReactNode } from "react";

import { Menu, MenuContent, MenuItem, MenuTrigger } from "@oncobase/ui/menu";

import {
  getDicomCompareHref,
  type DiagnosticComparisonManifest,
} from "../dicom/comparisons.ts";
import {
  getDicomViewerHref,
  type DiagnosticReportLink,
  type DiagnosticStudy,
} from "../studies/data.ts";
import type { PathologySlide } from "../pathology/model.ts";
import { pathologyCollectionHref, pathologyCollections } from "../pathology/collection.ts";

export interface DiagnosticImagingProps {
  comparisons: DiagnosticComparisonManifest[];
  loading?: boolean;
  studies: DiagnosticStudy[];
  pathologySlides?: PathologySlide[];
  pathologyError?: boolean;
  onRetryPathology?: () => void;
  studySet?: string | null;
}

interface ImagingEntry {
  id: string;
  title: string;
  dateLabel: string;
  isoDate: string;
  modality: string;
  focus: string;
  viewerHref: string;
  reportLinks: DiagnosticReportLink[];
  comparisonLinks: DiagnosticReportLink[];
  downloadHref?: string;
}

export function DiagnosticImaging({
  comparisons,
  loading = false,
  studies,
  pathologySlides = [],
  pathologyError = false,
  onRetryPathology,
  studySet = null,
}: DiagnosticImagingProps) {
  const entries: ImagingEntry[] = [
    ...studies.map((study) => ({
      ...study,
      viewerHref: getDicomViewerHref(study.id, studySet),
      reportLinks: study.reportLinks ?? [{ label: "Pathology report", href: study.pathologyReportHref }],
      comparisonLinks: comparisons
        .filter((comparison) => comparison.leftStudyId === study.id || comparison.rightStudyId === study.id)
        .map((comparison) => ({ href: getDicomCompareHref(comparison.id, studySet), label: comparison.label })),
    })),
    ...pathologyCollections(pathologySlides).map((collection) => ({
      id: `pathology-${collection.id}`,
      title: "Pathology slides",
      isoDate: collection.isoDate,
      dateLabel: collection.dateLabel,
      modality: "Pathology",
      focus: `${collection.slides.length} ${collection.slides.length === 1 ? "slide" : "slides"} · ${collection.stains.length === 1 ? collection.stains[0] : `${collection.stains.length} stains`}${collection.unknownDates ? " · scan date unavailable" : ""}`,
      viewerHref: pathologyCollectionHref(collection),
      reportLinks: [],
      comparisonLinks: collection.slides.length > 1 ? [{
        href: pathologyCollectionHref(collection, collection.slides[0].slideId, collection.slides[1].slideId),
        label: "Compare slides",
      }] : [],
    })),
  ].sort((left, right) => right.isoDate.localeCompare(left.isoDate));

  return (
    <article className="page-shell diagnostics-imaging-page">
      <header className="diagnostics-imaging-header">
        <div>
          <h1>Imaging</h1>
          <p>Imaging and pathology slides with linked reports and source files.</p>
        </div>
        <span className="diagnostics-count">{loading ? "—" : entries.length} studies</span>
      </header>

      {pathologyError ? (
        <p className="diagnostics-load-error" role="alert">
          Pathology slides could not load. {onRetryPathology ? <button onClick={onRetryPathology} type="button">Retry</button> : null}
        </p>
      ) : null}
      {loading ? (
        <div className="diagnostics-imaging-loading" role="status">Loading imaging studies…</div>
      ) : (
        <>
          <DiagnosticStudiesTable studies={entries} />
          <section className="diagnostics-mobile-list" data-test-id="diagnostics-mobile-list">
            {entries.map((study) => <DiagnosticStudyCard key={study.id} study={study} />)}
          </section>
        </>
      )}
    </article>
  );
}

function DiagnosticStudiesTable({
  studies,
}: {
  studies: ImagingEntry[];
}) {
  return (
    <table className="diagnostics-imaging-table" data-test-id="diagnostics-desktop-table">
      <thead>
        <tr>
          <th scope="col">Date</th>
          <th scope="col">Study</th>
          <th scope="col">Type</th>
          <th scope="col">Reports</th>
          <th scope="col">Images</th>
          <th scope="col">Comparisons</th>
          <th scope="col">Download</th>
        </tr>
      </thead>
      <tbody>
        {studies.map((study) => (
          <DiagnosticStudyRow
            key={study.id}
            study={study}
          />
        ))}
      </tbody>
    </table>
  );
}

function DiagnosticStudyRow({
  study,
}: {
  study: ImagingEntry;
}) {
  return (
    <tr>
      <th scope="row">{study.dateLabel}</th>
      <td>
        <div className="diagnostics-study-title">{study.title}</div>
        <div className="diagnostics-study-focus">{study.focus}</div>
      </td>
      <td>{study.modality}</td>
      <td>
        {study.reportLinks.length ? <DiagnosticsMenu
          buttonLabel="Reports"
          icon={<FileText className="size-4" />}
          items={study.reportLinks}
        /> : <span className="diagnostics-empty-cell">—</span>}
      </td>
      <td>
        <a
          aria-label="Images"
          className="diagnostics-icon-link"
          href={study.viewerHref}
        >
          <ImageIcon className="size-4" />
        </a>
      </td>
      <td>
        {study.comparisonLinks.length ? (
          <DiagnosticsMenu
            buttonLabel="Comparisons"
            icon={<Columns2 className="size-4" />}
            items={study.comparisonLinks}
          />
        ) : (
          <span className="diagnostics-empty-cell">—</span>
        )}
      </td>
      <td>
        {study.downloadHref ? (
          <a className="diagnostics-action-link" href={study.downloadHref}>
            <Download className="size-4" />
            Download source bundle
          </a>
        ) : null}
      </td>
    </tr>
  );
}

function DiagnosticStudyCard({
  study,
}: {
  study: ImagingEntry;
}) {
  return (
    <article className="diagnostics-study-card">
      <div>
        <h2>{study.title}</h2>
        <p>
          {study.dateLabel} · {study.modality}
        </p>
        {study.modality === "Pathology" ? <p>{study.focus}</p> : null}
      </div>
      <div className="diagnostics-study-actions">
        <a href={study.viewerHref}>
          <ImageIcon className="size-4" />
          Images
        </a>
        {study.comparisonLinks.map((comparison) => (
          <a href={comparison.href} key={comparison.href}>
            <Columns2 className="size-4" />
            {comparison.label}
          </a>
        ))}
      </div>
    </article>
  );
}

function DiagnosticsMenu({
  buttonLabel,
  icon,
  items,
}: {
  buttonLabel: string;
  icon: ReactNode;
  items: DiagnosticReportLink[];
}) {
  return (
    <span className="diagnostics-menu">
      <Menu>
        <MenuTrigger aria-label={buttonLabel} title={buttonLabel}>
          {icon}
        </MenuTrigger>
        <MenuContent align="start" className="diagnostics-menu-popover" sideOffset={4}>
          {items.map((item) => (
            <MenuItem
              key={`${item.label}:${item.href}`}
              render={<a href={item.href} />}
            >
              {item.label}
            </MenuItem>
          ))}
        </MenuContent>
      </Menu>
    </span>
  );
}
