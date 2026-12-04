# dsh-model-watch

> 检测 provider 已经上线、但你的 DSH 还不认识的模型，把它们写进 DSH 的模型列表，并通知你。

DSH（DeepSeek Harness）的模型选择器认识哪些模型，由 **打包时** 生成的一份静态目录决定：
`@earendil-works/pi-ai` 里的 `dist/providers/data/<provider>.json`，封在 `app.asar` 里，随 DSH 发版更新。

于是会出现一种情况：你订阅的 provider 上了新模型，DSH 里看不到；Models 设置页的「获取可用模型」也救不了——
它只对**手工声明的自定义路由**才走网络，对已经由内置目录描述的 provider，它直接用目录回答，**不发请求**。

这个工具就是补这个缺口：[New](#为什么需要它) · [安装](#安装) · [用法](#用法) · [它到底写了什么](#它到底写了什么) · [扩展](#再加一个-provider) · [限制](#已知限制)

## 为什么需要它

```
provider /models  ──┐
                    ├── 差异 ──► cordis.patch.yml（新路由）──► 重启 DSH ──► 模型选择器里出现
DSH app.asar 目录 ──┘                                   └──► 通知（飞书 / webhook）
```

不是 DSH 插件，因为插件也绕不过配置：DSH 的 `cordis.patch.yml` 才是「某个 provider 提供哪些模型」的唯一事实来源，
所以「加模型」这件事本质上就是**改配置 + 重启**，用外部 CLI 做最直接，也最容易审计和回滚。

## 安装

需要 Node.js ≥ 20。无第三方依赖。

```bash
npx dsh-model-watch --help          # 直接跑，不安装
npm i -g dsh-model-watch            # 或全局安装
```

从源码：

```bash
git clone https://github.com/dongwq66631/dsh-model-watch.git
cd dsh-model-watch
node bin/dsh-model-watch.mjs
```

## 用法

```bash
dsh-model-watch                     # 只看差异；有新模型时退出码 2
dsh-model-watch --json              # 机器可读
dsh-model-watch --apply             # 写进 profile 的 cordis.patch.yml（自动备份 + YAML 校验 + 失败回滚）
dsh-model-watch --apply --notify --to ou_xxx   # 顺便发飞书私聊
dsh-model-watch --reasoning         # 同时生成 thinking 档位（来自 provider 的 capabilities）
dsh-model-watch --profile feishu    # 指定 DSH profile（默认 desktop）
```

`--apply` 之后**重启 DSH**，模型选择器里才会出现。

凭据按 DSH 的规则解析：先看同名环境变量，再看 `~/.dsh/.credentials.yaml` 的 `refs:`。
工具只读凭据，不写凭据。

### 常用参数

| 参数 | 说明 |
|---|---|
| `--profile <name>` | DSH profile，默认 `desktop` |
| `--dsh-home <dir>` | DSH home，默认 `$DSH_HOME` 或 `~/.dsh` |
| `--source <id>` | provider 源，目前只有 `opencode-go` |
| `--reasoning` | 按 provider 公布的 effort 档位生成 `reasoningEfforts` |
| `--to <open_id>` | 飞书收件人；也可用 `$LARK_NOTIFY_TO` |
| `--webhook <url>` | 改为 POST JSON 到 webhook |
| `--reset` | 忽略状态文件里记住的模型，重新比对 |

退出码：`0` 没有新模型 · `2` 有新模型 · `1` 出错 · `3` 写入被回滚。

### 定时

任何计划任务 / cron / CI 都行，只做「检测 + 通知」，别自动 `--apply`：

```cron
0 9 * * * dsh-model-watch --notify --to ou_xxx >> ~/.dsh/model-watch/cron.log 2>&1
```

Windows 计划任务的完整示例见 [docs/windows-task.md](docs/windows-task.md)。

## 它到底写了什么

在 profile 的 `cordis.patch.yml` 里、`- id: llm-pi-ai` 那条 patch 的 `providers:` 下面，
维护一个托管块（`# >>> opencode-go auto-sync` … `# <<<`），只收**内置目录里没有的**对话模型，
并且按协议拆成独立路由：

| 路由 | 协议 | baseURL |
|---|---|---|
| `opencode-go-cc` | `openai-completions` | `https://opencode.ai/zen/go/v1` |
| `opencode-go-anthropic` | `anthropic-messages` | `https://opencode.ai/zen/go` |
| `opencode-go-responses` | `openai-responses` | `https://opencode.ai/zen/go/v1` |

**为什么必须拆路由**：pi-ai 不允许给单个模型指定 `api`，只能在路由级指定；
而路由级 `api` 会覆盖该路由下所有模型。厂商的目录里三种协议混用，
所以新模型只能落到自己的协议专属路由里，不能一股脑塞进原来的路由。

几条约定：

- 托管块**每次全量重写**，内容只由 provider 当前目录决定，反复跑不会叠加。
- 手工改托管块会被下一次 `--apply` 覆盖；托管块之外的东西（注释、别的 provider、别的 patch）一律不动。
- DSH 升级后，新版本自带目录里出现的模型会自动从托管块里消失，避免重复。
- 写之前会复制一份 `cordis.patch.yml.bak-<时间戳>`；有 PyYAML 时校验语法，坏了一个字节就整体回滚。

### 状态与产物

| 文件 | 内容 |
|---|---|
| `~/.dsh/model-watch/<profile>.json` | 该 profile 的基线（内置目录 + 已写入的模型） |
| `~/.dsh/model-watch/<source>.remote.json` | 最近一次 provider 目录的原始响应 |
| `~/.dsh/model-watch/<source>.report.md` | 最近一次比对报告 |

状态按 profile 分开存：写进 desktop 的模型，不该让 feishu 误以为「已知」。

## 再加一个 provider

一个源就是一个适配器，只描述四件事：

```js
// lib/sources/acme.mjs
export default {
  id: 'acme',
  title: 'Acme',
  credentialRef: 'ACME_API_KEY',
  modelsUrl: 'https://api.acme.dev/v1/models',
  catalogEntry: 'dsh/node_modules/@earendil-works/pi-ai/dist/providers/data/acme.json',
  headers: (key) => ({ Authorization: `Bearer ${key}` }),
  classify(model) { /* → { api, route, baseURL, label } 或 null */ },
  skipReason(model) { /* → 字符串说明为什么跳过，或 null */ },
  toModel(model) { /* → { id, name, contextWindow, maxTokens, input } */ },
  releaseDate: (model) => model.released_at ?? null,
};
```

然后在 `lib/cli.mjs` 的 `SOURCES` 里注册一行，补一组 `test/*.test.mjs`。
`classify` 是唯一有含金量的部分：把 provider 的协议名映射到 pi-ai 支持的三种协议之一。

## 已知限制

- **依赖非公开接口**。`opencode.ai/zen/go/v1/models` 和 `x-opencode-session` 头都不是承诺过的公开 API，
  上游改了就得跟着改。`--json` 与退出码是稳定面，解析细节不是。
- **依赖 app.asar 的内部布局**。读不到自带目录就退化为「按托管块 + 状态文件判断」，
  不会崩，但可能把 DSH 已知的模型当成新的。
- **不支持 pi-ai 之外的协议**。比如 Google 的 `generate-content` / `interactions`
  （典型是 gemini 系列），以及 embedding、classifier 模型——它们进不了聊天模型选择器。
- **改完必须重启 DSH**。这是配置文件的读取时机决定的，不是工具的取舍。
- **和 DSH 设置页并发写会冲突**。设置页写入带 revision，外部改 `cordis.patch.yml` 会让页面里的草稿冲突，
  重新加载即可；托管块只动自己那一段，不会破坏别的内容。
- **不是官方项目**。与 DeepSeek 无关，只是围绕 DSH + pi-ai 的目录机制做事。

## 许可

MIT。见 [LICENSE](LICENSE)。
