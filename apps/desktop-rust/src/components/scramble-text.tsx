import { useEffect, useState } from "react";

const GLYPHS = "&^&*@^*&#@^&";

function scramble(length: number): string {
  return Array.from({ length }, (_, index) =>
    index > 0 && index % 6 === 5
      ? " "
      : GLYPHS[Math.floor(Math.random() * GLYPHS.length)],
  ).join("");
}

/**
 * Status text that reads as random ASCII glyphs while the app is loading.
 * The real label stays available to assistive technology and tooltips.
 */
export function ScrambleText({
  text,
  className = "",
}: Readonly<{ text: string; className?: string }>) {
  const [display, setDisplay] = useState(() => scramble(text.length));

  useEffect(() => {
    setDisplay(scramble(text.length));
    const timer = window.setInterval(
      () => setDisplay(scramble(text.length)),
      120,
    );
    return () => window.clearInterval(timer);
  }, [text]);

  return (
    <span className={className} title={text}>
      <span aria-hidden="true">{display}</span>
      <span className="sr-only">{text}</span>
    </span>
  );
}
