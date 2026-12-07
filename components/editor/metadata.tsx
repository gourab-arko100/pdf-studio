import { useEffect, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { useView } from "@/stores/view";
import { fileSize, pdfDate } from "@/lib/pdf/files";

export function Metadata({ file, pdf }: { file: File; pdf: PDFDocumentProxy }) {
  const page = useView((s) => s.page);
  const [info, setInfo] = useState<Record<string, unknown>>({});
  const [dimensions, setDimensions] = useState("");
  useEffect(() => {
    let active = true;
    void pdf.getMetadata().then(({ info }) => { if (active) setInfo(info as Record<string, unknown>); }).catch(() => {});
    return () => { active = false; };
  }, [pdf]);
  useEffect(() => {
    let active = true;
    void pdf.getPage(page).then((proxy) => {
      const { width, height } = proxy.getViewport({ scale: 1 });
      if (active) setDimensions(`${+width.toFixed(1)} × ${+height.toFixed(1)} pt`);
    }).catch(() => { if (active) setDimensions(""); });
    return () => { active = false; };
  }, [pdf, page]);

  const rows = [
    ["File name", file.name], ["File size", fileSize(file.size)], ["Pages", pdf.numPages],
    [`Page ${page} dimensions`, dimensions], ["PDF version", info.PDFFormatVersion],
    ["Title", info.Title], ["Author", info.Author], ["Created", pdfDate(info.CreationDate)],
    ["Modified", pdfDate(info.ModDate)],
  ];
  return <dl className="metadata">{rows.map(([label, value]) =>
    ((typeof value === "string" && value.trim()) || typeof value === "number") ?
      <div key={String(label)}><dt>{String(label)}</dt><dd>{String(value)}</dd></div> : null)}</dl>;
}

