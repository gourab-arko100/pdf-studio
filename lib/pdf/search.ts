import type { EventBus } from "pdfjs-dist/types/web/pdf_viewer.component";

export interface FindStatus { current: number; total: number; state: number }

export function findText(events: EventBus, query: string, direction?: "previous" | "next", options?:{caseSensitive:boolean;entireWord:boolean}) {
  events.dispatch("find", {
    type: direction ? "again" : "", query, highlightAll: true,
    caseSensitive: options?.caseSensitive??false, entireWord: options?.entireWord??false, findPrevious: direction === "previous", matchDiacritics: false,
  });
}

