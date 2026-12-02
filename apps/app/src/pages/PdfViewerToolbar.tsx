import { useEffect, useState, type Ref } from "react";
import { ArrowLeft, ChevronLeft, ChevronRight, Download, Ellipsis, Link2, Minus, PanelLeft, Plus, ScanLine, Search } from "lucide-react";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@oncobase/ui/menu";
import { NumberInput, NumberInputControl } from "@oncobase/ui/number-input";
import { Toolbar, ToolbarButton, ToolbarGroup, ToolbarInput, ToolbarLink } from "@oncobase/ui/toolbar";
import { copyTextToClipboard } from "@oncobase/wiki-shell";
import { shareableUrl } from "../share-link";

type PdfViewerToolbarProps = {
  path: string;
  name: string;
  fileUrl: string;
  downloadUnavailable?: string;
  pageCount?: number;
  page: number;
  pageInput: number | null;
  onPageInput: (value: number | null) => void;
  onPage: (value: number | null) => void;
  zoom: number;
  onZoom: (value: number) => void;
  thumbnailsOpen: boolean;
  onToggleThumbnails: () => void;
  findOpen: boolean;
  findDisabled: boolean;
  findButton: Ref<HTMLButtonElement>;
  onToggleFind: () => void;
};

export function PdfViewerToolbar({
  path, name, fileUrl, downloadUnavailable, pageCount, page, pageInput, onPageInput, onPage,
  zoom, onZoom, thumbnailsOpen, onToggleThumbnails, findOpen, findDisabled, findButton, onToggleFind,
}: PdfViewerToolbarProps) {
  const [copyStatus, setCopyStatus] = useState("");
  useEffect(() => {
    if (!copyStatus) return;
    const timer = window.setTimeout(() => setCopyStatus(""), 2200);
    return () => window.clearTimeout(timer);
  }, [copyStatus]);

  async function copyLink() {
    try {
      await copyTextToClipboard(shareableUrl(window.location.href));
      setCopyStatus("Link copied");
    } catch {
      setCopyStatus("Couldn’t copy link");
    }
  }

  return <Toolbar render={<header />} className="pdf-viewer-toolbar" aria-label="PDF controls">
    <div className="pdf-viewer-file">
      <ToolbarLink href="/" aria-label="Back to wiki" title="Back to wiki">
        <ArrowLeft size={18} aria-hidden="true" />
      </ToolbarLink>
      <ToolbarButton aria-label="Page thumbnails" title="Page thumbnails" aria-pressed={thumbnailsOpen}
        aria-controls="pdf-thumbnails" disabled={!pageCount} onClick={onToggleThumbnails}>
        <PanelLeft size={18} aria-hidden="true" />
      </ToolbarButton>
      <h1 title={path}>{name}</h1>
      <ToolbarButton ref={findButton} aria-label="Find in PDF" title="Find in PDF" aria-expanded={findOpen} aria-controls="pdf-find"
        aria-keyshortcuts="Control+F Meta+F" disabled={findDisabled} onClick={onToggleFind}>
        <Search size={18} aria-hidden="true" />
      </ToolbarButton>
      <Menu>
        <MenuTrigger render={<ToolbarButton aria-label="PDF actions" title="PDF actions" />}>
          <Ellipsis size={20} aria-hidden="true" />
        </MenuTrigger>
        <MenuContent align="end" sideOffset={6} aria-label="PDF actions" className="pdf-document-menu">
          <MenuItem className="wiki-shell-actions-item" onSelect={copyLink}>
            <Link2 size={16} aria-hidden="true" /> <span>Copy link</span>
          </MenuItem>
          {downloadUnavailable
            ? <MenuItem className="wiki-shell-actions-item" disabled><Download size={16} aria-hidden="true" /> <span>{downloadUnavailable}</span></MenuItem>
            : <MenuItem className="wiki-shell-actions-item" label="Download PDF" render={props => (
              <a {...props} href={`${fileUrl}&download=1`} download={name}>
                <Download size={16} aria-hidden="true" /> <span>Download PDF</span>
              </a>
            )} />}
        </MenuContent>
      </Menu>
      <span className="pdf-viewer-copy-status" role="status">{copyStatus}</span>
    </div>
    <div className="pdf-viewer-navigation">
      <ToolbarGroup className="pdf-viewer-page-controls" aria-label="Page">
        <ToolbarButton aria-label="Previous page" title="Previous page" disabled={!pageCount || page <= 1} onClick={() => onPage(page - 1)}>
          <ChevronLeft size={18} aria-hidden="true" />
        </ToolbarButton>
        <NumberInput className="pdf-viewer-page-field" value={pageInput} min={1} max={pageCount ?? 1}
          format={{ useGrouping: false }} disabled={!pageCount} onValueChange={onPageInput} onValueCommit={onPage}>
          <ToolbarInput render={<NumberInputControl aria-label="Page number" title="Go to page" />} />
          <span className="pdf-viewer-page-count" aria-hidden="true">/ {pageCount ?? "…"}</span>
        </NumberInput>
        <ToolbarButton aria-label="Next page" title="Next page" disabled={!pageCount || page >= pageCount} onClick={() => onPage(page + 1)}>
          <ChevronRight size={18} aria-hidden="true" />
        </ToolbarButton>
      </ToolbarGroup>
      <ToolbarGroup className="pdf-viewer-zoom-controls" aria-label="Zoom">
        <ToolbarButton aria-label="Zoom out" title="Zoom out" disabled={!pageCount || zoom <= 0.5}
          onClick={() => onZoom(Math.max(0.5, zoom - 0.25))}><Minus size={18} aria-hidden="true" /></ToolbarButton>
        <ToolbarButton disabled={!pageCount} aria-label="Fit page width" title="Fit page width" aria-pressed={zoom === 1} onClick={() => onZoom(1)}>
          {zoom === 1 ? <ScanLine size={18} aria-hidden="true" /> : <span>{Math.round(zoom * 100)}%</span>}
        </ToolbarButton>
        <ToolbarButton aria-label="Zoom in" title="Zoom in" disabled={!pageCount || zoom >= 3}
          onClick={() => onZoom(Math.min(3, zoom + 0.25))}><Plus size={18} aria-hidden="true" /></ToolbarButton>
      </ToolbarGroup>
    </div>
  </Toolbar>;
}
