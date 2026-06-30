import * as vscode from 'vscode';

const SECTION = 'legacode';

/** 读取并规范化插件配置 */
export class Config {
	/** 服务地址,去掉首尾空白和多余的尾斜杠 */
	static get webServeUrl(): string {
		const raw = vscode.workspace.getConfiguration().get<string>(`${SECTION}.webServeUrl`) || '';
		return raw.trim().replace(/\/+$/, '');
	}

	static get autoSyncProgress(): boolean {
		return vscode.workspace.getConfiguration().get<boolean>(`${SECTION}.autoSyncProgress`) ?? true;
	}

	static get syncOnEveryChapter(): boolean {
		return vscode.workspace.getConfiguration().get<boolean>(`${SECTION}.syncOnEveryChapter`) ?? true;
	}

	static get cacheEnabled(): boolean {
		return vscode.workspace.getConfiguration().get<boolean>(`${SECTION}.cacheEnabled`) ?? true;
	}

	static get cachePrefetchCount(): number {
		return vscode.workspace.getConfiguration().get<number>(`${SECTION}.cachePrefetchCount`) ?? 2;
	}

	static get cacheMaxSize(): number {
		return vscode.workspace.getConfiguration().get<number>(`${SECTION}.cacheMaxSize`) ?? 50;
	}

	/** 「预读后续章节」命令一次批量缓存的章节数 */
	static get preloadAheadCount(): number {
		return vscode.workspace.getConfiguration().get<number>(`${SECTION}.preloadAheadCount`) ?? 10;
	}

	static get fontSize(): number {
		return vscode.workspace.getConfiguration().get<number>(`${SECTION}.fontSize`) ?? 16;
	}

	/** 正文行高(倍数),如 1.6 */
	static get lineHeight(): number {
		return vscode.workspace.getConfiguration().get<number>(`${SECTION}.lineHeight`) ?? 1;
	}

	/** W/S 每次滚动占视口高度的比例(0~1) */
	static get scrollStepRatio(): number {
		return vscode.workspace.getConfiguration().get<number>(`${SECTION}.scrollStepRatio`) ?? 0.75;
	}

	static get requestTimeout(): number {
		return vscode.workspace.getConfiguration().get<number>(`${SECTION}.requestTimeout`) ?? 15000;
	}

	/** 注册配置变更监听,返回可释放对象 */
	static onDidChange(callback: (e: vscode.ConfigurationChangeEvent) => void): vscode.Disposable {
		return vscode.workspace.onDidChangeConfiguration(e => {
			if (e.affectsConfiguration(SECTION)) {
				callback(e);
			}
		});
	}
}
