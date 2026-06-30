# Change Log

基于 `legado-fish-vscode` 重构的全新版本。

## [1.0.2] - 2026-06-30

### 修复

- 修复首次打开 VS Code 时点书籍无法展开目录、需先点刷新的问题:左键展开回调改为 `expand=false`,避免 `reveal` 再次触发展开与树自身加载抢占
- 目录请求并发去重(`fetchToc`),同一书不会重复抓取目录

## [1.0.1] - 2026-06-30

### 变更

- 文案统一为「学习/阅读」定位,适合开源发布
- 补充 `repository` / `bugs` 字段,指向 https://github.com/Autsunset/legacode
- 发布者(publisher)统一为 `Autsunset`

## [1.0.0] - 2026-06-30

### 新增

- **章节缓存预读**:读到当前章节时后台预缓存后续 N 章,翻页秒开;支持并发去重与 LRU 淘汰
- **阅读进度自动同步**:翻章即 `POST /saveBookProgress`,与浏览器 1122 端口阅读一致,手机端阅读记录实时更新
- 章节内滚动位置同步(`durChapterPos`),恢复阅读更精确
- 快捷键翻页:`Alt + ←/→` 及面板内方向键
- 状态栏显示当前章节进度与同步状态
- 可配置:缓存开关/预读数量/上限、自动同步开关、字号、请求超时
- 命令:`下一章` / `上一章` / `立即同步阅读进度` / `清空章节缓存`

### 重构

- 包名改为 `legacode`,displayName `Legado阅读forVscode`
- 代码拆分为 `api` / `cache` / `providers` / `config` / `utils` 模块
- 阅读器改为持久 Webview 外壳 + `postMessage` 增量渲染,避免整页重载
- 统一请求超时与错误处理,统一 `ReturnData` 解包
- 正文 HTML 转义,防止注入

## [0.1.1] - 上游版本

- 侧边栏选书选章、下方面板显示正文、章节结束跳下一章
