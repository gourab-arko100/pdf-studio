export class FileError extends Error {}

export async function validatePdf(file: File) {
  if (file.size === 0) throw new FileError("This file is empty. Choose a PDF with content.");
  const prefix = new TextDecoder().decode(await file.slice(0, 1024).arrayBuffer());
  if (!/%PDF-\d\.\d/.test(prefix)) throw new FileError("This file does not have a valid PDF header. Choose a PDF file.");
}

export function downloadOriginal(file: File) {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 15_000);
}

export function fileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
}

export function pdfDate(value: unknown): string | undefined {
  if (typeof value !== "string") return;
  const date = /^D:(\d{4})(\d{2})?(\d{2})?/.exec(value);
  if (date) return date.slice(1).filter(Boolean).join("-");
}

