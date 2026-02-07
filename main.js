var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);
var __publicField = (obj, key, value) => __defNormalProp(obj, typeof key !== "symbol" ? key + "" : key, value);

// src/main.ts
var main_exports = {};
__export(main_exports, {
  default: () => ObsidianRestApi
});
module.exports = __toCommonJS(main_exports);
var import_obsidian = require("obsidian");
var http = __toESM(require("http"));
var DEFAULT_SETTINGS = {
  port: 4111
};
var BaseHandler = class {
  constructor(app) {
    this.app = app;
  }
  success(data, status = 200) {
    return {
      status,
      body: { success: true, ...data },
      headers: { "Content-Type": "application/json" }
    };
  }
  error(message, status = 500, details) {
    return {
      status,
      body: {
        success: false,
        error: message,
        ...details && { details }
      },
      headers: { "Content-Type": "application/json" }
    };
  }
  validateRequired(params, required) {
    for (const field of required) {
      if (!params[field] || params[field].trim() === "") {
        return `${field} is required`;
      }
    }
    return null;
  }
};
var HealthHandler = class extends BaseHandler {
  async handle() {
    return this.success({
      message: "Obsidian REST API is running",
      timestamp: (/* @__PURE__ */ new Date()).toISOString(),
      endpoints: [
        { method: "GET", path: "/", description: "Health check" },
        { method: "POST", path: "/notes", description: "Create note" },
        { method: "GET", path: "/notes", description: "List notes" },
        { method: "GET", path: "/notes/search", description: "Search notes" }
      ]
    });
  }
};
var CreateNoteHandler = class extends BaseHandler {
  async handle(request) {
    try {
      const { title, content, folder } = request.body || {};
      const validationError = this.validateRequired({ title }, ["title"]);
      if (validationError) {
        return this.error(validationError, 400);
      }
      let fileName = title.trim();
      if (!fileName.endsWith(".md")) {
        fileName += ".md";
      }
      let filePath = fileName;
      if (folder) {
        filePath = `${folder}/${fileName}`;
        if (!this.app.vault.getAbstractFileByPath(folder)) {
          await this.app.vault.createFolder(folder);
        }
      }
      if (this.app.vault.getAbstractFileByPath(filePath)) {
        return this.error(`File "${filePath}" already exists`, 409);
      }
      const fileContent = content || `# ${title}

Created via REST API`;
      await this.app.vault.create(filePath, fileContent);
      return this.success({
        message: "Note created successfully",
        path: filePath,
        title
      }, 201);
    } catch (error) {
      console.error("CreateNoteHandler error:", error);
      return this.error("Failed to create note", 500, error.message);
    }
  }
};
var ListNotesHandler = class extends BaseHandler {
  async handle() {
    try {
      const files = this.app.vault.getMarkdownFiles();
      const notes = files.map((file) => ({
        name: file.name,
        path: file.path,
        size: file.stat.size,
        created: new Date(file.stat.ctime).toISOString(),
        modified: new Date(file.stat.mtime).toISOString()
      }));
      return this.success({
        count: notes.length,
        notes: notes.sort((a, b) => b.created.localeCompare(a.created))
      });
    } catch (error) {
      return this.error("Failed to list notes", 500, error.message);
    }
  }
};
var SearchNotesHandler = class extends BaseHandler {
  async handle(request) {
    try {
      const query = request.url.searchParams.get("q") || "";
      const limit = parseInt(request.url.searchParams.get("limit") || "10");
      const files = this.app.vault.getMarkdownFiles();
      const results = [];
      for (const file of files) {
        if (results.length >= limit) break;
        const content = await this.app.vault.read(file);
        if (query === "" || file.name.toLowerCase().includes(query.toLowerCase()) || content.toLowerCase().includes(query.toLowerCase())) {
          results.push({
            name: file.name,
            path: file.path,
            preview: content.substring(0, 200) + (content.length > 200 ? "..." : "")
          });
        }
      }
      return this.success({
        query,
        count: results.length,
        results
      });
    } catch (error) {
      return this.error("Failed to search notes", 500, error.message);
    }
  }
};
var ApiRouter = class {
  constructor() {
    __publicField(this, "routes", []);
  }
  register(route) {
    this.routes.push(route);
  }
  async route(request) {
    const route = this.routes.find(
      (r) => r.method === request.method && r.path === request.url.pathname
    );
    if (!route) {
      return {
        status: 404,
        body: { error: `Endpoint ${request.method} ${request.url.pathname} not found` },
        headers: { "Content-Type": "application/json" }
      };
    }
    try {
      return await route.handler(request);
    } catch (error) {
      return {
        status: 500,
        body: { error: "Internal server error", details: error.message },
        headers: { "Content-Type": "application/json" }
      };
    }
  }
};
var ApiServer = class {
  constructor(port, router, onStart, onError) {
    this.port = port;
    this.router = router;
    this.onStart = onStart;
    this.onError = onError;
    __publicField(this, "server", null);
  }
  start() {
    var _a;
    try {
      this.server = http.createServer(async (req, res) => {
        await this.handleRequest(req, res);
      });
      this.server.listen(this.port, "127.0.0.1", () => {
        var _a2;
        console.log(`\u2705 API Server running on port ${this.port}`);
        (_a2 = this.onStart) == null ? void 0 : _a2.call(this);
      });
      this.server.on("error", (error) => {
        var _a2;
        console.error("\u274C Server error:", error);
        (_a2 = this.onError) == null ? void 0 : _a2.call(this, error);
      });
    } catch (error) {
      console.error("\u274C Failed to start server:", error);
      (_a = this.onError) == null ? void 0 : _a.call(this, error);
    }
  }
  stop() {
    if (this.server) {
      this.server.close(() => {
        console.log("\u{1F6D1} API Server stopped");
      });
      this.server = null;
    }
  }
  async handleRequest(req, res) {
    var _a;
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    if (req.method === "OPTIONS") {
      res.writeHead(200);
      res.end();
      return;
    }
    try {
      const url = new URL(req.url || "/", `http://${req.headers.host}`);
      const body = await this.readRequestBody(req);
      let parsedBody = null;
      if (body && ((_a = req.headers["content-type"]) == null ? void 0 : _a.includes("application/json"))) {
        try {
          parsedBody = JSON.parse(body);
        } catch (e) {
        }
      }
      const request = {
        method: req.method || "GET",
        url,
        body: parsedBody,
        headers: req.headers
      };
      const response = await this.router.route(request);
      res.writeHead(response.status, response.headers);
      res.end(JSON.stringify(response.body));
    } catch (error) {
      console.error("Request handling error:", error);
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        error: "Internal server error",
        details: error.message
      }));
    }
  }
  readRequestBody(req) {
    return new Promise((resolve, reject) => {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk.toString();
      });
      req.on("end", () => {
        resolve(body);
      });
      req.on("error", reject);
    });
  }
};
var ObsidianRestApi = class extends import_obsidian.Plugin {
  constructor() {
    super(...arguments);
    __publicField(this, "settings");
    __publicField(this, "apiServer", null);
    __publicField(this, "router", new ApiRouter());
  }
  async onload() {
    await this.loadSettings();
    this.setupRoutes();
    this.startApiServer();
    this.addSettingTab(new ApiSettingsTab(this.app, this));
  }
  async onunload() {
    this.stopApiServer();
  }
  async loadSettings() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
  }
  async saveSettings() {
    await this.saveData(this.settings);
  }
  setupRoutes() {
    this.router.register({
      method: "GET",
      path: "/",
      handler: new HealthHandler(this.app).handle.bind(new HealthHandler(this.app))
    });
    this.router.register({
      method: "POST",
      path: "/notes",
      handler: new CreateNoteHandler(this.app).handle.bind(new CreateNoteHandler(this.app))
    });
    this.router.register({
      method: "GET",
      path: "/notes",
      handler: new ListNotesHandler(this.app).handle.bind(new ListNotesHandler(this.app))
    });
    this.router.register({
      method: "GET",
      path: "/notes/search",
      handler: new SearchNotesHandler(this.app).handle.bind(new SearchNotesHandler(this.app))
    });
  }
  startApiServer() {
    this.apiServer = new ApiServer(
      this.settings.port,
      this.router,
      () => {
        new import_obsidian.Notice(`REST API server started on port ${this.settings.port}`);
      },
      (error) => {
        if (error.message.includes("EADDRINUSE")) {
          new import_obsidian.Notice(`Port ${this.settings.port} is already in use`);
        } else {
          new import_obsidian.Notice(`Failed to start server: ${error.message}`);
        }
      }
    );
    this.apiServer.start();
  }
  stopApiServer() {
    var _a;
    (_a = this.apiServer) == null ? void 0 : _a.stop();
  }
  restartApiServer() {
    this.stopApiServer();
    setTimeout(() => {
      this.startApiServer();
    }, 500);
  }
};
var ApiSettingsTab = class extends import_obsidian.PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    __publicField(this, "plugin");
    this.plugin = plugin;
  }
  display() {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl("h2", { text: "REST API Settings" });
    containerEl.createEl("p", {
      text: `API \u0434\u043E\u0441\u0442\u0443\u043F\u0435\u043D \u043F\u043E \u0430\u0434\u0440\u0435\u0441\u0443: http://localhost:${this.plugin.settings.port}`,
      cls: "setting-item-description"
    });
    new import_obsidian.Setting(containerEl).setName("\u041F\u043E\u0440\u0442").setDesc("\u041F\u043E\u0440\u0442 \u0434\u043B\u044F REST API \u0441\u0435\u0440\u0432\u0435\u0440\u0430").addText((text) => text.setPlaceholder("4111").setValue(this.plugin.settings.port.toString()).onChange(async (value) => {
      const port = parseInt(value) || DEFAULT_SETTINGS.port;
      if (port < 1024 || port > 65535) {
        new import_obsidian.Notice("\u041F\u043E\u0440\u0442 \u0434\u043E\u043B\u0436\u0435\u043D \u0431\u044B\u0442\u044C \u0432 \u0434\u0438\u0430\u043F\u0430\u0437\u043E\u043D\u0435 1024-65535");
        return;
      }
      this.plugin.settings.port = port;
      await this.plugin.saveSettings();
    }));
    new import_obsidian.Setting(containerEl).setName("\u041F\u0435\u0440\u0435\u0437\u0430\u043F\u0443\u0441\u0442\u0438\u0442\u044C \u0441\u0435\u0440\u0432\u0435\u0440").setDesc("\u041F\u0440\u0438\u043C\u0435\u043D\u0438\u0442\u044C \u0438\u0437\u043C\u0435\u043D\u0435\u043D\u0438\u044F \u043D\u0430\u0441\u0442\u0440\u043E\u0435\u043A").addButton((button) => button.setButtonText("\u041F\u0435\u0440\u0435\u0437\u0430\u043F\u0443\u0441\u0442\u0438\u0442\u044C").setCta().onClick(() => {
      this.plugin.restartApiServer();
      new import_obsidian.Notice("\u0421\u0435\u0440\u0432\u0435\u0440 \u043F\u0435\u0440\u0435\u0437\u0430\u043F\u0443\u0449\u0435\u043D");
    }));
    const docsHeader = containerEl.createDiv("docs-header");
    docsHeader.style.marginTop = "25px";
    docsHeader.style.marginBottom = "10px";
    docsHeader.createEl("h3", { text: "API Documentation" });
    const docsContainer = containerEl.createDiv("docs-container");
    this.createSimpleApiDocs(docsContainer);
  }
  createSimpleApiDocs(container) {
    const baseUrl = `http://localhost:${this.plugin.settings.port}`;
    const docsDiv = container.createDiv("api-docs-simple");
    docsDiv.style.padding = "15px";
    docsDiv.style.backgroundColor = "var(--background-secondary)";
    docsDiv.style.borderRadius = "8px";
    docsDiv.style.marginTop = "20px";
    docsDiv.style.fontFamily = "var(--font-monospace)";
    docsDiv.style.fontSize = "13px";
    docsDiv.style.lineHeight = "1.5";
    docsDiv.style.overflowX = "auto";
    const title = docsDiv.createEl("h3");
    title.textContent = "\u{1F4DA} REST API Endpoints";
    title.style.marginTop = "0";
    title.style.marginBottom = "15px";
    this.createEndpointSection(docsDiv, "GET", "/", "Health check");
    this.createEndpointSection(docsDiv, "POST", "/notes", "Create note", `
    JSON body:
    {
    "title": "string (required)",
    "content": "string (optional)",
    "folder": "string (optional)"
    }

    Example:
    curl -X POST ${baseUrl}/notes \\
    -H "Content-Type: application/json" \\
    -d '{"title": "My Note"}'
        `.trim());
    this.createEndpointSection(docsDiv, "GET", "/notes", "List notes", `
    Query params:
    ?limit=10&sort=created

    Example:
    curl "${baseUrl}/notes?limit=10"
        `.trim());
    this.createEndpointSection(docsDiv, "GET", "/notes/search", "Search notes", `
    Query params:
    ?q=search_text&limit=5

    Example:
    curl "${baseUrl}/notes/search?q=project"
        `.trim());
  }
  createEndpointSection(parent, method, path, description, details) {
    const section = parent.createDiv("endpoint-section");
    section.style.marginBottom = "15px";
    section.style.padding = "10px";
    section.style.backgroundColor = "var(--background-primary)";
    section.style.borderRadius = "5px";
    section.style.borderLeft = "4px solid var(--interactive-accent)";
    const header = section.createDiv("endpoint-header");
    header.style.display = "flex";
    header.style.alignItems = "center";
    header.style.marginBottom = "5px";
    const methodEl = header.createSpan("method");
    methodEl.textContent = method;
    methodEl.style.padding = "2px 6px";
    methodEl.style.backgroundColor = method === "GET" ? "#10b981" : method === "POST" ? "#3b82f6" : "#8b5cf6";
    methodEl.style.color = "white";
    methodEl.style.borderRadius = "3px";
    methodEl.style.fontWeight = "bold";
    methodEl.style.marginRight = "8px";
    methodEl.style.fontSize = "12px";
    const pathEl = header.createSpan("path");
    pathEl.textContent = path;
    pathEl.style.fontFamily = "monospace";
    pathEl.style.fontWeight = "bold";
    const descEl = section.createDiv("description");
    descEl.textContent = description;
    descEl.style.color = "var(--text-muted)";
    descEl.style.marginBottom = "8px";
    descEl.style.fontSize = "12px";
    if (details) {
      const detailsEl = section.createDiv("details");
      detailsEl.style.padding = "8px";
      detailsEl.style.backgroundColor = "var(--background-secondary)";
      detailsEl.style.borderRadius = "3px";
      detailsEl.style.fontSize = "12px";
      detailsEl.style.whiteSpace = "pre-wrap";
      detailsEl.style.fontFamily = "monospace";
      detailsEl.textContent = details;
    }
  }
};
