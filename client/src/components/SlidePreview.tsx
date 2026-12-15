// A small copy of one lesson slide, drawn in the browser with the same styling Build PDF uses, so DeAnna sees a
// layout or picture change right away. Tap it to see it larger. The slide is drawn at its real size (1280 by 720)
// and scaled down to fit.
import { useEffect, useRef, useState } from "react";

export type DeckPreviewStyle = { css: string; fit: string };

const page = (style: DeckPreviewStyle, html: string): string =>
  `<!doctype html><html><head><meta charset="utf-8"><style>${style.css}</style></head><body>${html}` +
  `<script>addEventListener('load', function () { document.fonts.ready.then(function () { ${style.fit}; }); });</script></body></html>`;

function Frame({ srcDoc, label }: { srcDoc: string; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [seen, setSeen] = useState(false);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const size = new ResizeObserver(() => setWidth(el.clientWidth));
    size.observe(el);
    // A deck has many slides, so each one is drawn when it comes near the screen.
    const near = new IntersectionObserver(entries => { if (entries.some(e => e.isIntersecting)) { setSeen(true); near.disconnect(); } }, { rootMargin: "400px" });
    near.observe(el);
    return () => { size.disconnect(); near.disconnect(); };
  }, []);

  return (
    <div ref={box} style={{ width: "100%", aspectRatio: "16 / 9", position: "relative", overflow: "hidden", background: "#FAFAF8" }}>
      {seen && width > 0 && (
        <iframe title={label} sandbox="allow-scripts" srcDoc={srcDoc} scrolling="no" tabIndex={-1}
          style={{ width: 1280, height: 720, border: 0, position: "absolute", left: 0, top: 0, transformOrigin: "0 0", transform: `scale(${width / 1280})`, pointerEvents: "none" }} />
      )}
    </div>
  );
}

export default function SlidePreview({ style, html, label }: { style: DeckPreviewStyle; html: string; label: string }) {
  const [large, setLarge] = useState(false);
  const srcDoc = page(style, html);
  return (
    <>
      <button type="button" aria-label={`${label}, tap to see it larger`} onClick={() => setLarge(true)}
        style={{ display: "block", width: "100%", maxWidth: 420, marginTop: "0.6rem", padding: 0, border: "1px solid rgba(10,35,66,0.2)", borderRadius: 4, overflow: "hidden", cursor: "pointer", background: "none" }}>
        <Frame srcDoc={srcDoc} label={label} />
      </button>
      {large && (
        <div role="dialog" aria-label={label} onClick={() => setLarge(false)}
          style={{ position: "fixed", inset: 0, zIndex: 2000, background: "rgba(7,26,46,0.9)", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: "0.75rem", padding: "1rem" }}>
          <div style={{ width: "min(100%, 1100px, 150vh)" }}><Frame srcDoc={srcDoc} label={label} /></div>
          <button type="button" style={{ fontFamily: "'Montserrat', sans-serif", fontSize: "0.7rem", fontWeight: 700, padding: "0.5rem 1.25rem", borderRadius: 6, border: "none", background: "#D4AF37", color: "#0A2342", cursor: "pointer" }}>Close</button>
        </div>
      )}
    </>
  );
}
