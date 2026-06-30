# Legado阅读forVscode

> 配合 [阅读(Legado)](https://github.com/HapeLee/legado-with-MD3) APP,在 VS Code 下方面板里阅读小说,适合学习、工作间隙随手翻看的轻量阅读器。

在原版 `legado-fish-vscode` 基础上重构的 1.0 版本,新增**章节缓存预读**与**阅读进度自动同步**两大核心能力。

## ✨ 核心特性

- **侧边栏书架** — 列出 APP 内全部书籍与章节目录,标题旁显示阅读进度(如 `344/492`)
- **下方面板阅读** — 在 VS Code 下方面板(Webview)中阅读正文,适配明暗主题
- **🗂️ 章节缓存预读** — 读到当前章节时自动在后台缓存后续 N 章,翻到下一章**秒开**;`getBookContent` 会触发 APP 向书源拉取并落盘,**等于顺便帮手机端提前缓存**
- **📥 批量预读** — 「预读后续章节」命令可一次把后续若干章(默认 10)拉进本地+APP 缓存,离线前点一下即可
- **🔁 阅读进度自动同步** — 翻到新章节即调用 `/saveBookProgress`,把阅读记录同步回手机端 APP,**和浏览器 1122 端口阅读体验一致**,手机端阅读记录实时可见
- **⌨️ WSAD 键位** — `W/S` 上下滚动、`A/D` 切换上下章(面板获焦时生效),底部按钮亦可
- **并发去重 / LRU 淘汰** — 同一章不会重复抓取,缓存超出上限自动淘汰最旧章节
- **请求超时保护** — 自定义超时,APP 不在线时不会卡死

## 📐 架构

```
src/
  extension.ts                 激活入口:注册视图/命令/状态栏
  config.ts                    配置读取(带变更监听)
  utils.ts                     正文 → HTML 转换、转义
  api/
    types.ts                   Book / Chapter / BookProgress 类型
    legadoClient.ts            Web API 客户端(getBookshelf/getChapterList/getBookContent/saveBookProgress)
  cache/
    chapterCache.ts            正文/目录缓存 + 预读 + 去重 + LRU
  providers/
    bookTreeProvider.ts        侧边栏书架树
    readerViewProvider.ts      下方面板阅读器(缓存预读 + 进度同步)
```

## 🚀 使用步骤

1. 在阅读 APP 中开启 **Web 服务**(默认端口 1122),手机与电脑同一网络
2. VS Code 设置中搜索 `legacode`,配置服务地址(如 `http://10.111.111.10:1122`)
3. 点击左侧活动栏图标;**左键书籍**仅展开章节目录浏览,**右键书籍 →「在阅读器打开并定位当前章节」** 即在下方面板打开该书当前进度,并把当前章滚到目录顶部
4. 如下方面板未显示,先打开下方面板
5. 点击章节名即开始阅读;底部按钮翻章,或 `W/S` 滚动、`A/D` 切换章节

> 正文章节由阅读 APP 经 `getBookContent` 实时拉取(在线书源会按需向源站请求并落盘缓存),无需事先在 APP 内下载。若某章仍取不到,通常是该书源在 APP 内失效,请在 APP 内更换书源后于侧边栏刷新。想离线阅读,可执行「预读后续章节」批量缓存。

## ⚙️ 配置项

| 配置 | 默认 | 说明 |
| --- | --- | --- |
| `legacode.webServeUrl` | `http://127.0.0.1:1122` | 阅读 APP 的 Web 服务地址 |
| `legacode.autoSyncProgress` | `true` | 翻到新章节时自动同步进度到手机端 |
| `legacode.syncOnEveryChapter` | `true` | 每翻一章都同步;关闭后仅在切书时同步一次 |
| `legacode.cacheEnabled` | `true` | 启用章节缓存 |
| `legacode.cachePrefetchCount` | `2` | 预读后续章节数量 |
| `legacode.cacheMaxSize` | `50` | 内存中最多缓存的章节数(LRU) |
| `legacode.preloadAheadCount` | `10` | 「预读后续章节」命令一次批量缓存的章数 |
| `legacode.fontSize` | `16` | 正文字号(px) |
| `legacode.lineHeight` | `1` | 正文行高(倍数) |
| `legacode.scrollStepRatio` | `0.75` | W/S 每次滚动占视口高度的比例 |
| `legacode.requestTimeout` | `15000` | 请求超时(毫秒) |

## 🔌 命令

- `legacode: 下一章` / `legacode: 上一章` — 翻章(可绑定快捷键)
- `legacode: 立即同步阅读进度` — 手动触发一次进度同步(也可点击状态栏)
- `legacode: 预读后续章节(同时缓存到APP)` — 从当前章起批量预读若干章到本地与 APP
- `legacode: 清空章节缓存` — 清空已缓存的章节

## 📡 进度同步原理

阅读 APP 的 Web 服务提供 `POST /saveBookProgress`,浏览器在 1122 端口阅读时正是通过它把进度写回 APP。本插件在每次翻章时构造与 `BookProgress.kt` 一致的请求体:

```json
{
  "name": "书名",
  "author": "作者",
  "durChapterIndex": 344,
  "durChapterPos": 0,
  "durChapterTime": 1782782948534,
  "durChapterTitle": "第345章 ..."
}
```

发送后,手机 APP 阅读记录(及 WebDAV 同步)即更新为当前章节。

## 🛠️ 开发

```bash
npm install
npm run compile      # tsc 编译
npm run watch        # 监听
npm run lint
F5                   # 在扩展开发宿主中调试
```

## 相关链接

- 本项目仓库:https://github.com/Autsunset/legacode
- 问题反馈:https://github.com/Autsunset/legacode/issues
- 上游项目:https://github.com/hukq16/legado-fish-vscode
- 阅读 APP(MD3):https://github.com/HapeLee/legado-with-MD3
- Web API 文档:见 APP 仓库 `api.md`

## 免责声明

https://gedoor.github.io/Disclaimer
