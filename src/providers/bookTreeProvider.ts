import * as vscode from 'vscode';
import { Book } from '../api/types';
import { LegadoClient } from '../api/legadoClient';
import { ChapterCache } from '../cache/chapterCache';

export enum LeafType {
	book,
	chapter,
}

/**
 * 书架 / 章节树节点
 *
 * - book 节点携带完整书籍信息(含 author、totalChapterNum、durChapterIndex),
 *   供阅读面板在翻页时构造阅读进度并同步。
 * - 节点带稳定 `id`(基于 bookUrl / index),使 treeView.reveal 能按 id 定位、
 *   自动滚动到当前阅读章节。
 */
export class BookNode extends vscode.TreeItem {
	constructor(
		public readonly label: string,
		public readonly collapsibleState: vscode.TreeItemCollapsibleState,
		public readonly leafType: LeafType,
		public readonly book: Book,
		public readonly index?: number,
	) {
		super(label, collapsibleState);
		this.tooltip = label;
		this.id =
			leafType === LeafType.chapter
				? `chapter:${book.bookUrl}:${index}`
				: `book:${book.bookUrl}`;
		if (leafType === LeafType.chapter) {
			this.contextValue = 'chapter';
			this.description = index !== undefined ? `${index + 1}` : '';
			this.command = {
				command: 'legacode.showText',
				title: 'Read Chapter',
				arguments: [this],
			};
		} else {
			this.contextValue = 'book';
			this.description =
				book.totalChapterNum > 0
					? `${Math.min(book.durChapterIndex + 1, book.totalChapterNum)}/${book.totalChapterNum}`
					: '';
		}
	}
}

/**
 * 侧边栏书架 TreeDataProvider
 *
 * 书籍列表来自 /getBookshelf;展开某书时优先用缓存目录,
 * 否则请求 /getChapterList 并写回缓存。
 */
export class BookTreeProvider implements vscode.TreeDataProvider<BookNode> {
	private _onDidChange = new vscode.EventEmitter<BookNode | undefined | null | void>();
	readonly onDidChangeTreeData = this._onDidChange.event;

	constructor(
		private client: LegadoClient,
		private cache: ChapterCache,
	) {}

	refresh(): void {
		// 刷新书架时同时清掉目录缓存,确保拿到最新进度与目录
		this.cache.clear();
		this._onDidChange.fire();
	}

	getTreeItem(element: BookNode): vscode.TreeItem {
		return element;
	}

	/** 父节点:章节的父是书籍,书籍为顶层(返回 undefined) */
	getParent(element: BookNode): vscode.ProviderResult<BookNode> {
		if (element.leafType === LeafType.chapter) {
			return new BookNode(
				element.book.name,
				vscode.TreeItemCollapsibleState.Collapsed,
				LeafType.book,
				element.book,
			);
		}
		return undefined;
	}

	getChildren(element?: BookNode): Thenable<BookNode[]> {
		if (!element) {
			return this.getBooks();
		}
		if (element.leafType === LeafType.book) {
			return this.getChapters(element);
		}
		return Promise.resolve([]);
	}

	private async getBooks(): Promise<BookNode[]> {
		const books = await this.client.getBookshelf();
		return books.map(
			book =>
				new BookNode(
					book.name,
					vscode.TreeItemCollapsibleState.Collapsed,
					LeafType.book,
					book,
				),
		);
	}

	private async getChapters(bookNode: BookNode): Promise<BookNode[]> {
		const toc = await this.cache.fetchToc(bookNode.book.bookUrl);
		return (toc ?? []).map(
			ch =>
				new BookNode(
					ch.title,
					vscode.TreeItemCollapsibleState.None,
					LeafType.chapter,
					bookNode.book,
					ch.index,
				),
		);
	}

	/** 根据章节序号查找目录标题(用于进度同步与上一/下一章) */
	async titleOfIndex(bookUrl: string, index: number): Promise<string | undefined> {
		const toc = await this.cache.fetchToc(bookUrl);
		return toc?.find(c => c.index === index)?.title;
	}

	/** 获取目录总数 */
	async totalOf(bookUrl: string): Promise<number> {
		const toc = await this.cache.fetchToc(bookUrl);
		return toc?.length ?? 0;
	}

	/**
	 * 在树中定位「当前阅读章节」:展开该书、选中并滚动到该章(按 VS Code 标准行为定位)。
	 * 依赖 getParent + 稳定 id 让 reveal 能遍历到。
	 * `expand` 为 true 时会展开未展开的书籍(右键场景);左键展开场景下书已展开,传 false
	 * 以避免 reveal 再次触发展开、与树自身的子节点加载抢占(首次打开打不开目录的根因)。
	 */
	async revealCurrentChapter(
		treeView: vscode.TreeView<BookNode>,
		book: Book,
		expand = true,
	): Promise<void> {
		const toc = await this.cache.fetchToc(book.bookUrl);
		const total = toc?.length ?? book.totalChapterNum ?? 0;
		if (total <= 0) {
			return;
		}
		const idx = Math.max(0, Math.min(book.durChapterIndex, total - 1));
		const title = toc?.find(c => c.index === idx)?.title ?? book.durChapterTitle ?? '';
		const node = new BookNode(
			title,
			vscode.TreeItemCollapsibleState.None,
			LeafType.chapter,
			book,
			idx,
		);
		try {
			await treeView.reveal(node, { select: true, focus: false, expand });
		} catch (err) {
			console.warn('[legacode] reveal 当前章节失败', err);
		}
	}
}
