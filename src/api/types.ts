/**
 * Legado Web API 数据类型定义
 * 对应 io.legado.app.data.entities 下的实体结构
 * 仅声明插件用到的字段,后端返回的其它字段会被忽略
 */

/** 后端统一响应包装: { isSuccess, errorMsg, data } */
export interface ReturnData<T> {
	isSuccess: boolean;
	errorMsg?: string;
	data?: T;
}

/**
 * 书籍章节目录项
 * 对应 BookChapter 的精简结构,由 /getChapterList 返回
 */
export interface Chapter {
	/** 章节在目录中的序号(从 0 开始) */
	index: number;
	/** 章节标题 */
	title: string;
	/** 章节正文的访问 URL */
	url?: string;
}

/**
 * 书架书籍
 * 对应 io.legado.app.data.entities.Book 的精简结构
 * getBookshelf 返回的数组元素同时包含阅读进度相关字段
 */
export interface Book {
	/** 详情页 URL(本地书为完整文件路径),作为主键 */
	bookUrl: string;
	/** 书籍名称 */
	name: string;
	/** 作者 */
	author: string;
	/** 封面 URL */
	coverUrl?: string;
	/** 简介 */
	intro?: string;
	/** 目录总数 */
	totalChapterNum: number;
	/** 当前阅读章节标题 */
	durChapterTitle?: string;
	/** 当前阅读章节序号 */
	durChapterIndex: number;
	/** 当前阅读位置(行首字符索引) */
	durChapterPos: number;
	/** 最近一次打开正文的时间戳(毫秒) */
	durChapterTime: number;
}

/**
 * 阅读进度
 * 对应 io.legado.app.data.entities.BookProgress
 * POST 到 /saveBookProgress 用以把阅读记录同步回手机端
 */
export interface BookProgress {
	name: string;
	author: string;
	durChapterIndex: number;
	durChapterPos: number;
	durChapterTime: number;
	durChapterTitle: string;
}

/** 由书籍当前章节构造一条阅读进度 */
export function toBookProgress(
	book: Pick<Book, 'name' | 'author'>,
	chapter: { index: number; title: string },
	pos: number,
): BookProgress {
	return {
		name: book.name,
		author: book.author,
		durChapterIndex: chapter.index,
		durChapterPos: pos,
		durChapterTime: Date.now(),
		durChapterTitle: chapter.title,
	};
}
