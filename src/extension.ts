import * as vscode from 'vscode';
import { LegadoClient } from './api/legadoClient';
import { ChapterCache } from './cache/chapterCache';
import { Config } from './config';
import { BookNode, BookTreeProvider, LeafType } from './providers/bookTreeProvider';
import { ReaderViewProvider } from './providers/readerViewProvider';

/** 插件激活入口 */
export function activate(context: vscode.ExtensionContext): void {
	console.log('[legacode] 扩展已激活');

	const client = new LegadoClient();
	const cache = new ChapterCache(client);
	const treeProvider = new BookTreeProvider(client, cache);

	// 侧边栏书架树
	const treeView = vscode.window.createTreeView('legacode-bookshelf', {
		treeDataProvider: treeProvider,
		showCollapseAll: true,
	});
	context.subscriptions.push(treeView);

	// 状态栏:章节进度 / 同步状态
	const status = vscode.window.createStatusBarItem(
		vscode.StatusBarAlignment.Right,
		100,
	);
	status.command = 'legacode.syncProgress';
	status.text = '$(book) legacode';
	status.tooltip = '点击立即同步阅读进度';
	context.subscriptions.push(status);

	// 下方面板阅读器
	const reader = new ReaderViewProvider(context.extensionUri, client, cache, treeProvider, status);
	context.subscriptions.push(
		vscode.window.registerWebviewViewProvider('legacode-reader', reader),
	);

	// 左键展开书籍:仅把目录定位到当前阅读章节(不切换阅读器)。
	// 书已展开,传 expand=false,避免 reveal 再次触发展开与首次加载抢占
	treeView.onDidExpandElement(
		async (e) => {
			if (e.element.leafType !== LeafType.book) {
				return;
			}
			await treeProvider.revealCurrentChapter(treeView, e.element.book, false);
		},
		null,
		context.subscriptions,
	);

	// —— 命令注册 ——
	context.subscriptions.push(
		vscode.commands.registerCommand('legacode.refresh', () => treeProvider.refresh()),

		// 点击章节:打开正文
		vscode.commands.registerCommand('legacode.showText', async (node: BookNode) => {
			if (node.index === undefined) {
				return;
			}
			await vscode.commands.executeCommand('legacode-reader.focus');
			await reader.openChapter(node.book, node.index);
		}),

		// 右键书籍:在阅读器打开当前章节,并展开目录、把当前章滚到顶部
		vscode.commands.registerCommand('legacode.openBookHere', async (node: BookNode) => {
			if (!node || node.leafType !== LeafType.book) {
				return;
			}
			const book = node.book;
			const total = (await treeProvider.totalOf(book.bookUrl)) || book.totalChapterNum || 0;
			const idx = Math.max(0, Math.min(book.durChapterIndex, Math.max(0, total - 1)));
			await reader.openChapter(book, idx);
			await treeProvider.revealCurrentChapter(treeView, book);
		}),

		vscode.commands.registerCommand('legacode.nextPage', () => reader.nextPage()),
		vscode.commands.registerCommand('legacode.prevPage', () => reader.prevPage()),

		vscode.commands.registerCommand('legacode.syncProgress', async () => {
			await reader.syncProgress(true);
			const msg = client.available ? '阅读进度已同步' : '同步失败,请检查阅读APP的Web服务';
			vscode.window.showInformationMessage(`legacode: ${msg}`);
		}),

		vscode.commands.registerCommand('legacode.clearCache', () => {
			const before = cache.size;
			cache.clear();
			vscode.window.showInformationMessage(`legacode: 已清空 ${before} 章缓存`);
		}),

		// 批量预读:把后续若干章拉进本地缓存,同时经 getBookContent 触发 APP 落盘缓存
		vscode.commands.registerCommand('legacode.preloadAhead', async () => {
			if (!reader.hasCurrent) {
				vscode.window.showWarningMessage('legacode: 请先打开一个章节');
				return;
			}
			await vscode.window.withProgress(
				{
					location: vscode.ProgressLocation.Notification,
					title: 'legacode: 预读后续章节',
					cancellable: false,
				},
				async () => {
					const r = await reader.preloadAhead();
					const msg = r
						? `预读完成:成功 ${r.ok} 章${r.fail ? `,失败 ${r.fail}` : ''}`
						: '预读失败';
					vscode.window.showInformationMessage(`legacode: ${msg}`);
				},
			);
		}),
	);

	// 配置变更:服务地址等改变时刷新书架与清缓存;显示类参数改变时即时刷新阅读器外观
	context.subscriptions.push(
		Config.onDidChange(e => {
			if (e.affectsConfiguration('legacode.webServeUrl')) {
				cache.clear();
				treeProvider.refresh();
			}
			if (
				e.affectsConfiguration('legacode.fontSize') ||
				e.affectsConfiguration('legacode.lineHeight') ||
				e.affectsConfiguration('legacode.scrollStepRatio')
			) {
				reader.reloadShell();
			}
		}),
	);
}

export function deactivate(): void {
	/* 清理由 subscriptions 自动处理 */
}
