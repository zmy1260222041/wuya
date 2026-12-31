# 以后做成 App：怎么移植

代码分三层，越往下越不依赖浏览器。

| 层 | 文件 | 依赖 |
|---|---|---|
| 纯逻辑 | `src/dd.js` `camera.js` `board.js` `ai/tutor.js` `ai/watch.js` `ai/prompt.js`，以及 `ink.js` 里的几何 | 只有 JavaScript 本身 |
| 画布与感知 | `render.js` `text.js` `tools.js` `input.js` `ai/perceive.js` `ai/layer.js` | Canvas 2D、指针事件 |
| 界面与平台 | `main.js` `line.js` `typing.js` `wheel.js` `settings.js` `ruler.js`、`platform/*` | DOM；存储、麦克风、网络、下载都在 `platform/` 里 |

`src/platform/web.js` 和 `src/platform/claude.js` 是同一个形状的两份实现，换平台只需再写一份：
`name, canAuto, usesKeys, ready(), openStore(), saveFile(name, blob), makeBrain(), makeLive(hooks), makeEars(brain), makeMouth(), unlock()`；`usesKeys` 为真时还要 `KINDS`、`makeBrainFor`，`where` 说明是不是从主屏幕打开的，`free` 说明现在用的是不是免费试用。

## 先说要不要做

现在的网页版添加到主屏幕以后，已经是全屏、能离线、有图标的 App，不收费也不用审核，改完重新上传就能用上。原生 App 多出来的是：Pencil 的双击和捏压、更稳的系统听写、钥匙串存 key、上架。要付出的是下面这些。

- **费用**：付费的 Apple 开发者账号，每年 99 美元；上架时显示账号持有人的真实姓名。
- **构建**：要用 macOS 上的 Xcode，但不必自己有 Mac，GitHub Actions 的 macOS 机器可以构建、签名、上传，只是没法在本地调试。
- **分发**：TestFlight 内部测试最多 100 人，不用审核；发链接给外面的人要过一次审核，最多 1 万人。每个版本 90 天后过期，到期前要再传一次。免费账号签名 7 天就失效，不适合发给别人。
- **审核风险**：只把网页套个壳容易被拒（4.2）；把内容发给第三方 AI 之前要明确征得同意，还要有隐私政策（5.1.2(i)）；让用户自己填 API key 的应用有被拒的先例（3.1.1），这是最大的不确定。中国大陆区上架还要生成式 AI 的备案材料。

## 两条路

1. **套壳**：用 WKWebView 或 Capacitor 把整个目录打包进去（不要指向网址），新写 `platform/ios.js`：key 存钥匙串、画板存 App 目录、备份走系统分享面板。画布和导师逻辑不动。麦克风大概率不用改：WKWebView 支持 `getUserMedia`，但 `Info.plist` 里必须写麦克风和语音识别的用途说明。手写字体现在从 Google Fonts 取，要一起打包。没有在真机上试过。
2. **原生重写画布**：Swift + Metal 重写 `render.js` 和 `input.js`。合并与预测触点网页版已经在用，手感能好多少要量过才知道。`dd.js`、`camera.js`、`ink.js`、`tutor.js`、`watch.js` 逐函数翻译，`test/` 里的用例当作对照；也可以用 JavaScriptCore 直接运行 `tutor.js`、`watch.js` 和 `prompt.js`。

App 才需要补的：第一次使用时“允许 / 先不用”的一步、隐私政策页、中转对 `capacitor://` 这类来源放行（`worker/relay.js` 现在会拒绝）。

画板文件格式（`*.wuya.json`）不变，但浏览器里的画板不会自动出现在 App 里，要先备份再导入。
