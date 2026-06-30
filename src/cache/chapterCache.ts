import { Config } from '../config';
import { LegadoClient } from '../api/legadoClient';
import { Chapter } from '../api/types';

/** 缓存项:正文内容 + 缓存命中时间(用于 LRU) */
interface CacheEntry {
	content: string;
	/** 最近一次访问(读取或写入)的时间戳 */
	touchedAt: number;
}

/**
 * 章节内容缓存
 *
 * - 正文以 `bookUrl#index` 为键,带 LRU 淘汰
 * - 目录以 `bookUrl` 为键,缓存章节标题列表
 * - 同一章节正在请求时会被去重,避免重复抓取
 * - 提供预读接口:读到某章时自动把后续 N 章拉进缓存
 */
export class ChapterCache {
	private contentMap = new Map<string, CacheEntry>();
	private tocMap = new Map<string, Chapter[]>();
	/** 进行中的正文请求,key -> Promise,用于去重 */
	private pendingContent = new Map<string, Promise<string | undefined>>();
	/** 进行中的目录请求,bookUrl -> Promise,用于去重 */
	private pendingToc = new Map<string, Promise<Chapter[] | undefined>>();

	constructor(private client: LegadoClient) {}

	private contentKey(bookUrl: string, index: number): string {
		return `${bookUrl}#${index}`;
	}

	/** 是否已缓存某章正文 */
	hasContent(bookUrl: string, index: number): boolean {
		const entry = this.contentMap.get(this.contentKey(bookUrl, index));
		if (entry) {
			entry.touchedAt = Date.now();
			return true;
		}
		return false;
	}

	/** 读取缓存的正文(不触发网络),命中时刷新 LRU 时间 */
	getContent(bookUrl: string, index: number): string | undefined {
		const key = this.contentKey(bookUrl, index);
		const entry = this.contentMap.get(key);
		if (entry) {
			entry.touchedAt = Date.now();
			return entry.content;
		}
		return undefined;
	}

	/** 写入正文缓存,必要时按 LRU 淘汰 */
	setContent(bookUrl: string, index: number, content: string): void {
		if (!Config.cacheEnabled) {
			return;
		}
		const key = this.contentKey(bookUrl, index);
		this.contentMap.set(key, { content, touchedAt: Date.now() });
		this.evictIfNeeded();
	}

	/** 缓存目录 */
	setToc(bookUrl: string, chapters: Chapter[]): void {
		if (!Config.cacheEnabled) {
			return;
		}
		this.tocMap.set(bookUrl, chapters);
	}

	/** 读取缓存的目录 */
	getToc(bookUrl: string): Chapter[] | undefined {
		return this.tocMap.get(bookUrl);
	}

	/** 清空全部缓存 */
	clear(): void {
		this.contentMap.clear();
		this.tocMap.clear();
		this.pendingContent.clear();
		this.pendingToc.clear();
	}

	/** 清空某本书的全部缓存(切换/删除书籍时调用) */
	clearBook(bookUrl: string): void {
		for (const key of this.contentMap.keys()) {
			if (key.startsWith(`${bookUrl}#`)) {
				this.contentMap.delete(key);
			}
		}
		this.tocMap.delete(bookUrl);
		this.pendingToc.delete(bookUrl);
	}

	/** 当前已缓存章节数 */
	get size(): number {
		return this.contentMap.size;
	}

	/**
	 * 获取某章正文:命中缓存直接返回,否则请求后端并写入缓存。
	 * 相同 key 的并发请求会复用同一个 Promise(去重)。
	 */
	async fetchContent(bookUrl: string, index: number): Promise<string | undefined> {
		const cached = this.getContent(bookUrl, index);
		if (cached !== undefined) {
			return cached;
		}
		const key = this.contentKey(bookUrl, index);
		let pending = this.pendingContent.get(key);
		if (!pending) {
			pending = (async () => {
				try {
					const content = await this.client.getBookContent(bookUrl, index);
					if (content !== undefined) {
						this.setContent(bookUrl, index, content);
					}
					return content;
				} finally {
					this.pendingContent.delete(key);
				}
			})();
			this.pendingContent.set(key, pending);
		}
		return pending;
	}

	/**
	 * 获取目录:命中缓存直接返回,否则请求后端并写入缓存。
	 * 同一书的并发请求复用同一个 Promise(去重)。
	 */
	async fetchToc(bookUrl: string, forceRefresh = false): Promise<Chapter[] | undefined> {
		if (!forceRefresh) {
			const cached = this.getToc(bookUrl);
			if (cached) {
				return cached;
			}
		}
		let pending = this.pendingToc.get(bookUrl);
		if (!pending) {
			pending = (async () => {
				try {
					const toc = await this.client.getChapterList(bookUrl);
					if (toc.length > 0) {
						this.setToc(bookUrl, toc);
					}
					return toc;
				} finally {
					this.pendingToc.delete(bookUrl);
				}
			})();
			this.pendingToc.set(bookUrl, pending);
		}
		return pending;
	}

	/**
	 * 预读后续章节:从 index+1 开始,按 prefetchCount 在后台拉取并缓存。
	 * 已缓存或正在请求的章节会跳过。失败静默,不影响当前阅读。
	 */
	prefetchForward(bookUrl: string, index: number, total: number): void {
		if (!Config.cacheEnabled) {
			return;
		}
		const count = Math.max(0, Config.cachePrefetchCount);
		if (count === 0) {
			return;
		}
		for (let i = 1; i <= count; i++) {
			const next = index + i;
			if (next >= total) {
				break;
			}
			if (this.hasContent(bookUrl, next)) {
				continue;
			}
			// 不 await:后台静默预读
			this.fetchContent(bookUrl, next).catch(err =>
				console.warn(`[legacode] 预读第 ${next} 章失败`, err),
			);
		}
	}

	/**
	 * 批量预读:从 fromIndex 起顺序抓取 count 章,填满本地缓存,
	 * 同时(因 getBookContent 会触发 APP 向书源拉取并落盘)也帮 APP 提前缓存。
	 * 已缓存的章节跳过;逐章推进便于上报进度。返回成功/失败计数。
	 */
	async preloadAhead(
		bookUrl: string,
		fromIndex: number,
		count: number,
		total: number,
		onProgress?: (done: number, totalChapters: number) => void,
	): Promise<{ ok: number; fail: number }> {
		let ok = 0;
		let fail = 0;
		const end = Math.min(fromIndex + count, total);
		const totalToFetch = Math.max(0, end - fromIndex);
		let done = 0;
		for (let i = fromIndex; i < end; i++) {
			if (this.hasContent(bookUrl, i)) {
				ok++;
			} else {
				const content = await this.fetchContent(bookUrl, i);
				if (content && content.length > 0) {
					ok++;
				} else {
					fail++;
				}
			}
			done++;
			onProgress?.(done, totalToFetch);
		}
		return { ok, fail };
	}

	/** 超过上限时,按 touchedAt 最旧优先淘汰,留出空间 */
	private evictIfNeeded(): void {
		const max = Math.max(5, Config.cacheMaxSize);
		while (this.contentMap.size > max) {
			let oldestKey: string | undefined;
			let oldestTime = Infinity;
			for (const [key, entry] of this.contentMap) {
				if (entry.touchedAt < oldestTime) {
					oldestTime = entry.touchedAt;
					oldestKey = key;
				}
			}
			if (oldestKey) {
				this.contentMap.delete(oldestKey);
			} else {
				break;
			}
		}
	}
}
