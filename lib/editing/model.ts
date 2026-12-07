import type { OcrLine, OcrPage } from "../intelligence/ocr-model";
import type { PagePlan } from "../management/pages";
import type { VectorKind, VectorStyle, ShapeKind } from "./markup";

export type Tool = "read" | "select" | "text" | "replace" | "image" | "whiteout" | VectorKind | "eraser" | "note" | "signature" | "native";
export type FontFamily = "Sans" | "Serif" | "Mono" | "Script" | "Bengali";

export interface Point { x: number; y: number }

export interface Frame extends Point {
  width: number;
  height: number;
  angle: number;
}

interface ObjectBase extends Frame {
  id: string;
  opacity: number;
}

interface TextStyle {
  text: string;
  family: FontFamily;
  size: number;
  color: string;
  bold: boolean;
  italic: boolean;
  align: "left" | "center" | "right";
  lineHeight: number;
}

export interface TextObject extends ObjectBase, TextStyle { kind: "text" }
export interface ReplacementObject extends ObjectBase, TextStyle {
  kind: "replace";
  source: string;
  cover: string;
}
export interface WhiteoutObject extends ObjectBase { kind: "whiteout"; cover: string }
export interface ImageObject extends ObjectBase {
  kind: "image";
  image: Blob;
  format: "png" | "jpg";
  aspect: number;
  locked: boolean;
}

interface VectorBase extends ObjectBase, VectorStyle {
  points: readonly Point[];
  regions: readonly Frame[];
}
export interface HighlightObject extends VectorBase { kind: "highlight" }
export interface UnderlineObject extends VectorBase { kind: "underline" }
export interface StrikethroughObject extends VectorBase { kind: "strike" }
export interface DrawingObject extends VectorBase { kind: "pen" }
export interface ShapeObject extends VectorBase { kind: ShapeKind }
export interface LineObject extends VectorBase { kind: "line" }
export interface ArrowObject extends VectorBase { kind: "arrow" }
export type VectorObject = HighlightObject | UnderlineObject | StrikethroughObject | DrawingObject | ShapeObject | LineObject | ArrowObject;
export interface NoteObject extends ObjectBase { kind: "note"; text: string; color: string; expanded: boolean }
export type SignatureObject =
  | (Omit<TextObject, "kind"> & { kind: "signature"; medium: "text" })
  | (Omit<ImageObject, "kind"> & { kind: "signature"; medium: "image" })
  | (VectorBase & { kind: "signature"; medium: "ink"; strokes: readonly (readonly Point[])[] });
export type WatermarkObject =
  | (Omit<TextObject, "kind"> & { kind: "watermark"; medium: "text" })
  | (Omit<ImageObject, "kind"> & { kind: "watermark"; medium: "image" });
export interface FormObject extends ObjectBase { kind: "form"; name: string; value: string | boolean | string[]; widget: string[] }
export type EditText = TextObject | ReplacementObject | Extract<SignatureObject | WatermarkObject, { medium: "text" }>;
export type EditImage = ImageObject | Extract<SignatureObject | WatermarkObject, { medium: "image" }>;
export interface NativeObject extends ObjectBase {kind:"native";before:string;after:string}
export interface SearchableObject extends ObjectBase {kind:"searchable";lines:OcrLine[]}
export type EditObject = NativeObject | SearchableObject | EditText | EditImage | WhiteoutObject | VectorObject | NoteObject | SignatureObject | FormObject;
export function isText(object: EditObject): object is EditText {
  return object.kind === "text" || object.kind === "replace" ||
    ((object.kind === "signature" || object.kind === "watermark") && object.medium === "text");
}
export function isImage(object: EditObject): object is EditImage {
  return object.kind === "image" ||
    ((object.kind === "signature" || object.kind === "watermark") && object.medium === "image");
}
export function isVector(object: EditObject): object is VectorObject {
  return "points" in object && object.kind !== "signature";
}
export interface PageEdits { index: number; rotation: number; objects: readonly EditObject[]; plan?: PagePlan; ocr?:OcrPage }
export type Edits = Readonly<Record<string, PageEdits>>;

export function newText(frame: Frame): TextObject {
  return {
    ...frame, id: crypto.randomUUID(), kind: "text", opacity: 1, text: "New text",
    family: "Sans", size: 16, color: "#202020", bold: false, italic: false,
    align: "left", lineHeight: 1.25,
  };
}

export function localToPage(frame: Frame, x: number, y: number): Point {
  const angle = frame.angle * Math.PI / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return { x: frame.x + x * cos + y * sin, y: frame.y + x * sin - y * cos };
}

export function pageToLocal(frame: Frame, point: Point): Point {
  const angle = frame.angle * Math.PI / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const x = point.x - frame.x;
  const y = point.y - frame.y;
  return { x: x * cos + y * sin, y: x * sin - y * cos };
}

