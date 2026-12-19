// Bundle the same entry point as the website, with no external requests.
const art: Record<string, string> = {};
for await (const path of new Bun.Glob("img/*.webp").scan(".")) {
  const name = path.slice(4,-5);
  art[name] = "data:image/webp;base64," + Buffer.from(await Bun.file(path).arrayBuffer()).toString("base64");
}

const result = await Bun.build({
  entrypoints: ["src/main.ts"],
  target: "browser",
  define: {OPUS_ART: "embeddedArt"},
});
if (!result.success) throw new AggregateError(result.logs, "Portable build failed");
const code = `const embeddedArt = ${JSON.stringify(art)};\n` + await result.outputs[0].text();
const css = (await Bun.file("style.css").text() + "\n" + await Bun.file("bestiary.css").text())
  .replace(/url\(img\/(\w+)\.webp\)/g, (_,name: string) => {
    if (!art[name]) throw new Error("Missing image " + name);
    return "url(" + art[name] + ")";
  });
const page = (await Bun.file("index.html").text())
  .replace(/<link rel="preload".*?>/, "")
  .replace(/<link rel="stylesheet".*?>/g, "")
  .replace("</head>", () => "<style>" + css + "</style></head>")
  .replace('<script type="module" src="dist/main.js"></script>', () =>
    '<script type="module">' + code.replace(/<\/script/gi,"<\\/script") + "</script>");
await Bun.write("dist/Magnum-Opus.html",page);
console.log("Wrote dist/Magnum-Opus.html");
export {};
