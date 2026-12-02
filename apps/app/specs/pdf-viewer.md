# PDF library

Repo PDFs remain at their original vault paths. The publisher supports a reviewed
`--asset-files-from` allowlist, including standalone files without Markdown siblings,
and resolves ownership across the full vault before selecting upload bytes.

The manifest includes authorized PDFs in every directory. Markdown and PDF siblings
with the same name have distinct entries; neither replaces the other in the tree.

Browser navigation to `/api/file?path=...pdf` authorizes the asset before redirecting
to `/tools/pdf-viewer?path=...pdf`. Repository-relative PDF URLs also resolve through
the file API. API fetches and range requests retain the original binary response;
`download=1` requests an attachment and `raw=1` keeps native browser viewing available.

The lazy PDF.js viewer renders pages with selectable text, page navigation, fit width,
zoom, an original-file download, and explicit permission/unavailable/invalid-file
states. Codecs, fonts and character maps are served from the app origin; the static
asset guard accepts only the installed package's support files. PDF scripting is not
enabled and its QuickJS runtime is not shipped.

Verification covers byte-preserving API responses and restricted-file denials,
standalone asset publishing, file/Markdown/directory collisions, desktop/mobile
rendering, aligned text selection, pagination, zoom, download and failure states.

## Viewer controls

The toolbar keeps thumbnails, search, page navigation and zoom directly
available as named icon controls. On small screens the document and search
controls sit above page navigation and zoom. The PDF actions menu contains
Copy link and Download PDF. If access is required, the menu explains why the
download is unavailable.

## Find in PDF

The Find button and Ctrl+F or Cmd+F open text search. All pages searches the
open PDF. This page follows the page in view. Enter and Shift+Enter move between
matches and wrap at either end. The viewer highlights matches on rendered sheets
and scrolls the active match into view.

Search builds an in-memory index from PDF.js text and retains offsets into the
selectable text layer. Pages without usable embedded text are rasterized and
recognized locally using the bundled English OCR model. OCR highlights use the
recognized glyph bounds. The original file and its access checks apply as before.
OCR accuracy depends on scan quality. Text present only inside an image on a
page that already has usable embedded text is outside this fallback.

The Playwright eval checks every expected occurrence against independently
extracted word bounds and verifies that each highlight covers ink on the rendered
canvas. Synthetic PDFs cover line wraps, hyphenation, accents, ligatures, rotated
CropBoxes and scans at mobile and desktop widths. Set `PDF_SEARCH_EVAL_VAULT` to
the Diana vault root to include the source manuscript, poster and 196-page label.
The eval checks each source PDF's SHA-256 before using its expected results.

```sh
cd apps/app
bun run test:e2e e2e/journeys/pdf-search.spec.ts
```
