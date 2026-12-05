// The red New marks in the Intelligence Hub (Dec 5, 2026): "NEW" on a card, "2 NEW" on its pill.
// Same red as the Support Tickets number in the menu.

export default function NewBadge({ count }: { count?: number }) {
  return (
    <span style={{
      display: "inline-block", background: "#E53935", color: "#FFFFFF",
      fontFamily: "'Montserrat', sans-serif", fontSize: "0.58rem", fontWeight: 700,
      letterSpacing: "0.08em", textTransform: "uppercase", lineHeight: 1.4,
      padding: "2px 8px", borderRadius: 20, whiteSpace: "nowrap", flexShrink: 0,
    }}>
      {count === undefined ? "New" : `${count} New`}
    </span>
  );
}
