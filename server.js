import express from "express";
import { chromium } from "playwright";
import { randomUUID } from "node:crypto";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";

const app = express();
app.use(express.json({ limit: "2mb" }));
app.use(express.static("public"));

let browser;
let page;
let currentUrl = "about:blank";
const sessions = new Map();

async function ensurePage() {
  if (!browser || !browser.isConnected()) {
    browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    page = await context.newPage();
    page.setDefaultTimeout(10000);
  }
  return page;
}

async function navigate(url) {
  const p = await ensurePage();
  const parsed = new URL(url);
  if (!["http:", "https:"].includes(parsed.protocol)) throw new Error("Only http and https URLs are allowed.");
  await p.goto(parsed.href, { waitUntil: "domcontentloaded", timeout: 30000 });
  currentUrl = p.url();
  return { url: currentUrl, title: await p.title() };
}

async function clickAt(x, y) {
  const p = await ensurePage();
  await p.mouse.click(Number(x), Number(y));
  return { url: p.url(), title: await p.title() };
}

async function typeText(text) {
  const p = await ensurePage();
  await p.keyboard.type(String(text));
  return { url: p.url(), title: await p.title() };
}

async function screenshot() {
  const p = await ensurePage();
  return await p.screenshot({ type: "png" });
}

const mcp = new Server(
  { name: "chat-browser", version: "0.1.0" },
  { capabilities: { tools: {} } }
);

mcp.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    { name: "browser_open", description: "Open an HTTP or HTTPS webpage in the shared browser.", inputSchema: { type: "object", properties: { url: { type: "string" } }, required: ["url"] } },
    { name: "browser_click", description: "Click at x,y coordinates in the shared browser viewport.", inputSchema: { type: "object", properties: { x: { type: "number" }, y: { type: "number" } }, required: ["x","y"] } },
    { name: "browser_type", description: "Type text into the currently focused field in the shared browser.", inputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] } },
    { name: "browser_screenshot", description: "Capture the current browser viewport as an image.", inputSchema: { type: "object", properties: {} } }
  ]
}));

mcp.setRequestHandler(CallToolRequestSchema, async (request) => {
  try {
    const a = request.params.arguments ?? {};
    if (request.params.name === "browser_open") {
      const result = await navigate(a.url);
      return { content: [{ type: "text", text: JSON.stringify(result) }] };
    }
    if (request.params.name === "browser_click") {
      const result = await clickAt(a.x, a.y);
      return { content: [{ type: "text", text: JSON.stringify(result) }] };
    }
    if (request.params.name === "browser_type") {
      const result = await typeText(a.text);
      return { content: [{ type: "text", text: JSON.stringify(result) }] };
    }
    if (request.params.name === "browser_screenshot") {
      const image = await screenshot();
      return { content: [{ type: "image", data: image.toString("base64"), mimeType: "image/png" }] };
    }
    throw new Error("Unknown tool");
  } catch (error) {
    return { isError: true, content: [{ type: "text", text: error.message }] };
  }
});

app.post("/mcp", async (req, res) => {
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: () => randomUUID(), onsessioninitialized: id => sessions.set(id, true) });
  res.on("close", () => { transport.close(); });
  await mcp.connect(transport);
  await transport.handleRequest(req, res, req.body);
});

app.get("/api/state", async (_req, res) => {
  res.json({ url: page ? page.url() : currentUrl, title: page ? await page.title().catch(() => "") : "" });
});
app.post("/api/open", async (req, res) => {
  try { res.json(await navigate(req.body.url)); } catch (e) { res.status(400).json({ error: e.message }); }
});
app.post("/api/click", async (req, res) => {
  try { res.json(await clickAt(req.body.x, req.body.y)); } catch (e) { res.status(400).json({ error: e.message }); }
});
app.post("/api/type", async (req, res) => {
  try { res.json(await typeText(req.body.text)); } catch (e) { res.status(400).json({ error: e.message }); }
});
app.get("/api/screenshot", async (_req, res) => {
  try { res.type("png").send(await screenshot()); } catch (e) { res.status(500).json({ error: e.message }); }
});

const port = Number(process.env.PORT || 3000);
app.listen(port, () => console.log(`Chat Browser listening on ${port}`));
