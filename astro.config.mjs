import mdx from "@astrojs/mdx";
import react from "@astrojs/react";
import sitemap from "@astrojs/sitemap";
import tailwindcss from "@tailwindcss/vite";
import AutoImport from "astro-auto-import";
import { defineConfig, sharpImageService, fontProviders } from "astro/config";
import remarkCollapse from "remark-collapse";
import remarkToc from "remark-toc";
import config from "./src/config/config.json";
import theme from "./src/config/theme.json";

// Helper to parse font string format: "FontName:wght@400;500;600;700"
function parseFontString(fontStr) {
  const [name, weightPart] = fontStr.split(":");
  let weights = [400]; // default weight

  if (weightPart) {
    // Extract weights from wght@400;500;600 format
    const weightMatch = weightPart.match(/wght@?([\d;]+)/);
    if (weightMatch) {
      weights = weightMatch[1].split(";").map((w) => parseInt(w, 10));
    }
  }

  // remove + from font name and add space
  const cleanName = name.replace(/\+/g, " ");
  return { name: cleanName, weights };
}

// Build fonts configuration from theme.json
const fontsConfig = Object.entries(theme.fonts.font_family)
  .filter(([key]) => !key.includes("_type")) // Filter out type entries
  .map(([key, fontStr]) => {
    const { name, weights } = parseFontString(fontStr);
    const typeKey = `${key}_type`;
    const fallback = theme.fonts.font_family[typeKey] || "sans-serif";

    return {
      name,
      cssVariable: `--font-${key}`,
      provider: fontProviders.google(),
      weights,
      display: "swap",
      fallbacks: [fallback],
      // Nur "latin": Ohne diese Angabe laedt Astro jeden Schnitt zusaetzlich
      // als latin-ext und praeloaded alles mit hoechster Prioritaet — auf einer
      // deutschsprachigen Seite werden die ext-Dateien nie gebraucht.
      subsets: ["latin"],
    };
  });

// https://astro.build/config
export default defineConfig({
  site: config.site.base_url ? config.site.base_url : "http://examplesite.com",
  base: config.site.base_path ? config.site.base_path : "/",
  trailingSlash: config.site.trailing_slash ? "always" : "never",
  image: { service: sharpImageService() },
  vite: {
    plugins: [tailwindcss()],
    // Nur fuer `npm run dev`: Raum-Server lokal (docker run -p 3002:80
    // excalidraw/excalidraw-room:sha-03ff435). In Produktion macht das Traefik.
    server: {
      proxy: {
        "/zeichnung-sync": {
          target: "http://localhost:3002",
          ws: true,
          rewrite: (p) => p.replace(/^\/zeichnung-sync/, ""),
        },
        // Bildschirm zeigen lokal: Dienst auf Port 8190 starten
        "/hilfe-api": { target: "http://127.0.0.1:8190", ws: true },
        // Buchung lokal: Dienst aus dem eigenen Repo auf Port 8788 starten
        "/buchung-api": {
          target: "http://localhost:8788",
          rewrite: (p) => p.replace(/^\/buchung-api/, ""),
        },
      },
    },
  },
  fonts: fontsConfig,
  integrations: [
    react(),
    // /zeichnung, /check und /hilfe sind Werkzeuge, /sion-datenschutz gehoert zu einer App —
    // alles keine Inhaltsseiten, nicht in die Sitemap.
    sitemap({
      filter: (page) => !/\/(zeichnung|check|hilfe|sion-datenschutz|termin\/absagen|portal)\//.test(page),
    }),
    AutoImport({
      imports: [
        "@/shortcodes/Button",
        "@/shortcodes/Accordion",
        "@/shortcodes/Notice",
        "@/shortcodes/Video",
        "@/shortcodes/Youtube",
        "@/shortcodes/Tabs",
        "@/shortcodes/Tab",
      ],
    }),
    mdx(),
  ],
  markdown: {
    remarkPlugins: [remarkToc, [remarkCollapse, { test: "Table of contents" }]],
    shikiConfig: { theme: "one-dark-pro", wrap: true },
  },
});
