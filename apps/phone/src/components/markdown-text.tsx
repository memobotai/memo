import { Linking, Platform, StyleSheet, Text, View } from "react-native";
import type { Palette } from "@/src/theme";

type Block =
  | { type: "code"; language: string; text: string }
  | { type: "heading"; level: number; text: string }
  | { type: "list"; ordered: boolean; items: string[] }
  | { type: "quote"; text: string }
  | { type: "paragraph"; text: string }
  | { type: "rule" };

type InlineStyle = Readonly<{
  palette: Palette;
  fontSize: number;
  lineHeight: number;
}>;

const MONO = Platform.select({
  ios: "Menlo",
  android: "monospace",
  default: "monospace",
});

function parseBlocks(source: string): Block[] {
  const lines = source.replaceAll("\r\n", "\n").split("\n");
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  let listItems: string[] = [];
  let listOrdered = false;
  let quote: string[] = [];

  const flushParagraph = () => {
    if (paragraph.length) {
      blocks.push({ type: "paragraph", text: paragraph.join("\n") });
      paragraph = [];
    }
  };
  const flushList = () => {
    if (listItems.length) {
      blocks.push({ type: "list", ordered: listOrdered, items: listItems });
      listItems = [];
    }
  };
  const flushQuote = () => {
    if (quote.length) {
      blocks.push({ type: "quote", text: quote.join("\n") });
      quote = [];
    }
  };
  const flushAll = () => {
    flushParagraph();
    flushList();
    flushQuote();
  };

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const trimmed = line.trim();

    if (trimmed.startsWith("```")) {
      flushAll();
      const language = trimmed.slice(3).trim();
      const code: string[] = [];
      index += 1;
      while (index < lines.length && !lines[index].trim().startsWith("```")) {
        code.push(lines[index]);
        index += 1;
      }
      blocks.push({ type: "code", language, text: code.join("\n") });
      continue;
    }

    if (!trimmed) {
      flushAll();
      continue;
    }

    const heading = /^(#{1,4})\s+(.*)$/.exec(trimmed);
    if (heading) {
      flushAll();
      blocks.push({
        type: "heading",
        level: heading[1].length,
        text: heading[2],
      });
      continue;
    }

    if (/^(:?-{3,}:?|\*{3,}|_{3,})$/.test(trimmed)) {
      flushAll();
      blocks.push({ type: "rule" });
      continue;
    }

    if (trimmed.startsWith("> ")) {
      flushParagraph();
      flushList();
      quote.push(trimmed.slice(2));
      continue;
    }

    const bullet = /^[-*+]\s+(.*)$/.exec(trimmed);
    const numbered = /^\d+[.)]\s+(.*)$/.exec(trimmed);
    if (bullet || numbered) {
      flushParagraph();
      flushQuote();
      const ordered = Boolean(numbered);
      if (listItems.length && listOrdered !== ordered) flushList();
      listOrdered = ordered;
      listItems.push((bullet ? bullet[1] : numbered?.[1]) ?? "");
      continue;
    }

    flushList();
    flushQuote();
    paragraph.push(line);
  }

  flushAll();
  return blocks;
}

const INLINE_PATTERN =
  /(`[^`\n]+`|\*\*[^*\n]+\*\*|__[^_\n]+__|\*[^*\n]+\*|_[^_\n]+_|~~[^~\n]+~~|\[[^\]\n]+\]\([^)\n]+\))/g;

function renderInline(
  text: string,
  inline: InlineStyle,
  keyPrefix: string,
): React.ReactNode[] {
  const parts = text.split(INLINE_PATTERN).filter((part) => part.length > 0);
  return parts.map((part, index) => {
    const key = `${keyPrefix}:${index}`;
    const base = { fontSize: inline.fontSize, lineHeight: inline.lineHeight };

    if (part.startsWith("`") && part.endsWith("`")) {
      return (
        <Text
          key={key}
          style={[
            base,
            styles.inlineCode,
            { color: inline.palette.foreground, backgroundColor: inline.palette.secondary },
          ]}
        >
          {part.slice(1, -1)}
        </Text>
      );
    }
    if (part.startsWith("**") && part.endsWith("**")) {
      return (
        <Text key={key} style={[base, styles.bold]}>
          {part.slice(2, -2)}
        </Text>
      );
    }
    if (part.startsWith("__") && part.endsWith("__")) {
      return (
        <Text key={key} style={[base, styles.bold]}>
          {part.slice(2, -2)}
        </Text>
      );
    }
    if (
      (part.startsWith("*") && part.endsWith("*")) ||
      (part.startsWith("_") && part.endsWith("_"))
    ) {
      return (
        <Text key={key} style={[base, styles.italic]}>
          {part.slice(1, -1)}
        </Text>
      );
    }
    if (part.startsWith("~~") && part.endsWith("~~")) {
      return (
        <Text key={key} style={[base, styles.strike]}>
          {part.slice(2, -2)}
        </Text>
      );
    }
    const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(part);
    if (link) {
      return (
        <Text
          key={key}
          style={[base, { color: inline.palette.brand, textDecorationLine: "underline" }]}
          onPress={() => {
            void Linking.openURL(link[2]).catch(() => undefined);
          }}
        >
          {link[1]}
        </Text>
      );
    }
    return (
      <Text key={key} style={base}>
        {part}
      </Text>
    );
  });
}

export function MarkdownText({
  text,
  palette,
  fontSize,
  lineHeight,
}: Readonly<{
  text: string;
  palette: Palette;
  fontSize: number;
  lineHeight: number;
}>) {
  const blocks = parseBlocks(text);
  const inline: InlineStyle = { palette, fontSize, lineHeight };

  return (
    <View style={styles.root}>
      {blocks.map((block, blockIndex) => {
        const key = `block:${blockIndex}`;
        switch (block.type) {
          case "code":
            return (
              <View
                key={key}
                style={[
                  styles.codeBlock,
                  {
                    backgroundColor: palette.secondary,
                    borderColor: palette.border,
                  },
                ]}
              >
                {block.language ? (
                  <Text
                    style={[
                      styles.codeLanguage,
                      { color: palette.mutedForeground },
                    ]}
                  >
                    {block.language}
                  </Text>
                ) : null}
                <Text
                  style={[
                    styles.codeText,
                    { color: palette.foreground, fontSize: Math.max(12, fontSize - 3) },
                  ]}
                >
                  {block.text}
                </Text>
              </View>
            );
          case "heading": {
            const scale =
              block.level === 1 ? 1.3 : block.level === 2 ? 1.18 : 1.08;
            return (
              <Text
                key={key}
                style={[
                  styles.heading,
                  {
                    color: palette.foreground,
                    fontSize: Math.round(fontSize * scale),
                    lineHeight: Math.round(lineHeight * scale),
                  },
                ]}
              >
                {renderInline(block.text, inline, key)}
              </Text>
            );
          }
          case "list":
            return (
              <View key={key} style={styles.list}>
                {block.items.map((item, itemIndex) => (
                  <View key={`${key}:${itemIndex}`} style={styles.listRow}>
                    <Text
                      style={[
                        styles.listMarker,
                        {
                          color: palette.mutedForeground,
                          fontSize,
                          lineHeight,
                        },
                      ]}
                    >
                      {block.ordered ? `${itemIndex + 1}.` : "•"}
                    </Text>
                    <Text
                      style={[
                        styles.listText,
                        { color: palette.foreground, fontSize, lineHeight },
                      ]}
                    >
                      {renderInline(item, inline, `${key}:${itemIndex}`)}
                    </Text>
                  </View>
                ))}
              </View>
            );
          case "quote":
            return (
              <View
                key={key}
                style={[
                  styles.quote,
                  { borderLeftColor: palette.mutedForeground },
                ]}
              >
                <Text
                  style={[
                    { color: palette.mutedForeground, fontSize, lineHeight },
                  ]}
                >
                  {renderInline(block.text, inline, key)}
                </Text>
              </View>
            );
          case "rule":
            return (
              <View
                key={key}
                style={[styles.rule, { backgroundColor: palette.border }]}
              />
            );
          case "paragraph":
          default:
            return (
              <Text
                key={key}
                style={[
                  styles.paragraph,
                  { color: palette.foreground, fontSize, lineHeight },
                ]}
              >
                {renderInline(block.text, inline, key)}
              </Text>
            );
        }
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    gap: 8,
  },
  paragraph: {
    letterSpacing: -0.1,
  },
  heading: {
    fontWeight: "700",
    letterSpacing: -0.2,
  },
  bold: { fontWeight: "700" },
  italic: { fontStyle: "italic" },
  strike: { textDecorationLine: "line-through" },
  inlineCode: {
    fontFamily: MONO,
    paddingHorizontal: 3,
    borderRadius: 4,
  },
  codeBlock: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 4,
  },
  codeLanguage: {
    fontSize: 10,
    fontWeight: "600",
    textTransform: "uppercase",
    letterSpacing: 0.4,
  },
  codeText: {
    fontFamily: MONO,
    lineHeight: 19,
  },
  list: {
    gap: 3,
  },
  listRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 6,
    paddingLeft: 2,
  },
  listMarker: {
    minWidth: 16,
  },
  listText: {
    flex: 1,
    letterSpacing: -0.1,
  },
  quote: {
    borderLeftWidth: 3,
    paddingLeft: 9,
  },
  rule: {
    height: StyleSheet.hairlineWidth,
    width: "100%",
  },
});
