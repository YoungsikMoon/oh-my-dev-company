# Oh My Dev Company 快速入门

[所有语言](../README.md) · [English](../../../README.md) · [한국어](../../../README.ko.md)

Oh My Dev Company（OMDC）是一款适用于 Windows x64 的 AI 开发团队管理应用。你可以和 AI 技术负责人讨论目标，确认任务方案，再跟踪开发、交接和独立审核的全过程。

**应用界面目前仅支持英语和韩语。** 本指南使用英文界面中的按钮名称。

[![英文界面中的订单管理示例项目、任务列表和对话](../../images/office-en-130.jpg)](../../tour-en.md#workspace)

[查看更多英文界面截图（v1.3.0）](../../tour-en.md)

**v1.4.0 候选版预览（尚未发布）**

多名相同角色的 AI 成员可以并行工作，你还可以查看每位成员的用量。浏览器交互测试会比较操作前后的状态。CI 结果不明确时，任务会保留为待核实状态。

选择 **Check test environment** 可查看本地测试环境。如需运行完整的 Vitest 测试套件，每个基准提交只能授权一个可信的软件包，且测试脚本必须与 `vitest run` 完全一致。不支持任意 Shell 命令。

## 在 Windows 上安装或更新

**从旧版升级时**，请先退出 OMDC。备份 `%LOCALAPPDATA%\Oh My Dev Company\ai-office-os-data` 中的数据库及其配套文件，并保留需要的工作副本。备份时请排除存放登录凭据的 `codex-home` 目录。

1. 在[最新稳定版发布页](https://github.com/YoungsikMoon/oh-my-dev-company/releases/latest)下载 Windows x64 的 ZIP 压缩包和 `.sha256` 文件，核对压缩包的 SHA-256 校验值。
2. 将整个压缩包解压到本机的新文件夹中。应用需要 Microsoft Edge WebView2。由于可执行文件没有数字签名，Windows 可能会显示警告。
3. 双击 `omdc.exe`，首次启动时选择 **English**。之后可以在 **Settings → Language · 한국어** 中分别设置界面语言和 AI 回复语言。

## 先试用示例项目

点击 **Open sample project**，无需登录即可在单独的窗口中体验模拟任务。如果已经有自己的项目，可以在解压目录中运行 `.\omdc.exe --demo`。

- 打开任务，在 **Workflow** 中查看各成员如何交接工作，以及审核后做了哪些修改。
- **Final report** 会先列出改动、检查结果和仍存在的风险。审核后，点击 **Mark complete** 完成任务。

组织结构图中的姓名是 AI 成员的别名。你可以在 **Team & roles** 中修改别名和职责。使用这些名字并不表示相关人士参与或推荐了本项目。

## 在自己的项目中使用

1. 回到主窗口。安装受支持的 Microsoft Store 版 Codex，点击 **Sign in with ChatGPT**，在浏览器中完成登录。如需修改代码，还要安装 Git。
2. 点击 **Add project** 选择本地文件夹，再通过 **Enable director chat** 启用与 AI 技术负责人的对话。
3. 在 **New task → Discuss** 中说明目标。确认执行方案和要共享的资料后，点击 **Start task**。

任务指令和你同意共享的资料会发送至 OpenAI，可能会占用账号的使用额度。发送前请移除敏感信息。开发工作在隔离的 Git 副本中进行，将更改应用到原仓库或推送到 GitHub 都需要你的批准。

在其他工具中完成的工作可以通过 [**New task → Record external work**](../../tour-en.md#external) 登记为待审核任务。OMDC 会将提交的结果与自身的检查记录分开显示，登记时不会调用 AI，也不会修改原始代码。
