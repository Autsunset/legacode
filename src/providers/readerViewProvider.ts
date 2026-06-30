import * as vscode from 'vscode';
import { Book, toBookProgress } from '../api/types';
import { LegadoClient } from '../api/legadoClient';
import { ChapterCache } from '../cache/chapterCache';
import { BookTreeProvider } from './bookTreeProvider';
import { Config } from '../config';
import { convertNewlinesToParagraphs, describeChapter } from '../utils';

/**
 * 下方面板阅读器(WebviewViewProvider)
 *
 * 核心机制:
 * 1. 缓存预读 —— 显示当前章节时,后台把后续 N 章拉进缓存,翻页即可秒开
 * 2. 进度同步 —— 翻到新章节时 POST /saveBookProgress,手机端阅读记录即时更新
 *
 * Webview 只构建一次"外壳"(样式 + 交互脚本),后续章节通过 postMessage
 * 增量更新,避免整页重载、保留键盘监听状态。
 */
export class ReaderViewProvider implements vscode.WebviewViewProvider {
	private view?: vscode.WebviewView;
	/** 待渲染:webview 尚未 resolve 时暂存,resolve 后补放 */
	private pendingOpen: { book: Book; index: number } | undefined;

	private currentBook?: Book;
	private currentIndex = 0;
	private total = 0;
	/** 当前章节内的大致字符位置,用于同步 durChapterPos */
	private lastPos = 0;
	/** 最近一次发送给 webview 的消息,供 ready 时补发 */
	private lastMessage?: unknown;

	constructor(
		private readonly extensionUri: vscode.Uri,
		private client: LegadoClient,
		private cache: ChapterCache,
		private tree: BookTreeProvider,
		private status: vscode.StatusBarItem,
	) {}

	/** 是否已打开某个章节(供命令判断) */
	public get hasCurrent(): boolean {
		return this.currentBook !== undefined;
	}

	/** 重建阅读器外壳(字号/行高/滚动比例等变更后调用,即时生效) */
	public reloadShell(): void {
		if (this.view) {
			this.view.webview.html = this.getShell(this.view.webview);
			// 重建后 webview 会重新 post ready,lastMessage 会被补发,正文自动恢复
		}
	}

	public resolveWebviewView(
		webviewView: vscode.WebviewView,
		_context: vscode.WebviewViewResolveContext,
		_token: vscode.CancellationToken,
	): void {
		this.view = webviewView;
		webviewView.webview.options = {
			enableScripts: true,
			localResourceRoots: [this.extensionUri],
		};
		webviewView.webview.html = this.getShell(webviewView.webview);

		webviewView.onDidChangeVisibility(() => {
			vscode.commands.executeCommand(
				'setContext',
				'legacode.readerFocused',
				webviewView.visible,
			);
		});

		webviewView.webview.onDidReceiveMessage(message => this.onMessage(message));
		webviewView.onDidDispose(() => {
			this.view = undefined;
			vscode.commands.executeCommand('setContext', 'legacode.readerFocused', false);
			vscode.commands.executeCommand('setContext', 'legacode.hasChapter', false);
		});

		// 若在 resolve 之前已点击章节,补放
		if (this.pendingOpen) {
			const { book, index } = this.pendingOpen;
			this.pendingOpen = undefined;
			void this.openChapter(book, index);
		}
	}

	private async onMessage(message: any): Promise<void> {
		switch (message?.command) {
			case 'nextpage':
				await this.nextPage();
				break;
			case 'prevpage':
				await this.prevPage();
				break;
			case 'progress':
				// 滚动时更新章节内位置(用于更精确地同步阅读进度)
				if (typeof message.pos === 'number') {
					this.lastPos = message.pos;
				}
				break;
			case 'ready':
				// webview 脚本就绪:补发最近一次内容,避免面板加载期间消息丢失
				if (this.lastMessage) {
					this.view?.webview.postMessage(this.lastMessage);
				}
				break;
		}
	}

	/** 打开指定章节:取正文(缓存优先) → 渲染 → 同步进度 → 预读后续 */
	public async openChapter(book: Book, index: number): Promise<void> {
		if (!this.view) {
			this.pendingOpen = { book, index };
			await vscode.commands.executeCommand('legacode-reader.focus');
			return;
		}

		const bookChanged = this.currentBook?.bookUrl !== book.bookUrl;
		this.currentBook = book;
		this.currentIndex = index;
		this.lastPos = 0;

		// 确保目录已加载(用于标题与总数),缓存优先
		if (bookChanged || this.total === 0) {
			const toc = await this.cache.fetchToc(book.bookUrl, bookChanged);
			this.total = toc?.length ?? book.totalChapterNum ?? 0;
		}

		this.postLoading(book, index);

		const content = await this.cache.fetchContent(book.bookUrl, index);
		this.renderContent(content ?? '（无内容,请确认阅读APP中该书已缓存正文）');

		// 1) 预读后续章节进缓存(关键:翻到下一章可秒开)
		this.cache.prefetchForward(book.bookUrl, index, this.total);

		// 2) 同步进度到手机端(关键:阅读记录可见)
		await this.syncProgressIfNeeded(bookChanged);

		this.updateStatus();
	}

	/** 下一章 */
	public async nextPage(): Promise<void> {
		if (!this.currentBook || this.currentIndex >= this.total - 1) {
			return;
		}
		await this.openChapter(this.currentBook, this.currentIndex + 1);
	}

	/** 上一章 */
	public async prevPage(): Promise<void> {
		if (!this.currentBook || this.currentIndex <= 0) {
			return;
		}
		await this.openChapter(this.currentBook, this.currentIndex - 1);
	}

	/** 批量预读后续章节:同时缓存到本地与 APP(后者经 getBookContent 触发书源拉取并落盘) */
	public async preloadAhead(): Promise<{ ok: number; fail: number } | undefined> {
		if (!this.currentBook) {
			return undefined;
		}
		return this.cache.preloadAhead(
			this.currentBook.bookUrl,
			this.currentIndex,
			Config.preloadAheadCount,
			this.total,
		);
	}

	/** 立即同步一次进度(命令/失焦/关闭时调用) */
	public async syncProgress(force = false): Promise<void> {
		if (!this.currentBook) {
			return;
		}
		if (!force && !Config.autoSyncProgress) {
			return;
		}
		const title =
			(await this.tree.titleOfIndex(this.currentBook.bookUrl, this.currentIndex)) ??
			this.currentBook.durChapterTitle ??
			'';
		const progress = toBookProgress(this.currentBook, { index: this.currentIndex, title }, this.lastPos);
		const ok = await this.client.saveBookProgress(progress);
		this.status.text = ok
			? `$(check) ${describeChapter(this.currentIndex, this.total)} · 已同步`
			: `$(sync~spin) ${describeChapter(this.currentIndex, this.total)} · 同步失败`;
	}

	/** 仅在配置允许时同步;切书始终同步,翻页按 syncOnEveryChapter 决定 */
	private async syncProgressIfNeeded(bookChanged: boolean): Promise<void> {
		if (!Config.autoSyncProgress) {
			return;
		}
		if (bookChanged || Config.syncOnEveryChapter) {
			await this.syncProgress(true);
		}
	}

	private postLoading(book: Book, index: number): void {
		this.postMessage({
			command: 'loading',
			title: '加载中…',
			bookName: book.name,
			chapterHint: describeChapter(index, this.total),
			hasPrev: index > 0,
			hasNext: index < this.total - 1,
		});
	}

	private renderContent(content: string): void {
		if (!this.currentBook) {
			return;
		}
		const body = convertNewlinesToParagraphs(content);
		this.postMessage({
			command: 'render',
			title: this.currentChapterTitle(),
			body,
			hasPrev: this.currentIndex > 0,
			hasNext: this.currentIndex < this.total - 1,
		});
	}

	private currentChapterTitle(): string {
		const fromToc = this.cache.getToc(this.currentBook!.bookUrl);
		return fromToc?.find(c => c.index === this.currentIndex)?.title ?? '';
	}

	private postMessage(message: unknown): void {
		this.lastMessage = message;
		this.view?.webview.postMessage(message);
	}

	private updateStatus(): void {
		vscode.commands.executeCommand('setContext', 'legacode.hasChapter', true);
		this.status.text = describeChapter(this.currentIndex, this.total);
		this.status.tooltip = this.currentBook
			? `${this.currentBook.name} · ${this.currentChapterTitle()}`
			: 'legacode 阅读器';
		this.status.show();
	}

	/** 构建只执行一次的阅读器外壳(样式 + 脚本) */
	private getShell(webview: vscode.Webview): string {
		const nonce = getNonce();
		const csp = [
			`default-src 'none'`,
			`img-src ${webview.cspSource} https: http: data:`,
			`style-src ${webview.cspSource} 'unsafe-inline'`,
			`script-src 'nonce-${nonce}'`,
		].join('; ');

		return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Legado Reader</title>
<meta http-equiv="Content-Security-Policy" content="${csp}">
<style>
:root { color-scheme: light dark; }
* { box-sizing: border-box; }
body {
	font-family: var(--vscode-font-family, sans-serif);
	color: var(--vscode-editor-foreground);
	background: var(--vscode-editor-background);
	margin: 0; padding: 16px 16px 24px;
	font-size: ${Config.fontSize}px; line-height: ${Config.lineHeight};
}
/* 标题区:随正文一起滚动,不固定 */
.head { margin-bottom: 12px; }
.head h1 { font-size: 1.15em; margin: 0 0 4px; }
.head .meta { font-size: 0.8em; opacity: 0.6; }
/* 正文:每段统一 2em 首行缩进 */
.content p { margin: 8px 0; text-indent: 2em; }
.content .empty { opacity: 0.6; padding: 24px 0; text-indent: 0; }
/* 底部导航:放在正文末尾,不常驻、不遮挡内容 */
.navbar {
	display: flex; align-items: center; justify-content: space-between; gap: 8px;
	margin-top: 24px; padding-top: 12px;
	border-top: 1px solid var(--vscode-panel-border);
}
.navbar .foot {
	font-size: 0.8em; opacity: 0.6; min-width: 0;
	overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.navbar .buttons { display: flex; gap: 8px; flex-shrink: 0; }
.navbar button {
	background: var(--vscode-button-secondaryBackground);
	color: var(--vscode-button-secondaryForeground);
	border: none; border-radius: 3px; padding: 6px 14px;
	font-size: 0.85em; cursor: pointer; white-space: nowrap;
}
.navbar button:disabled { opacity: 0.4; cursor: default; }
</style>
</head>
<body>
	<div class="head">
		<h1 id="title">legacode</h1>
		<div class="meta" id="meta"></div>
	</div>
	<div class="content" id="content"><p class="empty">从左侧书架选择书籍与章节开始阅读</p></div>
	<div class="navbar">
		<span class="foot" id="footHint">W/S 滚动 · A/D 切换章节</span>
		<div class="buttons">
			<button id="prev" title="上一章 (A)">‹ 上一章</button>
			<button id="next" title="下一章 (D)">下一章 ›</button>
		</div>
	</div>
	<script nonce="${nonce}">
		const vscode = acquireVsCodeApi();
		const el = {
			title: document.getElementById('title'),
			meta: document.getElementById('meta'),
			footHint: document.getElementById('footHint'),
			content: document.getElementById('content'),
			prev: document.getElementById('prev'),
			next: document.getElementById('next'),
		};

		function go(dir) { vscode.postMessage({ command: dir === 1 ? 'nextpage' : 'prevpage' }); }
		el.prev.addEventListener('click', () => go(-1));
		el.next.addEventListener('click', () => go(1));

		// 上下翻屏(按视口高度比例,比例可配置)
		function pageScroll(dir) {
			const step = Math.floor(window.innerHeight * ${Config.scrollStepRatio});
			window.scrollBy({ top: dir * step, left: 0, behavior: 'smooth' });
		}

		// WASD 键位(仅在面板获得焦点时生效)
		document.addEventListener('keydown', (e) => {
			const tag = (e.target && e.target.tagName) || '';
			if (tag === 'INPUT' || tag === 'TEXTAREA') { return; }
			const k = (e.key || '').toLowerCase();
			if (k === 'd') { e.preventDefault(); go(1); }        // 下一章
			else if (k === 'a') { e.preventDefault(); go(-1); }  // 上一章
			else if (k === 's') { e.preventDefault(); pageScroll(1); }   // 向下滚
			else if (k === 'w') { e.preventDefault(); pageScroll(-1); }  // 向上滚
		});

		// 滚动时上报章节内大致字符位置,用于精确同步阅读进度
		let scrollTimer = null;
		window.addEventListener('scroll', () => {
			if (scrollTimer) { return; }
			scrollTimer = setTimeout(() => {
				scrollTimer = null;
				const sh = document.documentElement.scrollHeight - window.innerHeight;
				const ratio = sh > 0 ? Math.min(1, Math.max(0, window.scrollY / sh)) : 0;
				const totalChars = (el.content.innerText || '').length;
				vscode.postMessage({ command: 'progress', pos: Math.round(ratio * totalChars) });
			}, 250);
		}, { passive: true });

		window.addEventListener('message', (event) => {
			const m = event.data;
			if (!m) { return; }
			if (m.command === 'loading') {
				el.title.textContent = m.title || '';
				el.meta.textContent = \`\${m.bookName || ''}　\${m.chapterHint || ''}\`.trim();
				el.content.innerHTML = '<p class="empty">加载中…</p>';
				el.footHint.textContent = '';
			} else if (m.command === 'render') {
				el.title.textContent = m.title || '';
				el.content.innerHTML = m.body || '<p class="empty">（无内容）</p>';
				el.prev.disabled = !m.hasPrev;
				el.next.disabled = !m.hasNext;
				el.footHint.textContent = m.hasNext ? '已预读后续章节' : '已是最后一章';
				// 章节切换回到顶部
				setTimeout(() => window.scrollTo(0, 0), 0);
			}
		});

		vscode.postMessage({ command: 'ready' });
	</script>
</body>
</html>`;
	}
}

function getNonce(): string {
	let text = '';
	const possible = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
	for (let i = 0; i < 32; i++) {
		text += possible.charAt(Math.floor(Math.random() * possible.length));
	}
	return text;
}
