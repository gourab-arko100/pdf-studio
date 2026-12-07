# PDF Studio

**A privacy-first, browser-based PDF editing and document management platform.**

![Version](https://img.shields.io/badge/version-1.0.0-blue)
![Next.js](https://img.shields.io/badge/Next.js-black?logo=nextdotjs)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![Processing](https://img.shields.io/badge/processing-client--side-15803d)

## Overview

PDF Studio brings PDF editing, annotation, page organization, conversion, compression and optical character recognition into a unified browser-based workspace. Documents are processed locally, without a dedicated backend, paid APIs or mandatory accounts.

The project explores advanced PDF manipulation, browser-side processing, complex-script typography and privacy-conscious software architecture.

## Key Features

| Category | Capabilities |
| --- | --- |
| PDF Viewer | Search, text selection, thumbnails, zoom, fullscreen, continuous and single-page viewing |
| PDF Editing | Add text and images, visual text replacement, whiteout, experimental native text editing |
| Annotations | Highlights, underline, strikethrough, freehand drawing, shapes, arrows and sticky notes |
| Signatures & Forms | Drawn, typed and uploaded visual signatures, watermarks, supported AcroForm filling and flattening |
| Page Management | Reorder, duplicate, delete, rotate, crop, insert, extract and number pages |
| PDF Utilities | Merge, split, structure-preserving optimization and optional raster compression |
| Conversion | Image to PDF, PDF to PNG/JPEG/WebP where supported, batch ZIP downloads |
| Intelligent Tools | English and Bengali OCR, text extraction, OCR-assisted replacement and supported searchable PDF export |
| Workspace | Unified undo/redo, light and dark themes, keyboard controls and opt-in local session recovery |

## Intelligent Document Processing

### English and Bengali OCR

Tesseract.js and WebAssembly enable local recognition of scanned documents. Users can recognize individual pages, page ranges or selected regions, inspect confidence scores, correct transcriptions and export text as TXT or JSON. OCR assets load on demand.

### Experimental Native Text Editing

Unlike visual replacement, native editing modifies eligible original PDF text operations in the active content stream. The supported subset is deliberately conservative: independent horizontal text runs using eligible standard Type 1 fonts, printable ASCII and replacements that fit the original width.

Unsupported text can be edited through an explicitly selected visual replacement workflow. Neither method guarantees secure redaction.

### Bengali Typography

Noto Sans Bengali and a shared shaping pipeline support complex Bengali characters, conjuncts and mixed-language insertion. Exported Bengali text uses sharp vector outlines rather than raster images. These outlines are not selectable as text.

## Technology Stack

| Layer | Technologies |
| --- | --- |
| Frontend | Next.js App Router, React, TypeScript |
| Styling | Tailwind CSS, shadcn/ui-style primitives, Lucide |
| PDF rendering | PDF.js |
| PDF manipulation | pdf-lib |
| State management | Zustand |
| OCR | Tesseract.js, WebAssembly |
| Typography | Fontkit, Noto Sans Bengali, Liberation fonts |
| Background processing | Web Workers |
| Local recovery | IndexedDB |
| Archive generation | fflate |
| Testing | Playwright, axe-core, unit tests |
| Deployment | Static Next.js export, Vercel-compatible |

## Architecture

```mermaid
flowchart TD
    A[Local PDF or image] --> B[PDF Studio workspace]
    B --> C[PDF.js viewer]
    B --> D[Zustand document state]
    D --> E[Stable page identities and SVG overlays]
    B --> F[Local OCR worker]
    F --> D
    D --> G[PDF export worker]
    G --> H[PDF validation]
    H --> I[Local download]
    D --> J[Opt-in IndexedDB recovery]
```

Each working page has a stable identity independent of its position. Editing objects remain associated with their pages during rearrangement, and duplicated pages receive independent editing identities. Page operations and ordinary edits share a unified history.

The export pipeline preserves original vector content where supported, applies document operations and editing objects, and reopens edited PDFs to validate page geometry. The original file remains available byte for byte.

## Privacy by Design

- Documents, images, signatures and OCR text are processed locally.
- No document uploads, paid APIs, mandatory accounts or dedicated backend.
- Documents remain in memory by default.
- Session recovery requires explicit consent and uses browser IndexedDB.
- OCR models, fonts and workers are served from the application origin.

The hosting provider still receives ordinary website and static asset requests. Saved sessions are not application-level encrypted and may be accessible to others using the same browser profile.

## Getting Started

### Prerequisites

- Node.js 22.13 or newer
- npm
- A modern browser

### Installation

```bash
npm ci
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

No mandatory environment variables or API credentials are required.

## Development Commands

| Command | Description |
| --- | --- |
| `npm run dev` | Start the development server |
| `npm run lint` | Run ESLint |
| `npm run typecheck` | Check TypeScript types |
| `npm test` | Run unit tests |
| `npm run build` | Generate the static production build |
| `npm run test:e2e` | Run browser end-to-end tests against the built export |

Install the test browser before running end-to-end tests:

```bash
npx playwright install chromium
npm run build
npm run test:e2e
```

## Project Structure

```text
PDF-Studio/
├── app/                         # Application routes and styles
├── components/
│   ├── editor/                  # Viewer and editing workspace
│   │   ├── editing/             # Editing and annotation tools
│   │   ├── intelligence/        # OCR and native editing interface
│   │   └── management/          # Page organizer and PDF utilities
│   └── landing/                 # Landing page
├── lib/
│   ├── editing/                 # Editing and PDF export engine
│   ├── intelligence/            # OCR, shaping and recovery
│   └── management/              # Page operations and conversion
├── stores/                      # Document state and history
├── public/                      # Local assets and licensed fonts
├── scripts/                     # Build and asset preparation
├── package.json
└── vercel.json
```

## Deployment

PDF Studio supports static deployment on Vercel.

1. Import the GitHub repository into Vercel.
2. Select the Next.js framework preset.
3. Use the folder containing `package.json` as the project root.
4. Deploy with the following configuration:

| Setting | Value |
| --- | --- |
| Node.js | 22.x |
| Install command | `npm ci` |
| Build command | `npm run build` |
| Output directory | `out` |

Optional build-time configuration:

```env
PDF_STUDIO_GITHUB_URL=https://github.com/YOUR_USERNAME/pdf-studio
```

This enables the GitHub link in the application. No other configuration is mandatory.

## Known Limitations

- Native text editing is experimental and does not support arbitrary embedded fonts, complex encodings or paragraph reflow.
- Visual replacement, whiteout and cropping may leave original content recoverable; secure redaction is not supported.
- Searchable OCR export currently supports printable ASCII. Bengali OCR transcription can be exported as Unicode TXT or JSON.
- Inserted Bengali vector text is not selectable after export.
- Visual signatures are not cryptographic digital signatures. Editing may invalidate existing digital signatures.
- Complex forms, encrypted documents and certain document-level structures can restrict editing or page operations.
- Raster compression can remove selectable text, vector quality and interactive document structures. Structure-preserving optimization does not guarantee smaller files.
- Large documents and batch jobs depend on available browser memory.
- Local recovery does not preserve undo history or support portable session files.

## Engineering Documentation

The development process and verification results are documented in the following reports:

- [Final release audit](FINAL-RELEASE-REPORT.md)
- [Phase 1 — PDF viewer](PHASE-1-REPORT.md)
- [Phase 2 — Core editing](PHASE-2-REPORT.md)
- [Phase 3 — Advanced annotations](PHASE-3-REPORT.md)
- [Phase 4 — Management and conversion](PHASE-4-REPORT.md)
- [Phase 5 — OCR and intelligent editing](PHASE-5-REPORT.md)
- [Phase 6 — Polish and optimization](PHASE-6-REPORT.md)

## Acknowledgments

Built using open-source technologies including PDF.js, pdf-lib, Tesseract.js, Fontkit, Zustand and Playwright. Bundled fonts and OCR assets retain their accompanying third-party licenses.

## Author

**Gourab Krishna Saha**

- [GitHub](https://github.com/gourab-arko100)
- [Portfolio](https://portfolio-gks-10.vercel.app/)
- [LinkedIn](https://www.linkedin.com/in/gourab-krishna-saha/)

---

PDF Studio — Your documents. Your browser. Your control.
