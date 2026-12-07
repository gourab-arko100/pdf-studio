import type { Frame } from "../editing/model";

export type OcrLanguage="eng"|"ben"|"eng+ben";
export interface OcrWord {text:string;confidence:number;frame:Frame}
export interface OcrLine extends OcrWord {id:string;block:number;paragraph:number;words:OcrWord[]}
export interface OcrPage {id:string;language:OcrLanguage;confidence:number;lines:OcrLine[];existingText:boolean}

