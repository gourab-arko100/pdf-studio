import { PDFCheckBox, PDFDropdown, PDFOptionList, PDFRadioGroup, PDFTextField, PDFDict, PDFName, type PDFDocument } from "pdf-lib";
import type { FormObject } from "./model";

export interface FormField {
  name: string;
  kind: "text" | "multiline" | "checkbox" | "radio" | "dropdown" | "list" | "unsupported";
  value: FormObject["value"];
  options?: string[];
  multiple?: boolean;
  readonly: boolean;
  required: boolean;
}

function acroForm(pdf: PDFDocument) { return pdf.catalog.lookupMaybe(PDFName.of("AcroForm"), PDFDict); }

export function describeForms(pdf: PDFDocument): FormField[] {
  const dictionary = acroForm(pdf);
  if (!dictionary || dictionary.has(PDFName.of("XFA"))) return [];
  const form = pdf.getForm();
  return form.getFields().map((field) => {
    const base = { name: field.getName(), readonly: field.isReadOnly(), required: field.isRequired() };
    if (field instanceof PDFTextField && !field.isRichFormatted() && !field.isPassword() && !field.isFileSelector()) {
      return { ...base, kind: field.isMultiline() ? "multiline" : "text", value: field.getText() ?? "" };
    }
    if (field instanceof PDFCheckBox) return { ...base, kind: "checkbox", value: field.isChecked() };
    if (field instanceof PDFRadioGroup) return { ...base, kind: "radio", value: field.getSelected() ?? "", options: field.getOptions() };
    if (field instanceof PDFDropdown || field instanceof PDFOptionList) {
      return { ...base, kind: field instanceof PDFDropdown ? "dropdown" : "list", value: field.getSelected(),
        options: field.getOptions(), multiple: field.isMultiselect() };
    }
    return { ...base, kind: "unsupported", value: "", readonly: true };
  });
}

export function applyForms(pdf: PDFDocument, edits: readonly FormObject[], flatten: boolean) {
  if (!edits.length && !flatten) return;
  const dictionary = acroForm(pdf);
  if (!dictionary) return;
  if (dictionary.has(PDFName.of("XFA"))) throw new Error("Dynamic XFA form editing is unavailable.");
  const form = pdf.getForm();
  const supported = describeForms(pdf);
  for (const edit of edits) {
    const field = form.getField(edit.name);
    if (field.isReadOnly() || !supported.some(({ name, kind }) => name === edit.name && kind !== "unsupported")) {
      throw new Error(`The field “${edit.name}” cannot be filled.`);
    }
    const { value } = edit;
    if (field instanceof PDFTextField && typeof value === "string") field.setText(value);
    if (field instanceof PDFCheckBox && typeof value === "boolean") {
      if (value) field.check();
      else field.uncheck();
    }
    if (field instanceof PDFRadioGroup && typeof value === "string") {
      if (value) field.select(value);
      else field.clear();
    }
    if ((field instanceof PDFDropdown || field instanceof PDFOptionList) && Array.isArray(value)) {
      if (value.length) field.select(value);
      else field.clear();
    }
  }
  if (flatten && supported.some(({ kind }) => kind === "unsupported")) throw new Error("Flattening is unavailable in a PDF with unsupported fields.");
  try {
    form.updateFieldAppearances();
    if (flatten) form.flatten({ updateFieldAppearances: false });
  } catch { throw new Error("The form appearance could not be regenerated. Check the field values and supported characters."); }
}

