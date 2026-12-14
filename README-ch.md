# reactive-md-editor

**中文** · [English](README.md)

用于 Reactive MD 文档的 CodeMirror 6 源码编辑器。它以语法高亮渲染 Markdown
源码，并提供格式化工具栏、写作辅助和可选的预览区域。

`reactive-md-editor@0.4.0` 与 `reactive-md@0.11.0` 配套，声明的引擎
peer 范围为 `^0.11.0`。

当前源码构建本地 0.4.0 候选包，与 0.11.1 引擎配套，peer 为 `^0.11.1`。下方 npm 安装的是已发布的编辑器，不包含本地 P4 增强。

## 安装

一起安装编辑器和配套引擎。

```bash
npm install reactive-md-editor@0.4.0 reactive-md@0.11.1 react@^19.0.0 react-dom@^19.0.0
```

已发布的 0.4.0 声明引擎 peer 为 `^0.11.0`。需要 React 19；`react-dom` 是可选 peer；Node 版本要求 22.12 或更高。

编辑器已内置 CodeMirror，因此不要单独安装 CodeMirror 包。

## 支持范围

引擎仓库维护跨包的[支持矩阵](https://github.com/yao1145/ReactiveMD/blob/main/docs/compatibility/support-matrix-ch.md)及其验证命令。本包的检查提供其中列出的证据，支持状态通过本地运行这些检查验证。

引擎和编辑器共用[稳定公共 API](https://github.com/yao1145/ReactiveMD/blob/main/docs/compatibility/api-stability-ch.md)与[弃用和迁移政策](https://github.com/yao1145/ReactiveMD/blob/main/docs/compatibility/deprecation-ch.md)。

## 使用

```tsx
import { ReactiveMarkdownEditor } from 'reactive-md-editor';
import 'reactive-md-editor/styles.css';

export function Editor({ value, onChange }: { value: string; onChange(value: string): void }) {
  return (
    <ReactiveMarkdownEditor
      value={value}
      onChange={onChange}
      locale="en"
      height={560}
    />
  );
}
```

传入 `preview` 即可在源码旁渲染文档。工具栏和写作面板与预览使用相同的
`compileOptions`，因此分析、补全和插入行为保持一致。

在独立一行输入 `pl`，按 Tab 插入 `<plot>` 模板。输入 `<pl` 则只补齐标签名。
标签内的建议来自组块定义。Ctrl+Space 可主动打开建议，用方向键选择，按 Tab 确认。
鼠标悬停在组块名上可查看属性、类型和默认值。光标在组块名上时，依次按 Ctrl+K、
Ctrl+I 也能打开同一提示（macOS 使用 Command）。

工具栏的「导出」通过 `onExport` 打开宿主的格式选择，可以在其中提供 PDF。
默认与精简模式由宿主设置。切换时同步更新编辑器和预览的 `compileOptions`，
让组件目录、分析、渲染和导出使用同一份配置。

### 入口

| Specifier | Contents |
| --- | --- |
| `reactive-md-editor` | 编辑器组件及其类型 |
| `reactive-md-editor/codemirror` | 迁移用 specifier 下的同一组件 |
| `reactive-md-editor/commands` | 无 DOM 依赖的 Markdown 工具栏命令 |
| `reactive-md-editor/styles.css` | 组件与 CodeMirror 样式 |
| `reactive-md-editor/codemirror/styles.css` | 同一份样式表的别名 |

`reactive-md-editor/commands` 会再导出引擎的 `reactive-md/authoring` 命令，因此
宿主无需 React 组件树也能使用这些纯文本变换。

## 从 `reactive-md/editor` 迁移

编辑器现在位于独立包中。修改导入 specifier，安装 `reactive-md-editor`，并继续
把 `reactive-md` 作为引擎依赖。

仍使用引擎 0.9.x 的宿主保留编辑器 0.2.x：0.9.2 及之后用 0.2.1，0.9.0 与
0.9.1 用 0.2.0。编辑器 0.3.1 面向引擎 0.10.1，编辑器 0.4.0 面向引擎 0.11.0；
更早的编辑器 0.1.0 与引擎 0.8.x 配套。

| 原导入 | 0.1.0 导入 |
| --- | --- |
| `reactive-md/editor` | `reactive-md-editor` |
| `reactive-md/editor/codemirror` | `reactive-md-editor/codemirror` |
| `reactive-md/editor/styles.css` | `reactive-md-editor/styles.css` |

`ReactiveMarkdownEditor` 与 `ReactiveMarkdownCodeEditor` 仍是公共组件名，指向同一
组件。新包还提供 `reactive-md-editor/codemirror/styles.css`，作为同一份样式表的
别名。

## 分析 Worker

私有分析默认优先使用内嵌 Wasm 的 V3，Worker 无法启动时主线程也沿用相同选择。传入 `analysisBackend="v2"` 可强制使用 JavaScript。切换后端会释放旧 Worker 并重新分析当前源码。浏览器限制 Wasm 时自动使用 V2。自定义 `createAnalysisWorker` 优先于后端选择。预览已提供 `analysis` 时，编辑器直接复用宿主结果，等待期间传入 `null`。

编辑器在独立的浏览器 Worker 中运行分析，产物为
`dist/assets/analysis-worker-*.js`。Worker 打包结果包含它导入的引擎代码。库入口
将 React 和所有 `reactive-md` 子路径保持为外部依赖，CodeMirror 则打包进一个共享
chunk。如果发出的 Worker 仍包含未解析的包导入，打包消费者检查会失败。

传入 `reactive-md/observability` 的 `observer` 可接收编译诊断和 Worker 链路事件。
组件对每条送达的诊断调用 `onDiagnostic`，对调度器和 Worker 事件调用 `onTrace`。
更换 observer 会重建分析调度器。

### 共享分析与函数签名

在发出请求时保存文档标识、修订号、原始源码和 `reactive-md` 导出的 `localCompileOptionsKey(options)`。编辑、撤销和切换文档时递增修订号。等待期间传入 `null`，诊断与分析结果使用同一修订号。

```tsx
const request = { documentKey, revision, source, optionsKey: localCompileOptionsKey(options) };
// 保存请求快照，收到分析结果后用它组装 result = { ...request, analysis }。
<ReactiveMarkdownEditor
  value={source} onChange={onChange} compileOptions={options}
  documentKey={documentKey} sourceRevision={revision}
  analysis={result} diagnostics={currentDiagnostics}
/>
```

即使文本相同，编辑器也会忽略其他文档或旧修订的结果。省略两处修订号时，沿用原来的源码与配置校验。私有 Worker 自动追踪每次编辑。位置使用原始字符串的 UTF-16 偏移，跳转目标不能拆开 CRLF 或代理对。

使用 本地编辑器和 0.11.1 引擎时，传入与预览一致的 `compileOptions.documentExpressionsV2`。例如宿主声明折扣函数后，输入 `{{ dis` 可看到 `discount(price: number, rate: number): number`，按 Tab 将光标放进括号。当前参数带下划线，作者面板列出宿主声明版本和所有调用点。将函数写成 `discount(price)` 时，如果能唯一定位 `rate` 绑定，可一键补入参数。编辑器在写入前重新校验诊断；一次撤销可还原修改。重命名遇到冲突时会保留原文。搭配引擎 0.11.0 时，请使用已发布的编辑器进行普通编辑。

将环境变量 `RMD_EDITOR_PEER_ARCHIVE` 设为旧版引擎压缩包路径，执行 `npm run test:package`，可验证编辑器产物与旧版的兼容性。

## 源码结构

`src/` 按职责分组：`contracts`、`authoring`、`components`、`mobile`、
`localization`、`styles` 和 `codemirror`。目录映射与导入规则见
[source-layout-ch.md](https://github.com/yao1145/ReactiveMD-Editor/blob/main/docs/source-layout-ch.md)，
或 [English](https://github.com/yao1145/ReactiveMD-Editor/blob/main/docs/source-layout-en.md)。

## 开发

开发环境使用 `vendor/` 下的 `reactive-md@0.11.1` 候选 tarball 构建 Worker。依赖路径包含
SHA-256 前缀，`package-lock.json` 记录完整的 npm 完整性值。该候选与 0.4.0 的 peer
范围一致。

```bash
npm ci --strict-peer-deps
npm run check
```

`check` 会运行类型检查、vitest 测试套件、Vite 构建和声明文件生成，然后打包并验证
打包后的消费者，覆盖 SSR、入口一致性、Worker 资源与 NodeNext 声明。发布包包含
`dist`、两份 README、两份变更记录、`LICENSE` 和 `THIRD_PARTY_NOTICES.md`。

## 发布

1. 准备发布时，将 `devDependencies.reactive-md` 指向目标引擎 tarball 的内容哈希
   文件名，并刷新 lockfile。0.4.0 发行版与 `reactive-md@0.11.0` 配套。
2. 运行 `npm run notices`。Worker 打包了引擎代码，因此
   `THIRD_PARTY_NOTICES.md` 必须对应稳定引擎。
3. 在干净安装的环境下运行 `npm run check`。发布工作流还会接着运行
   `npm run notices` 和 `git diff --exit-code -- THIRD_PARTY_NOTICES.md`，因为发布
   打包使用 `--ignore-scripts`。
4. 从引擎仓库发布。若使用已经验证并绑定到引擎提交的 tarball，在引擎发布工作流中
   启用 `use_verified_release`。将 npm 完整性与锁定的 tarball 核对。如果哈希有差异，
   使用 npm 上的包更新 `vendor/` 和 lockfile，再重跑编辑器检查。
5. 再使用 **Publish npm package** 工作流发布 `reactive-md-editor@0.4.0`，正式版本
   选择 `dist_tag=latest`。工作流在发布新的编辑器版本前确认 registry 上存在
   对应的引擎版本，并校验 lockfile 候选完整性与 npm 上已发布引擎包一致。

候选版本试发时保持 `update_latest=false`，避免 `next` 发布移动 `latest`。正式的
`dist_tag=latest` 发布直接设置该 tag，不使用额外的 `update_latest` 步骤。

发布使用 npm trusted publishing (OIDC)。`reactive-md-editor` 包需要为本仓库和
`publish.yml` 在 npm 上配置自己的 trusted publisher；引擎的发布者配置不适用。
不使用 `NPM_TOKEN` 密钥。当版本已存在时，工作流会跳过发布，只应用请求的
dist-tags。

候选 tarball 文件名带有 SHA256 前缀。请使用 `package.json` 中确切的 vendor
文件名；只要包内容发生变化，就更新这些路径和 lockfile 完整性。
