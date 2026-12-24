# AI 模块接口约定

“脑”（Brain）= 视觉大模型，一次请求一次回答。它看图诊断，把漏洞记进私下记录，也判断用户写到哪了；问不问、问到第几步由 `src/ai/tutor.js` 决定，什么时候看、什么时候开口由 `src/ai/watch.js` 看他的动静决定。
“嘴”（Live）= 实时语音会话，负责听和说。它只知道正在问的问题，不知道答案。
谁都不在用户的图上落笔：说的话都写在屏幕上那一行字里（`src/line.js`），图上只有几秒后消失的圈、展示时的箭头和小记号。工具定义在 `src/ai/actions.js` 的 `TOOLSET`。
编排在 `src/ai/session.js`，它只依赖这里的接口。纯 ES module、无构建、无第三方依赖，浏览器目标 Safari 18.2+。
所有错误都抛/传 `ProviderError`（`src/ai/errors.js`），`hint` 是直接显示给用户的中文。

## 他想到哪了 — `judge` 工具

一次读图最多调用一次，`verdict` 决定下一步：

| verdict | 意思 | 程序怎么做 |
|---|---|---|
| `working` | 还在写、看不出来 | 不出声；带的 `say` 先留着，他再停住才说 |
| `got` | 想通了 | 说出想对了什么，收起 |
| `partial` / `off` | 对了一半 / 走偏了 | 用 `next` 换个更窄的问法；换不出就征询 |
| `stuck` | 他说或写了“不知道”“？” | 给提示；提示给过了就征询 |
| `show` / `skip` | 要展示 / 要放下 | 照办 |
| `other` | 在画别的 | 不出声；连着两次就先放下 |

`command: true` 表示附图里“最后写的几笔”整串都是写给导师的口令，程序会擦掉那几笔（能撤销）。
`say`、`next` 在显示前都过一遍泄底检查；等结果时他又写了新的，除 `got` / `show` / `skip` 外都作废。

## Brain — `src/ai/providers/llm.js`

```js
export const KINDS = { free, anthropic, openai, gemini, compat } // 每项 {label, base, model, models:[...], needsKey, keyHint, keyUrl}。free：免费中转，key 的位置放随机编号，没有 keyHint / keyUrl
export function makeBrain({ kind, key, base, model }) // base 为空用默认；base 可指向中转。compat 没有默认地址，为空直接抛 config
// → {
//   kind, model,
//   complete({ system, messages, tools, signal, onText, onCall }) → Promise<{ text, calls:[{id,name,args}], raw }>
//   transcribe?(wavBlob, lang) → Promise<string>   // free / gemini / openai 提供，其余不提供
//   test() → Promise<{ok:true, model}>             // 设置页“测试连接”，失败抛 ProviderError
// }
```
- `tools`: `[{name, description, parameters}]`，parameters 是 JSON Schema。
- `messages`（中立格式）:
  - `{role:'user', parts:[{text} | {image:{mime,b64}} | {audio:{mime,b64}}]}`
  - `{role:'assistant', text, calls, raw}`：`raw` 是 complete 返回的原样值，适配器用它回放思考签名等
  - `{role:'tool', id, name, result}`：result 是字符串
- `onCall(call)`：一个工具调用的参数收完就立刻回调；同一个调用之后仍会出现在 `calls` 里，用 id 去重。
- `onText(delta)` 只给正文，绝不给思考内容。流被截断（没有正常结束标志）时丢弃工具调用并抛 `closed`。

## Live — `src/ai/providers/{gemini-live,openai-realtime,openai-live}.js`

```js
export class XLive {
  static caps = { duplex, tools, textIn, images, sampleRate }  // 按模型不同时用实例属性 this.caps
  constructor({ key, base, model, voice, lang }, hooks)
  async connect({ system, tools, mic /* audio.js 的 Mic 或 null */ })  // 就绪后 resolve；失败抛 ProviderError
  look({ canvas, caption, id })     // 推送一张画面，不要求回答；同 id 替换旧图。适配器自己编码/限频/限大小
  context(text)                     // 追加静默背景信息，不要求回答
  say(text)                         // 用户打字，要求回答
  setMic(mic|null)
  setMuted(bool)                    // 只静音它的声音，字幕照常
  stop()                            // 打断当前回答并清空播放
  close()
  level                             // 它说话的音量 0..1，量不到时为 0
}
// hooks
{
  onState(s)                        // 'connecting'|'listening'|'thinking'|'speaking'|'closed'
  onUser(delta, {id, done})         // 用户语音转写
  onText(delta, {id, done})         // 模型说的话的转写（或文字输出）
  onTool({id,name,args}) → Promise<string>
  onInterrupted()
  onError(ProviderError)
  onDelegate?(transcript) → Promise<string>  // 没有工具能力的模型把任务交给“脑”
}
```
- 断线要自动续接（会话恢复或带摘要重连），连续 3 次失败才 `onError` + `closed`。
- 不支持的方法必须静默忽略并由 `caps` 如实声明，不能假装成功。

## 音频 — `src/ai/audio.js`

```js
export function unlockAudio()                       // 在点击处理函数里同步调用
export async function openMic({ rate=16000 })       // → Mic
// Mic: { stream, track, rate, onPcm(cb /*Int16Array ≈40ms*/)→off, level /*0..1*/, setEnabled(b), enabled, close() }
export class Speaker { constructor({rate=24000}); push(Int16Array); flush(); playing; playedMs; onState(cb); level; close() }
export class BrowserEars { static supported; start({lang,onPartial,onFinal,onError}); stop() }     // SpeechRecognition
export class VadEars { constructor({mic, transcribe}); start({lang,onPartial,onFinal,onError}); stop() } // 端点检测 + 转写
export class SynthMouth { static supported; speak(sentence); stop(); speaking; onState(cb); lang }  // speechSynthesis
export function sentencer(onSentence) // → { push(delta), end() }，按中英文句读切句
```

## 云端存储 — `src/store-cloud.js`

与 `src/store.js` 的 `Store` 同接口（open/boards/saveBoard/objs/remove/write/flush/durable/onError），用于 claude.ai 页面内运行。

## 平台层 — `src/platform/{web,claude}.js`

存储、下载、麦克风、朗读、模型的创建都在这里，形状见 [porting.md](porting.md)。`ready()` 表示现在能不能调用模型；没准备好时点对话按钮会直接打开设置页，后台不会发请求。
