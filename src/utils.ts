/**
 * 把正文的 \n 转成 <p> 段落。
 *
 * 行首空白(含全角空格 U+3000)统一去掉,改用 CSS text-indent 缩进,
 * 避免 &nbsp; 实体被 escapeHtml 二次转义而显示成字面文本。
 */
export function convertNewlinesToParagraphs(text: string): string {
	return text
		.split('\n')
		.map(line => line.replace(/^\s+/, ''))
		.filter(line => line !== '')
		.map(line => `<p>${escapeHtml(line)}</p>`)
		.join('');
}

/** HTML 文本转义 */
export function escapeHtml(text: string): string {
	return text
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;');
}

/** 状态栏 / 进度提示用的简短文案 */
export function describeChapter(index: number, total: number): string {
	if (total <= 0) {
		return `第 ${index + 1} 章`;
	}
	return `第 ${index + 1} / ${total} 章`;
}
