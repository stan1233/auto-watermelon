import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import esbuild from "esbuild";
import postcss from "postcss";
import tailwindPostcss from "@tailwindcss/postcss";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const cssPath = path.join(rootDir, "src", "app", "globals.css");
const entryPath = path.join(rootDir, "src", "standalone.tsx");
const tsconfigPath = path.join(rootDir, "tsconfig.json");
const outPath = path.join(rootDir, "watermelon.html");

function escapeInlineScript(code) {
  return code.replace(/<\/script/gi, "<\\/script");
}

function escapeInlineStyle(code) {
  return code.replace(/<\/style/gi, "<\\/style");
}

async function main() {
  const rawCss = await fs.readFile(cssPath, "utf8");

  const cssResult = await postcss([
    tailwindPostcss({
      base: rootDir,
      optimize: { minify: true },
    }),
  ]).process(rawCss, {
    from: cssPath,
    map: false,
  });

  const compiledCss = cssResult.css;
  const cssBytes = Buffer.byteLength(compiledCss, "utf8");
  if (cssBytes <= 2000) {
    throw new Error(
      `Compiled Tailwind CSS is unexpectedly small (${cssBytes} bytes <= 2000 bytes).`
    );
  }

  const jsResult = await esbuild.build({
    entryPoints: [entryPath],
    bundle: true,
    minify: true,
    format: "iife",
    jsx: "automatic",
    tsconfig: tsconfigPath,
    define: {
      "process.env.NODE_ENV": '"production"',
    },
    write: false,
  });

  const jsFile = jsResult.outputFiles?.[0];
  if (!jsFile) {
    throw new Error("esbuild produced no output file.");
  }

  const compiledJs = jsFile.text;
  const jsBytes = Buffer.byteLength(compiledJs, "utf8");

  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no" />
<meta name="theme-color" content="#fff6e8" />
<title>全自动合成大西瓜</title>
<style>${escapeInlineStyle(compiledCss)}</style>
</head>
<body class="min-h-screen overflow-x-hidden antialiased no-select">
<div id="root"></div>
<script>${escapeInlineScript(compiledJs)}</script>
</body>
</html>
`;

  await fs.writeFile(outPath, html, "utf8");
  const totalBytes = Buffer.byteLength(html, "utf8");

  console.log(
    `Built ${outPath} (${(totalBytes / 1024).toFixed(1)} KB total | CSS: ${(cssBytes / 1024).toFixed(1)} KB | JS: ${(jsBytes / 1024).toFixed(1)} KB)`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
