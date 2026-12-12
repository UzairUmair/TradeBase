// Rasterises assets/branding/*.svg into the PNGs referenced by app.json.
// Usage: node scripts/generate-brand-assets.mjs   (CHROME_PATH overrides the browser)
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import puppeteer from "puppeteer-core";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = path.join(root, "assets", "branding");
const chrome = process.env.CHROME_PATH ?? "/usr/local/bin/google-chrome";
const interTtf = path.join(
  root,
  "node_modules/@expo-google-fonts/inter/700Bold/Inter_700Bold.ttf",
);

const targets = [
  { svg: "app-icon.svg", png: "icon.png", size: 1024, transparent: false },
  {
    svg: "adaptive-foreground.svg",
    png: "adaptive-foreground.png",
    size: 1024,
    transparent: true,
  },
  {
    svg: "adaptive-monochrome.svg",
    png: "adaptive-monochrome.png",
    size: 1024,
    transparent: true,
  },
  {
    svg: "splash-icon.svg",
    png: "splash-icon.png",
    size: 512,
    transparent: true,
  },
  { svg: "app-icon.svg", png: "favicon.png", size: 96, transparent: false },
];

const brand = JSON.parse(
  await readFile(path.join(root, "src/config/brand.json"), "utf8"),
);
const escape = (value) =>
  String(value)
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;");
for (const filename of new Set(targets.map((target) => target.svg))) {
  const mono = filename.includes("monochrome");
  const opaque = filename === "app-icon.svg";
  const { viewBox, columns, base } = brand.logo;
  const symbol =
    columns
      .map(
        (d) =>
          `<path d="${escape(d)}" fill="${mono ? "#000000" : "#FFFFFF"}"/>`,
      )
      .join("") +
    `<rect x="${base.x}" y="${base.y}" width="${base.width}" height="${base.height}" rx="${base.rx}" fill="${mono ? "#000000" : "#6EE7B7"}"/>`;
  // A 40.5% square has a 61.9 dp diagonal on Android’s 108 dp layer.
  const side = 1024 * (opaque ? 0.82 : filename.includes("adaptive") ? 0.54 : 0.56);
  const inset = (1024 - side) / 2;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">${opaque ? `<rect width="1024" height="1024" fill="${escape(brand.assets.iconBackground)}"/>` : ""}<g transform="translate(${inset} ${inset}) scale(${side / viewBox})">${symbol}</g></svg>`;
  await writeFile(path.join(dir, filename), svg + "\n");
}

const fontCss = `@font-face{font-family:'Inter';font-weight:700;src:url('${pathToFileURL(interTtf).href}') format('truetype');}`;

const browser = await puppeteer.launch({
  executablePath: chrome,
  headless: true,
  args: [
    "--no-sandbox",
    "--disable-setuid-sandbox",
    "--allow-file-access-from-files",
  ],
});

try {
  const page = await browser.newPage();
  for (const t of targets) {
    const svg = await readFile(path.join(dir, t.svg), "utf8");
    await page.setViewport({
      width: t.size,
      height: t.size,
      deviceScaleFactor: 1,
    });
    await page.setContent(
      `<!doctype html><style>${fontCss}html,body{margin:0;background:transparent}svg{display:block;width:${t.size}px;height:${t.size}px}</style>${svg}`,
      { waitUntil: "load" },
    );
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({
      path: path.join(dir, t.png),
      omitBackground: t.transparent,
      clip: { x: 0, y: 0, width: t.size, height: t.size },
    });
    console.log(`wrote assets/branding/${t.png} (${t.size}x${t.size})`);
  }
} finally {
  await browser.close();
}
