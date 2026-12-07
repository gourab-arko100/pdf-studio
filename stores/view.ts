import type { Frame } from "@/lib/editing/model";
import { create } from "zustand";

export const useView = create(() => ({
  page: 1, total: 0, scale: 1, zoom: "page-width", single: false, hand: false,
  thumbnails: false, details: false, search: false,
  showOcr:false,ocrFocus:null as {page:string;frame:Frame}|null,searchFocus:null as {page:string;frame:Frame}|null,
}));

