#!/usr/bin/env node
/**
 * Velora MCP 服务器(stdio 入口):本地 AI 客户端用。
 * 环境变量 VELORA_TOKEN(必填)/ VELORA_BASE_URL(默认生产外网地址)。
 * HTTP 方式(server /api/mcp)见 server/src/routes/mcp.ts。
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { VeloraApi } from "./api.js";
import { registerTools } from "./tools.js";

const server = new McpServer({ name: "velora-mcp", version: "0.1.0" });
registerTools(server, new VeloraApi());

const transport = new StdioServerTransport();
await server.connect(transport);
