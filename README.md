# Tincan Dashboard

一个面向 [Agent Tincan](https://agenttincan.com/) 的多 AI 任务看板，计划支持在电脑和手机上查看任务进度、处理异常和审查代码。

**当前进度**　可单独使用 Codex 接单器和派单 Skill。Web 看板仍在规划中。

## 通过 Tincan 派单

- 接收端按 [Codex 接单器说明](workers/codex/README.md) 配置监听。普通问题进入临时只读环境，指定桌面会话需要单独授权。
- 发送端参考 [tincan-dispatch Skill](skills/tincan-dispatch/SKILL.md)，使用原请求 ID 跟进进度和回执。
- 本项目使用独立安装的 [Agent Tincan](https://github.com/mvanhorn/agent-tincan)，不包含中继程序或个人部署配置。

## 看板第一版计划

- 查看哪些 Agent 在线，哪些任务正在执行、等待确认或已经失败。
- 按请求 ID 追踪接单、启动和结果，断线后继续查询同一条请求。
- 标记长时间没有进展的任务，区分等待人工确认与执行超时。

第一版计划只读接入 Tincan。覆盖范围限于经 Tincan 登记的任务。Agent 在线不代表它已接单，收到回复也不等于代码已经通过验收。

## 后续计划

为新开发任务创建独立的 Git worktree，支持交叉审查和移动端查看 diff。保留已有会话的工作目录，提交、推送和合并分别授权。

## 部署与数据

计划在自有设备运行，通过 Tailscale 私网访问。浏览器只读取经过授权的任务数据，Relay 管理接口留在服务端。

请使用虚构数据编写示例。请勿在仓库、Issue 或截图中包含真实任务正文、会话链接、设备标识、内部域名、凭据或 Relay 数据库。
