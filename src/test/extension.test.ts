import * as assert from 'assert';
import * as vscode from 'vscode';

import { convertNewlinesToParagraphs } from '../utils';
import { toBookProgress } from '../api/types';
import { ChapterCache } from '../cache/chapterCache';
import { LegadoClient } from '../api/legadoClient';

/** 仅实现 ChapterCache 所需方法的桩客户端 */
function makeStubClient(contents: Record<string, string>, counter: { n: number }): LegadoClient {
	return {
		getBookContent: async (bookUrl: string, index: number) => {
			counter.n += 1;
			return contents[`${bookUrl}#${index}`];
		},
	} as unknown as LegadoClient;
}

suite('legacode 单元测试', () => {
	vscode.window.showInformationMessage('Start legacode tests.');

	test('正文按行转 <p> 且做 HTML 转义', () => {
		const html = convertNewlinesToParagraphs('第一行\n第二行\n');
		assert.strictEqual(html, '<p>第一行</p><p>第二行</p>');
		// 特殊字符需转义,避免注入
		const safe = convertNewlinesToParagraphs('<script>x</script>');
		assert.ok(/&lt;script&gt;/.test(safe));
	});

	test('行首全角空格被去除,缩进交给 CSS', () => {
		// 不再产生 &nbsp; 实体(此前会因二次转义显示成字面 &nbsp;)
		const html = convertNewlinesToParagraphs('　　第一行\n第二行');
		assert.strictEqual(html, '<p>第一行</p><p>第二行</p>');
		assert.ok(!html.includes('&') || html.includes('&lt;'), '不应残留未转义实体');
	});

	test('toBookProgress 字段完整且时间戳为当前', () => {
		const before = Date.now();
		const p = toBookProgress({ name: '书名', author: '作者' }, { index: 3, title: '第三章' }, 12);
		const after = Date.now();
		assert.strictEqual(p.name, '书名');
		assert.strictEqual(p.author, '作者');
		assert.strictEqual(p.durChapterIndex, 3);
		assert.strictEqual(p.durChapterPos, 12);
		assert.strictEqual(p.durChapterTitle, '第三章');
		assert.ok(p.durChapterTime >= before && p.durChapterTime <= after);
	});

	test('缓存命中不再请求后端', async () => {
		const counter = { n: 0 };
		const client = makeStubClient({ 'u#0': '正文0', 'u#1': '正文1' }, counter);
		const cache = new ChapterCache(client);
		await cache.fetchContent('u', 0);
		await cache.fetchContent('u', 0); // 命中缓存
		assert.strictEqual(counter.n, 1, '命中缓存不应再次请求');
	});

	test('预读后续章节', async () => {
		const counter = { n: 0 };
		const client = makeStubClient(
			{ 'b#1': '1', 'b#2': '2', 'b#3': '3', 'b#4': '4' },
			counter,
		);
		const cache = new ChapterCache(client);
		cache.prefetchForward('b', 0, 10);
		// 等待 fire-and-forget 的预读完成
		await new Promise(r => setTimeout(r, 50));
		assert.ok(counter.n >= 2, `至少预读了 2 章,实际 ${counter.n}`);
		assert.ok(cache.hasContent('b', 1));
		assert.ok(cache.hasContent('b', 2));
	});

	test('并发去重同一章节请求', async () => {
		const counter = { n: 0 };
		const client = makeStubClient({ 'd#0': 'x' }, counter);
		const cache = new ChapterCache(client);
		await Promise.all([cache.fetchContent('d', 0), cache.fetchContent('d', 0), cache.fetchContent('d', 0)]);
		assert.strictEqual(counter.n, 1, '并发请求应合并为一次');
	});

	test('LRU 超出上限淘汰最旧', () => {
		const counter = { n: 0 };
		const client = makeStubClient({}, counter);
		const cache = new ChapterCache(client);
		// 直接塞入远超默认上限(50)的章节
		for (let i = 0; i < 100; i++) {
			cache.setContent('book', i, `内容${i}`);
		}
		assert.ok(cache.size <= 50, `缓存数量不应超过上限,实际 ${cache.size}`);
	});
});
