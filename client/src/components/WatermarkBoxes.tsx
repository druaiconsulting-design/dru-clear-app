// The Watermark and Corner boxes.
import type { CSSProperties } from "react";
import { CORNERS, LOGO_CHOICES, type Corner, type LogoChoice, type WatermarkChoice } from "../lib/watermark";

export default function WatermarkBoxes({ id, value, disabled, onChange, labelStyle, fieldStyle }: {
  id: string; value: WatermarkChoice; disabled?: boolean; onChange: (next: WatermarkChoice) => void;
  labelStyle: CSSProperties; fieldStyle: CSSProperties;
}) {
  const off = disabled || value.logo === "none";
  return (
    <div style={{ display: "flex", gap: "0.9rem", flexWrap: "wrap" }}>
      <div style={{ width: 220 }}>
        <label htmlFor={`${id}-logo`} style={labelStyle}>Watermark</label>
        <select id={`${id}-logo`} style={fieldStyle} value={value.logo} disabled={disabled} onChange={e => onChange({ ...value, logo: e.target.value as LogoChoice })}>
          {LOGO_CHOICES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
        </select>
      </div>
      <div style={{ width: 220 }}>
        <label htmlFor={`${id}-corner`} style={labelStyle}>Corner</label>
        <select id={`${id}-corner`} style={fieldStyle} value={value.corner} disabled={off} onChange={e => onChange({ ...value, corner: e.target.value as Corner })}>
          {CORNERS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
        </select>
      </div>
    </div>
  );
}
