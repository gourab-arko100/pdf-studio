import type { SourcePage } from "./pages";

export type UtilityKind = "merge" | "split" | "image-pdf" | "pdf-image" | "compress";
export interface UtilityInput {
  name:string;
  current:number;
  pages:number;
  selected?:number[];
  geometry?:readonly SourcePage[];
  document:(signal:AbortSignal, progress:(message:string)=>void)=>Promise<Blob>;
}
export const utilityTitles:Record<UtilityKind,string> = {
  merge:"Merge PDF",split:"Split PDF","image-pdf":"Image to PDF","pdf-image":"PDF to Image",compress:"Compress PDF",
};

