import { App, Plugin, PluginSettingTab, Setting, Notice, TFile } from 'obsidian';
import * as http from 'http';

// ==================== ИНТЕРФЕЙСЫ И ТИПЫ ====================
interface ApiSettings {
    port: number;
}

interface ApiResponse {
    status: number;
    body: any;
    headers?: Record<string, string>;
}

interface ApiRequest {
    method: string;
    url: URL;
    body?: any;
    headers: http.IncomingHttpHeaders;
}

type HandlerFunction = (request: ApiRequest) => Promise<ApiResponse>;

interface Route {
    method: string;
    path: string;
    handler: HandlerFunction;
}

interface EndpointInfo {
    method: string;
    path: string;
    description: string;
    parameters?: Array<{
        name: string;
        type: string;
        required: boolean;
        description: string;
        location: 'body' | 'query' | 'path';
    }>;
    example?: string;
}


const DEFAULT_SETTINGS: ApiSettings = {
    port: 4111
}

// ==================== БАЗОВЫЙ КЛАСС ДЛЯ ОБРАБОТЧИКОВ ====================
abstract class BaseHandler {
    constructor(protected app: App) {}
    
    abstract handle(request: ApiRequest): Promise<ApiResponse>;
    
    protected success(data: any, status: number = 200): ApiResponse {
        return {
            status,
            body: { success: true, ...data },
            headers: { 'Content-Type': 'application/json' }
        };
    }
    
    protected error(message: string, status: number = 500, details?: any): ApiResponse {
        return {
            status,
            body: { 
                success: false, 
                error: message,
                ...(details && { details })
            },
            headers: { 'Content-Type': 'application/json' }
        };
    }
    
    protected validateRequired(params: Record<string, any>, required: string[]): string | null {
        for (const field of required) {
            if (!params[field] || params[field].trim() === '') {
                return `${field} is required`;
            }
        }
        return null;
    }
}

// ==================== КОНКРЕТНЫЕ ОБРАБОТЧИКИ ====================
class HealthHandler extends BaseHandler {
    async handle(): Promise<ApiResponse> {
        return this.success({
            message: 'Obsidian REST API is running',
            timestamp: new Date().toISOString(),
            endpoints: [
                { method: 'GET', path: '/', description: 'Health check' },
                { method: 'POST', path: '/notes', description: 'Create note' },
                { method: 'GET', path: '/notes', description: 'List notes' },
                { method: 'GET', path: '/notes/search', description: 'Search notes' }
            ]
        });
    }
}

class CreateNoteHandler extends BaseHandler {
    async handle(request: ApiRequest): Promise<ApiResponse> {
        try {
            const { title, content, folder } = request.body || {};
            
            // Валидация
            const validationError = this.validateRequired({ title }, ['title']);
            if (validationError) {
                return this.error(validationError, 400);
            }
            
            // Форматирование имени файла
            let fileName = title.trim();
            if (!fileName.endsWith('.md')) {
                fileName += '.md';
            }
            
            // Определение пути
            let filePath = fileName;
            if (folder) {
                filePath = `${folder}/${fileName}`;
                
                // Создание папки если нужно
                if (!this.app.vault.getAbstractFileByPath(folder)) {
                    await this.app.vault.createFolder(folder);
                }
            }
            
            // Проверка существования файла
            if (this.app.vault.getAbstractFileByPath(filePath)) {
                return this.error(`File "${filePath}" already exists`, 409);
            }
            
            // Создание файла
            const fileContent = content || `# ${title}\n\nCreated via REST API`;
            await this.app.vault.create(filePath, fileContent);
            
            return this.success({
                message: 'Note created successfully',
                path: filePath,
                title: title
            }, 201);
            
        } catch (error: any) {
            console.error('CreateNoteHandler error:', error);
            return this.error('Failed to create note', 500, error.message);
        }
    }
}

class ListNotesHandler extends BaseHandler {
    async handle(): Promise<ApiResponse> {
        try {
            const files = this.app.vault.getMarkdownFiles();
            const notes = files.map(file => ({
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
            
        } catch (error: any) {
            return this.error('Failed to list notes', 500, error.message);
        }
    }
}

class SearchNotesHandler extends BaseHandler {
    async handle(request: ApiRequest): Promise<ApiResponse> {
        try {
            const query = request.url.searchParams.get('q') || '';
            const limit = parseInt(request.url.searchParams.get('limit') || '10');
            
            const files = this.app.vault.getMarkdownFiles();
            const results = [];
            
            for (const file of files) {
                if (results.length >= limit) break;
                
                const content = await this.app.vault.read(file);
                
                if (query === '' || 
                    file.name.toLowerCase().includes(query.toLowerCase()) ||
                    content.toLowerCase().includes(query.toLowerCase())) {
                    
                    results.push({
                        name: file.name,
                        path: file.path,
                        preview: content.substring(0, 200) + (content.length > 200 ? '...' : '')
                    });
                }
            }
            
            return this.success({
                query,
                count: results.length,
                results
            });
            
        } catch (error: any) {
            return this.error('Failed to search notes', 500, error.message);
        }
    }
}

// ==================== РОУТЕР ====================
class ApiRouter {
    private routes: Route[] = [];
    
    register(route: Route): void {
        this.routes.push(route);
    }
    
    async route(request: ApiRequest): Promise<ApiResponse> {
        // Находим подходящий маршрут
        const route = this.routes.find(r => 
            r.method === request.method && 
            r.path === request.url.pathname
        );
        
        if (!route) {
            return {
                status: 404,
                body: { error: `Endpoint ${request.method} ${request.url.pathname} not found` },
                headers: { 'Content-Type': 'application/json' }
            };
        }
        
        try {
            return await route.handler(request);
        } catch (error: any) {
            return {
                status: 500,
                body: { error: 'Internal server error', details: error.message },
                headers: { 'Content-Type': 'application/json' }
            };
        }
    }
}

// ==================== СЕРВЕР ====================
class ApiServer {
    private server: http.Server | null = null;
    
    constructor(
        private port: number,
        private router: ApiRouter,
        private onStart?: () => void,
        private onError?: (error: Error) => void
    ) {}
    
    start(): void {
        try {
            this.server = http.createServer(async (req, res) => {
                await this.handleRequest(req, res);
            });
            
            this.server.listen(this.port, '127.0.0.1', () => {
                console.log(`✅ API Server running on port ${this.port}`);
                this.onStart?.();
            });
            
            this.server.on('error', (error: Error) => {
                console.error('❌ Server error:', error);
                this.onError?.(error);
            });
            
        } catch (error: any) {
            console.error('❌ Failed to start server:', error);
            this.onError?.(error);
        }
    }
    
    stop(): void {
        if (this.server) {
            this.server.close(() => {
                console.log('🛑 API Server stopped');
            });
            this.server = null;
        }
    }
    
    private async handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
        // Устанавливаем CORS заголовки
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
        
        // Обработка preflight запросов
        if (req.method === 'OPTIONS') {
            res.writeHead(200);
            res.end();
            return;
        }
        
        try {
            // Парсим URL
            const url = new URL(req.url || '/', `http://${req.headers.host}`);
            
            // Читаем тело запроса
            const body = await this.readRequestBody(req);
            let parsedBody: any = null;
            
            if (body && req.headers['content-type']?.includes('application/json')) {
                try {
                    parsedBody = JSON.parse(body);
                } catch {
                    // Если JSON невалидный, оставляем как есть
                }
            }
            
            // Создаем объект запроса
            const request: ApiRequest = {
                method: req.method || 'GET',
                url,
                body: parsedBody,
                headers: req.headers
            };
            
            // Роутинг
            const response = await this.router.route(request);
            
            // Отправляем ответ
            res.writeHead(response.status, response.headers);
            res.end(JSON.stringify(response.body));
            
        } catch (error: any) {
            console.error('Request handling error:', error);
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ 
                error: 'Internal server error',
                details: error.message 
            }));
        }
    }
    
    private readRequestBody(req: http.IncomingMessage): Promise<string> {
        return new Promise((resolve, reject) => {
            let body = '';
            req.on('data', chunk => {
                body += chunk.toString();
            });
            req.on('end', () => {
                resolve(body);
            });
            req.on('error', reject);
        });
    }
}

// ==================== ГЛАВНЫЙ ПЛАГИН ====================
export default class ObsidianRestApi extends Plugin {
    settings: ApiSettings;
    private apiServer: ApiServer | null = null;
    private router: ApiRouter = new ApiRouter();
    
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
    
    private setupRoutes(): void {
        // Регистрируем все endpoint'ы здесь
        this.router.register({
            method: 'GET',
            path: '/',
            handler: new HealthHandler(this.app).handle.bind(new HealthHandler(this.app))
        });
        
        this.router.register({
            method: 'POST',
            path: '/notes',
            handler: new CreateNoteHandler(this.app).handle.bind(new CreateNoteHandler(this.app))
        });
        
        this.router.register({
            method: 'GET',
            path: '/notes',
            handler: new ListNotesHandler(this.app).handle.bind(new ListNotesHandler(this.app))
        });
        
        this.router.register({
            method: 'GET',
            path: '/notes/search',
            handler: new SearchNotesHandler(this.app).handle.bind(new SearchNotesHandler(this.app))
        });
        
        // 📌 ДОБАВЛЕНИЕ НОВОЙ РУЧКИ - ПРОСТОЙ ПРИМЕР:
        // this.router.register({
        //     method: 'GET',
        //     path: '/templates',
        //     handler: new TemplatesHandler(this.app).handle.bind(new TemplatesHandler(this.app))
        // });
    }
    
    private startApiServer(): void {
        this.apiServer = new ApiServer(
            this.settings.port,
            this.router,
            () => {
                new Notice(`REST API server started on port ${this.settings.port}`);
            },
            (error) => {
                if (error.message.includes('EADDRINUSE')) {
                    new Notice(`Port ${this.settings.port} is already in use`);
                } else {
                    new Notice(`Failed to start server: ${error.message}`);
                }
            }
        );
        
        this.apiServer.start();
    }
    
    private stopApiServer(): void {
        this.apiServer?.stop();
    }
    
    restartApiServer(): void {
        this.stopApiServer();
        setTimeout(() => {
            this.startApiServer();
        }, 500);
    }
}

// ==================== НАСТРОЙКИ ПЛАГИНА ====================
class ApiSettingsTab extends PluginSettingTab {
    plugin: ObsidianRestApi;
    
    constructor(app: App, plugin: ObsidianRestApi) {
        super(app, plugin);
        this.plugin = plugin;
    }
    
    display(): void {
        const { containerEl } = this;
        containerEl.empty();
        
        containerEl.createEl('h2', { text: 'REST API Settings' });
        
        containerEl.createEl('p', {
            text: `API доступен по адресу: http://localhost:${this.plugin.settings.port}`,
            cls: 'setting-item-description'
        });
        
        // Настройка порта
        new Setting(containerEl)
            .setName('Порт')
            .setDesc('Порт для REST API сервера')
            .addText(text => text
                .setPlaceholder('4111')
                .setValue(this.plugin.settings.port.toString())
                .onChange(async (value) => {
                    const port = parseInt(value) || DEFAULT_SETTINGS.port;
                    if (port < 1024 || port > 65535) {
                        new Notice('Порт должен быть в диапазоне 1024-65535');
                        return;
                    }
                    this.plugin.settings.port = port;
                    await this.plugin.saveSettings();
                }));
        
        // Кнопка перезапуска
        new Setting(containerEl)
            .setName('Перезапустить сервер')
            .setDesc('Применить изменения настроек')
            .addButton(button => button
                .setButtonText('Перезапустить')
                .setCta()
                .onClick(() => {
                    this.plugin.restartApiServer();
                    new Notice('Сервер перезапущен');
                }));
        
        // Документация API
        const docsHeader = containerEl.createDiv('docs-header');
        docsHeader.style.marginTop = '25px';
        docsHeader.style.marginBottom = '10px';
        docsHeader.createEl('h3', { text: 'API Documentation' });
        
        const docsContainer = containerEl.createDiv('docs-container');
        this.createSimpleApiDocs(docsContainer);
    }

    private createSimpleApiDocs(container: HTMLElement): void {
        const baseUrl = `http://localhost:${this.plugin.settings.port}`;
        
        // Создаем div для всей документации
        const docsDiv = container.createDiv('api-docs-simple');
        docsDiv.style.padding = '15px';
        docsDiv.style.backgroundColor = 'var(--background-secondary)';
        docsDiv.style.borderRadius = '8px';
        docsDiv.style.marginTop = '20px';
        docsDiv.style.fontFamily = 'var(--font-monospace)';
        docsDiv.style.fontSize = '13px';
        docsDiv.style.lineHeight = '1.5';
        docsDiv.style.overflowX = 'auto';
        
        // Заголовок
        const title = docsDiv.createEl('h3');
        title.textContent = '📚 REST API Endpoints';
        title.style.marginTop = '0';
        title.style.marginBottom = '15px';
        
        // Endpoint 1: Health Check
        this.createEndpointSection(docsDiv, 'GET', '/', 'Health check');
        
        // Endpoint 2: Create Note
        this.createEndpointSection(docsDiv, 'POST', '/notes', 'Create note', `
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
        
        // Endpoint 3: List Notes
        this.createEndpointSection(docsDiv, 'GET', '/notes', 'List notes', `
    Query params:
    ?limit=10&sort=created

    Example:
    curl "${baseUrl}/notes?limit=10"
        `.trim());
        
        // Endpoint 4: Search Notes
        this.createEndpointSection(docsDiv, 'GET', '/notes/search', 'Search notes', `
    Query params:
    ?q=search_text&limit=5

    Example:
    curl "${baseUrl}/notes/search?q=project"
        `.trim());
    }

    private createEndpointSection(
        parent: HTMLElement, 
        method: string, 
        path: string, 
        description: string, 
        details?: string
    ): void {
        const section = parent.createDiv('endpoint-section');
        section.style.marginBottom = '15px';
        section.style.padding = '10px';
        section.style.backgroundColor = 'var(--background-primary)';
        section.style.borderRadius = '5px';
        section.style.borderLeft = '4px solid var(--interactive-accent)';
        
        // Метод и путь
        const header = section.createDiv('endpoint-header');
        header.style.display = 'flex';
        header.style.alignItems = 'center';
        header.style.marginBottom = '5px';
        
        const methodEl = header.createSpan('method');
        methodEl.textContent = method;
        methodEl.style.padding = '2px 6px';
        methodEl.style.backgroundColor = method === 'GET' ? '#10b981' : 
                                        method === 'POST' ? '#3b82f6' : 
                                        '#8b5cf6';
        methodEl.style.color = 'white';
        methodEl.style.borderRadius = '3px';
        methodEl.style.fontWeight = 'bold';
        methodEl.style.marginRight = '8px';
        methodEl.style.fontSize = '12px';
        
        const pathEl = header.createSpan('path');
        pathEl.textContent = path;
        pathEl.style.fontFamily = 'monospace';
        pathEl.style.fontWeight = 'bold';
        
        // Описание
        const descEl = section.createDiv('description');
        descEl.textContent = description;
        descEl.style.color = 'var(--text-muted)';
        descEl.style.marginBottom = '8px';
        descEl.style.fontSize = '12px';
        
        // Детали если есть
        if (details) {
            const detailsEl = section.createDiv('details');
            detailsEl.style.padding = '8px';
            detailsEl.style.backgroundColor = 'var(--background-secondary)';
            detailsEl.style.borderRadius = '3px';
            detailsEl.style.fontSize = '12px';
            detailsEl.style.whiteSpace = 'pre-wrap';
            detailsEl.style.fontFamily = 'monospace';
            detailsEl.textContent = details;
        }
    }
}