import { Config } from '../config';
import { Book, BookProgress, Chapter, ReturnData } from './types';

/**
 * 阅读(Legado) Web 服务客户端
 *
 * 端点说明(参考 api.md):
 *   GET  /getBookshelf                 获取书架书籍列表
 *   GET  /getChapterList?url=          获取某书章节目录
 *   GET  /getBookContent?url=&index=   获取某章正文
 *   POST /saveBookProgress             把阅读进度同步回 APP(浏览器 Web 阅读也是走这里)
 *
 * 所有响应都是 { isSuccess, errorMsg, data } 结构,这里统一解包。
 */
export class LegadoClient {
	/** 当前是否可达(最近一次请求成功后置 true,失败置 false) */
	available = true;

	/** GET 请求并解包 ReturnData */
	private async get<T>(path: string): Promise<T | undefined> {
		const url = `${Config.webServeUrl}${path}`;
		try {
			const res = await this.fetchWithTimeout(url, { method: 'GET' });
			const json = (await res.json()) as ReturnData<T>;
			if (!json.isSuccess) {
				throw new Error(json.errorMsg || '阅读APP返回失败');
			}
			this.available = true;
			return json.data as T;
		} catch (err) {
			this.available = false;
			console.error(`[legacode] 请求失败: ${url}`, err);
			return undefined;
		}
	}

	/** POST 请求发送 JSON body,并解包 ReturnData */
	private async post<T>(path: string, body: unknown): Promise<T | undefined> {
		const url = `${Config.webServeUrl}${path}`;
		try {
			const res = await this.fetchWithTimeout(url, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json; charset=utf-8' },
				body: JSON.stringify(body),
			});
			const json = (await res.json()) as ReturnData<T>;
			if (!json.isSuccess) {
				throw new Error(json.errorMsg || '阅读APP返回失败');
			}
			this.available = true;
			return json.data as T;
		} catch (err) {
			this.available = false;
			console.error(`[legacode] 请求失败: ${url}`, err);
			return undefined;
		}
	}

	/** 带 AbortController 超时的 fetch 封装 */
	private fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), Config.requestTimeout);
		return fetch(url, { ...init, signal: controller.signal }).finally(() => clearTimeout(timer));
	}

	/** 获取书架全部书籍 */
	async getBookshelf(): Promise<Book[]> {
		return (await this.get<Book[]>('/getBookshelf')) ?? [];
	}

	/** 获取某书章节目录 */
	async getChapterList(bookUrl: string): Promise<Chapter[]> {
		const list = await this.get<Chapter[]>(`/getChapterList?url=${encodeURIComponent(bookUrl)}`);
		// 后端章节 index 不一定从 0 连续,这里用数组下标兜底,确保导航正确
		return (list ?? []).map((c, i) => ({ index: typeof c.index === 'number' ? c.index : i, title: c.title }));
	}

	/** 获取某章正文 */
	async getBookContent(bookUrl: string, index: number): Promise<string | undefined> {
		const path = `/getBookContent?url=${encodeURIComponent(bookUrl)}&index=${index}`;
		return await this.get<string>(path);
	}

	/**
	 * 把阅读进度同步回阅读APP
	 * 成功后 APP 端(及 WebDAV 同步)即可看到最新阅读记录
	 */
	async saveBookProgress(progress: BookProgress): Promise<boolean> {
		const data = await this.post<unknown>('/saveBookProgress', progress);
		return data !== undefined;
	}
}
