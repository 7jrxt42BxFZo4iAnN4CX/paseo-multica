import { t } from "./i18n";
import { Icon, Markdown } from "@getpaseo/plugin/client/ui";
import type { ComponentRef, ReactNode } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import type { Ui } from "./bits";
import { splitHtmlFences } from "./html-fence";
import {
  HTML_PREVIEW_MAX_HEIGHT,
  HTML_PREVIEW_MESSAGE_TYPE,
  buildHtmlPreviewDocument,
  type HtmlPreviewTheme,
} from "./html-preview";

const COLLAPSED_HEIGHT = 480;
const FALLBACK_HEIGHT = 160;
const HEIGHT_TIMEOUT_MS = 1000;

interface WebIframe {
  contentWindow: unknown;
  style: Record<string, string>;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  remove(): void;
}

interface WebContainer {
  appendChild(node: unknown): void;
}

interface WebDocument {
  createElement(tag: "iframe"): WebIframe;
}

interface WebMessageEvent {
  source: unknown;
  origin: string;
  data: unknown;
}

interface WebMessageTarget {
  addEventListener(type: "message", listener: (event: WebMessageEvent) => void): void;
  removeEventListener(type: "message", listener: (event: WebMessageEvent) => void): void;
}

function HtmlPreviewFrame({
  documentHtml,
  title,
  colorScheme,
  height,
  scrollable,
  onHeight,
}: {
  documentHtml: string;
  title: string;
  colorScheme: "dark" | "light";
  height: number;
  scrollable: boolean;
  onHeight(height: number): void;
}) {
  const hostRef = useRef<ComponentRef<typeof View>>(null);
  const frameRef = useRef<WebIframe | null>(null);

  useEffect(() => {
    const container = hostRef.current as unknown as WebContainer | null;
    const targetDocument = (globalThis as { document?: WebDocument }).document;
    if (!container || !targetDocument || typeof container.appendChild !== "function") return;
    const iframe = targetDocument.createElement("iframe");
    iframe.setAttribute("sandbox", "allow-scripts");
    iframe.setAttribute("referrerpolicy", "no-referrer");
    iframe.setAttribute("title", title);
    iframe.setAttribute("srcdoc", documentHtml);
    iframe.style.display = "block";
    iframe.style.width = "100%";
    iframe.style.height = "100%";
    iframe.style.border = "0";
    iframe.style.background = "transparent";
    iframe.style.colorScheme = colorScheme;
    iframe.style.pointerEvents = scrollable ? "auto" : "none";
    if (scrollable) iframe.removeAttribute("tabindex");
    else iframe.setAttribute("tabindex", "-1");
    frameRef.current = iframe;
    container.appendChild(iframe);
    return () => {
      frameRef.current = null;
      iframe.remove();
    };
  }, [documentHtml]);

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    frame.setAttribute("title", title);
    frame.style.pointerEvents = scrollable ? "auto" : "none";
    if (scrollable) frame.removeAttribute("tabindex");
    else frame.setAttribute("tabindex", "-1");
    frame.style.colorScheme = colorScheme;
  }, [documentHtml, title, colorScheme, scrollable]);

  useEffect(() => {
    const targetWindow = globalThis as unknown as Partial<WebMessageTarget>;
    const addListener = targetWindow.addEventListener;
    const removeListener = targetWindow.removeEventListener;
    if (typeof addListener !== "function" || typeof removeListener !== "function") return;
    const onMessage = (event: WebMessageEvent) => {
      const frame = frameRef.current;
      if (!frame || event.source !== frame.contentWindow) return;
      if (event.origin !== "null" && event.origin !== "") return;
      const payload = event.data as { type?: unknown; height?: unknown } | null;
      if (!payload || typeof payload !== "object" || payload.type !== HTML_PREVIEW_MESSAGE_TYPE) return;
      if (typeof payload.height !== "number" || !Number.isFinite(payload.height)) return;
      onHeight(Math.min(HTML_PREVIEW_MAX_HEIGHT, Math.max(0, Math.ceil(payload.height))));
    };
    addListener.call(targetWindow, "message", onMessage);
    return () => removeListener.call(targetWindow, "message", onMessage);
  }, [onHeight]);

  return <View ref={hostRef} style={{ width: "100%", height }} />;
}

function ModeTab({
  ui,
  label,
  active,
  onPress,
}: {
  ui: Ui;
  label: string;
  active: boolean;
  onPress(): void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={({ pressed }) => [
        {
          paddingHorizontal: 8,
          paddingVertical: 3,
          borderRadius: 6,
          backgroundColor: active ? ui.c.fill : "transparent",
        },
        pressed && ui.s.pressed,
      ]}
    >
      <Text style={{ fontSize: 12, fontWeight: active ? "600" : "500", color: active ? ui.c.fg : ui.c.muted }}>
        {label}
      </Text>
    </Pressable>
  );
}

function HtmlHeader({ ui, title, children }: { ui: Ui; title: string; children?: ReactNode }) {
  return (
    <View
      style={[
        ui.s.row,
        {
          gap: 6,
          paddingHorizontal: 10,
          paddingVertical: 6,
          borderBottomWidth: 1,
          borderColor: ui.c.border,
          backgroundColor: ui.c.card,
        },
      ]}
    >
      <Icon name="Code" size={13} color={ui.c.muted} />
      <Text style={{ fontSize: 12, fontWeight: "600", color: ui.c.muted, letterSpacing: 0.3 }}>{title}</Text>
      <View style={ui.s.grow} />
      {children}
    </View>
  );
}

function SourceText({ ui, source }: { ui: Ui; source: string }) {
  return (
    <Text
      selectable
      style={[
        ui.s.code,
        {
          borderWidth: 0,
          borderRadius: 0,
          backgroundColor: ui.c.canvas,
          padding: 12,
          lineHeight: 18,
        },
      ]}
    >
      {source}
    </Text>
  );
}

function HtmlFenceCard({ ui, source }: { ui: Ui; source: string }) {
  const [mode, setMode] = useState<"preview" | "source">("preview");
  const [height, setHeight] = useState<number | null>(null);
  const [measureFailed, setMeasureFailed] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const theme = useMemo<HtmlPreviewTheme>(
    () => ({ dark: ui.c.dark, background: ui.c.canvas, foreground: ui.c.fg }),
    [ui.c.dark, ui.c.canvas, ui.c.fg],
  );
  const documentHtml = useMemo(() => buildHtmlPreviewDocument(source, theme), [source, theme]);

  useEffect(() => {
    setHeight(null);
    setMeasureFailed(false);
    setExpanded(false);
  }, [source]);

  useEffect(() => {
    if (documentHtml === null || height !== null || mode !== "preview") return;
    const timer = setTimeout(() => setMeasureFailed(true), HEIGHT_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [documentHtml, height, mode]);

  if (documentHtml === null) {
    return (
      <View style={[ui.s.card, { overflow: "hidden", backgroundColor: ui.c.canvas }]}>
        <HtmlHeader ui={ui} title={t("HtmlBlock.6")} />
        <SourceText ui={ui} source={source} />
      </View>
    );
  }

  if (measureFailed && height === null) {
    return (
      <View style={[ui.s.card, { overflow: "hidden", backgroundColor: ui.c.canvas }]}>
        <HtmlHeader ui={ui} title={t("HtmlBlock.6")} />
        <SourceText ui={ui} source={source} />
      </View>
    );
  }

  const overflowing = height !== null && height > COLLAPSED_HEIGHT;
  const displayedHeight = height === null ? FALLBACK_HEIGHT : overflowing && !expanded ? COLLAPSED_HEIGHT : height;
  const scrollable = !overflowing || expanded;

  return (
    <View style={[ui.s.card, { overflow: "hidden", backgroundColor: ui.c.canvas }]}>
      <HtmlHeader ui={ui} title={mode === "preview" ? t("HtmlBlock.5") : t("HtmlBlock.6")}>
        <ModeTab ui={ui} label={t("HtmlBlock.1")} active={mode === "preview"} onPress={() => setMode("preview")} />
        <ModeTab ui={ui} label={t("HtmlBlock.2")} active={mode === "source"} onPress={() => setMode("source")} />
      </HtmlHeader>
      {mode === "preview" ? (
        <>
          <HtmlPreviewFrame
            documentHtml={documentHtml}
            title={t("HtmlBlock.5")}
            colorScheme={theme.dark ? "dark" : "light"}
            height={displayedHeight}
            scrollable={scrollable}
            onHeight={setHeight}
          />
          {overflowing ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={expanded ? t("HtmlBlock.4") : t("HtmlBlock.3")}
              accessibilityState={{ expanded }}
              onPress={() => setExpanded((current) => !current)}
              style={({ pressed }) => [
                ui.s.row,
                {
                  justifyContent: "center",
                  gap: 4,
                  paddingVertical: 7,
                  borderTopWidth: 1,
                  borderColor: ui.c.border,
                  backgroundColor: ui.c.card,
                },
                pressed && ui.s.pressed,
              ]}
            >
              <Text style={{ fontSize: 12, fontWeight: "500", color: ui.c.brand }}>
                {expanded ? t("HtmlBlock.4") : t("HtmlBlock.3")}
              </Text>
              <Icon name={expanded ? "ChevronUp" : "ChevronDown"} size={13} color={ui.c.brand} />
            </Pressable>
          ) : null}
        </>
      ) : (
        <SourceText ui={ui} source={source} />
      )}
    </View>
  );
}

export function MarkdownWithHtml({
  ui,
  children,
  transformMarkdown,
}: {
  ui: Ui;
  children: string;
  transformMarkdown?: (text: string) => string;
}) {
  const segments = useMemo(() => splitHtmlFences(children), [children]);
  const hasHtml = segments.some((segment) => segment.kind === "html");
  if (!hasHtml) {
    return <Markdown>{transformMarkdown ? transformMarkdown(children) : children}</Markdown>;
  }
  if (Platform.OS !== "web") {
    const fallback = segments
      .map((segment) => {
        const text = transformMarkdown
          ? transformMarkdown(segment.kind === "html" ? segment.source : segment.text)
          : segment.kind === "html"
            ? segment.source
            : segment.text;
        return segment.kind === "html" ? htmlFence(text) : text;
      })
      .join("\n");
    return <Markdown>{fallback}</Markdown>;
  }
  return (
    <View style={{ gap: 10 }}>
      {segments.map((segment, index) =>
        segment.kind === "html" ? (
          <HtmlFenceCard
            key={`html-${index}`}
            ui={ui}
            source={transformMarkdown ? transformMarkdown(segment.source) : segment.source}
          />
        ) : (
          <Markdown key={`markdown-${index}`}>
            {transformMarkdown ? transformMarkdown(segment.text) : segment.text}
          </Markdown>
        ),
      )}
    </View>
  );
}

function htmlFence(source: string): string {
  let longest = 3;
  let run = 0;
  for (let index = 0; index < source.length; index++) {
    if (source[index] === "`") {
      run++;
      if (run > longest) longest = run;
    } else {
      run = 0;
    }
  }
  const marker = "`".repeat(longest + 1);
  return `${marker}html\n${source}\n${marker}`;
}
