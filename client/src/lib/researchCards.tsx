// Aaliyah Foster's Pages Searched card and Camila Flores' Weekly Theme Sources card (Dec 7, 2026).
// Both are read-and-file cards with page links that can be tapped. The Intelligence Hub and the Archived
// page share what is here.
import { Fragment, type ReactNode } from "react";

const RESEARCH_SOURCES = new Set(["aaliyah_scout_pages", "camila_theme_sources"]);

export function isResearchCard(card: { source?: string | null }): boolean {
  return RESEARCH_SOURCES.has(card.source ?? "");
}

// Shows [title](https://...) as a link that opens in a new tab. Other text goes through `rest`.
export function withLinks(text: string, rest: (part: string, key: number) => ReactNode): ReactNode[] {
  return text.split(/(\[[^\]\n]+\]\(https?:\/\/[^\s)]+\))/g).map((part, i) => {
    const link = part.match(/^\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)$/);
    return link
      ? <a key={i} href={link[2]} target="_blank" rel="noopener noreferrer" style={{ color: "#2D5A8E", textDecoration: "underline", overflowWrap: "anywhere" }}>{link[1]}</a>
      : <Fragment key={i}>{rest(part, i)}</Fragment>;
  });
}
