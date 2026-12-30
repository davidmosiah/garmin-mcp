#!/usr/bin/env node
import { localHttpHost, formatLocalHttpOrigin } from "./services/local-http-host.js";
import cors from "cors";
import express from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { SERVER_NAME, SERVER_VERSION } from "./constants.js";
import { runCliCommand } from "./cli/commands.js";
import { registerGarminPrompts } from "./prompts/garmin-prompts.js";
import { registerGarminResources } from "./resources/garmin-resources.js";
import { redactErrorMessage } from "./services/redaction.js";
import { registerGarminTools } from "./tools/garmin-tools.js";

function createServer(): McpServer {
  const server = new McpServer({
    name: SERVER_NAME,
    version: SERVER_VERSION
  }, { maxToolInputElements: 10_000 });

  registerGarminTools(server);
  registerGarminResources(server);
  registerGarminPrompts(server);
  return server;
}

async function runStdio(): Promise<void> {
  const server = createServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

async function runHttp(): Promise<void> {
  const app = express();
  const configuredHost = process.env.GARMIN_MCP_HOST ?? "127.0.0.1";
  const host = localHttpHost(configuredHost);
  const originHost = configuredHost.toLowerCase() === "localhost" ? "localhost" : host;
  const port = Number(process.env.GARMIN_MCP_PORT ?? 3000);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error("GARMIN_MCP_PORT must be an integer between 0 and 65535.");
  }
  const allowedOrigin = process.env.GARMIN_MCP_ALLOWED_ORIGIN ?? formatLocalHttpOrigin(originHost, port);

  app.use(express.json({ limit: "1mb", inflate: false }));
  app.use(cors({ origin: allowedOrigin }));

  app.get("/health", (_req, res) => {
    res.json({ ok: true, name: SERVER_NAME, version: SERVER_VERSION });
  });

  app.post("/mcp", async (req, res) => {
    const server = createServer();
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true
    });

    res.on("close", () => {
      transport.close().catch(() => undefined);
      server.close().catch(() => undefined);
    });

    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (error) {
      const message = redactErrorMessage(error instanceof Error ? error.message : String(error));
      console.error(`MCP HTTP request failed: ${message}`);
      if (!res.headersSent) {
        res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "Internal server error" }, id: null });
      }
    }
  });

  app.listen(port, host, () => {
    console.error(`${SERVER_NAME} HTTP transport listening on ${formatLocalHttpOrigin(host, port)}/mcp`);
  });
}

const args = new Set(process.argv.slice(2));
let cliResult: number | undefined;

try {
  cliResult = await runCliCommand(process.argv.slice(2));
} catch (error) {
  const message = redactErrorMessage(error instanceof Error ? error.message : String(error));
  console.error(`Error: ${message}`);
  process.exitCode = 1;
}

if (cliResult !== undefined) {
  process.exitCode = cliResult;
} else if (process.exitCode === undefined) {
  const transport = process.env.GARMIN_MCP_TRANSPORT ?? (args.has("--http") ? "http" : "stdio");

  if (transport === "http") {
    await runHttp();
  } else {
    await runStdio();
  }
}
