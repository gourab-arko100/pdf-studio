import { useState } from "react";
import { ChevronLeft, ChevronRight, Columns2, Hand, Maximize, Minus, MousePointer2, PanelLeft, Plus, Search, Scan, ScrollText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useView } from "@/stores/view";
import { flushDraft, setTool, useEditing } from "@/stores/editing";

export function IconButton({ label, pressed, children, ...props }: React.ComponentProps<"button"> & { label: string; pressed?: boolean }) {
  return <Button {...props} className="icon-button" aria-label={label} title={label} aria-pressed={pressed}>{children}</Button>;
}

const zoomPresets = [25, 50, 75, 100, 125, 150, 200, 300, 400];

export function Toolbar({ go, zoomTo, bumpZoom, toggleSingle, toggleSearch }: {
  go: (page: number) => void; zoomTo: (zoom: string) => void; bumpZoom: (delta: number) => void;
  toggleSingle: () => void; toggleSearch: () => void;
}) {
  const { page, total, scale, zoom, hand, single, thumbnails, search } = useView();
  const editTool = useEditing((state) => state.tool);
  const [draft, setDraft] = useState<string | null>(null);
  const percent = Math.round(scale * 100);
  return <div className="tool-strip" role="group" aria-label="Viewer controls">
    <div className="tool-group"><IconButton label="Toggle page thumbnails" pressed={thumbnails} onClick={() => useView.setState({ thumbnails: !thumbnails, details: false })}><PanelLeft size={17} /></IconButton></div>
    <div className="tool-group">
      <IconButton label="Previous page" disabled={page <= 1 || !total} onClick={() => go(page - 1)}><ChevronLeft size={17} /></IconButton>
      <form className="page-form" onSubmit={(event) => { event.preventDefault(); if (draft !== null) go(Number(draft)); setDraft(null); }}>
        <input aria-label="Page number" inputMode="numeric" disabled={!total} value={draft ?? (total ? page : "")}
          onChange={(event) => setDraft(event.target.value)} onBlur={() => setDraft(null)} />
        <span>/ {total || "–"}</span>
      </form>
      <IconButton label="Next page" disabled={!total || page >= total} onClick={() => go(page + 1)}><ChevronRight size={17} /></IconButton>
    </div>
    <div className="tool-group">
      <IconButton label="Zoom out" disabled={!total || scale <= 0.25} onClick={() => bumpZoom(-1)}><Minus size={17} /></IconButton>
      <select aria-label="Zoom level" disabled={!total} value={zoom.startsWith("page-") ? zoom : String(percent / 100)} onChange={(event) => zoomTo(event.target.value)}>
        <option value="page-width">Width · {zoom === "page-width" ? `${percent}%` : "auto"}</option>
        <option value="page-fit">Page · {zoom === "page-fit" ? `${percent}%` : "auto"}</option>
        {!zoomPresets.includes(percent) && <option value={percent / 100}>{percent}%</option>}
        {zoomPresets.map((value) => <option key={value} value={value / 100}>{value}%</option>)}
      </select>
      <IconButton label="Zoom in" disabled={!total || scale >= 4} onClick={() => bumpZoom(1)}><Plus size={17} /></IconButton>
    </div>
    <div className="tool-group">
      <IconButton label="Fit to width" disabled={!total} pressed={zoom === "page-width"} onClick={() => zoomTo("page-width")}><Scan size={17} /></IconButton>
      <IconButton label="Fit to page" disabled={!total} pressed={zoom === "page-fit"} onClick={() => zoomTo("page-fit")}><Maximize size={17} /></IconButton>
      <IconButton label={single ? "Switch to continuous view" : "Switch to single-page view"} disabled={!total} pressed={single} onClick={toggleSingle}>{single ? <Columns2 size={17} /> : <ScrollText size={17} />}</IconButton>
    </div>
    <div className="tool-group">
      <IconButton label="Select text" disabled={!total} pressed={!hand && editTool === "read"} onClick={() => { flushDraft(); setTool("read"); useView.setState({ hand: false }); }}><MousePointer2 size={17} /></IconButton>
      <IconButton label="Pan document" disabled={!total} pressed={hand} onClick={() => { flushDraft(); setTool("read"); useView.setState({ hand: true }); }}><Hand size={17} /></IconButton>
      <IconButton label="Search document" disabled={!total} pressed={search} onClick={toggleSearch}><Search size={17} /></IconButton>
    </div>
  </div>;
}

