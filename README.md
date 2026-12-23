# Tincan Dashboard

在电脑和手机上查看 [Agent Tincan](https://agenttincan.com/) 的派单、进度、回执与异常。看板只读本机中继，接单器和派单 Skill 可以独立使用。

## 本机启动

在运行 Tincan Relay 的 Mac 上使用 Node.js 24 或更高版本。已对照 Tincan 0.36.0 的 SQLite 表结构验证。先确认当前用户可运行 `tincan agents --json`。

```sh
npm ci --ignore-scripts
npm start
```

打开 [本机看板](http://127.0.0.1:17681/)。默认读取 `~/Library/Application Support/tincan-relay/relay.db`。可用 `TINCAN_DB`、`TINCAN_BIN` 和 `BOARD_PORT` 指定数据库、CLI 路径和本机端口。升级 Relay 后如遇表结构不兼容，看板会提示同步失败，不会修改数据库。

## 手机访问

在同一账号的 Tailscale 设备间使用 [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve)。先检查 `tailscale serve status`，确认 8443 空闲。将下面的占位值替换为 Mac 的完整 MagicDNS 名和本人的 Tailscale 登录名，再用以下命令启动看板，替换上面的单机启动命令。

```sh
export BOARD_HOST='my-mac.example.ts.net:8443'
export BOARD_LOGIN='owner@example.org'
npm start
```

另开终端执行以下命令。

```sh
tailscale serve --bg --https=8443 http://127.0.0.1:17682
```

手机连接 Tailscale，访问 `https://my-mac.example.ts.net:8443/`，换成自己的主机名。私网后端使用本机端口加 1，核对 Host 和 Serve 提供的用户身份。请仅把 Serve 指向这个后端。不要转发 17681、开启 Funnel 或向公网开放中继。本机回环入口无需登录，适用于可信的单用户电脑。

## 看板和提醒

- 每 15 秒更新。按执行方、状态和请求 ID 筛选，点开记录可看最近进度和回执。恢复联网或回到页面时自动刷新。
- 统计 Tincan 的 ask 请求与任务，合并当前或结果请求。重新打开的任务与之前失败的尝试各自保留。普通通知和未登记到 Tincan 的会话不计入。已答复只代表收到回复。
- 「需关注」汇总失败、拒绝、过期、等待确认与逾期。执行或排队 15 分钟没有更新会提醒，30 分钟时升级。看板不会自动重派。
- 系统推送默认关闭。点「提醒 → 开启本机通知」并授权。iPhone 请先用 Safari 添加到主屏幕，再从主屏幕打开。每台设备独立订阅，只向浏览器推送服务发送新增异常的数量，订阅前的异常保留在页面中。
- 保持 Mac 在线且看板服务运行。前台启动时关闭终端会停止看板和推送。密钥、订阅及去重记录保存在 `~/.local/state/tincan-dashboard/push.json`，可用 `BOARD_STATE` 更换目录。任务正文与回执可能含私密内容，简单遮盖无法识别全部敏感信息。

## 测试

运行 `npm test` 和 `python3 -B -m unittest discover -s tests -q`。用 `node tests/board/demo.mjs` 启动[虚构数据演示](http://127.0.0.1:17689/)，无需中继或通知权限。

## 通过 Tincan 派单

- 接收端按 [Codex 接单器说明](workers/codex/README.md) 配置监听。普通问题进入临时只读环境，指定桌面会话需要单独授权。
- 发送端参考 [tincan-dispatch Skill](skills/tincan-dispatch/SKILL.md)，使用原请求 ID 跟进进度和回执。
- 本项目使用独立安装的 [Agent Tincan](https://github.com/mvanhorn/agent-tincan)，不包含中继程序或个人部署配置。

## 后续计划

为新开发任务创建独立的 Git worktree，支持交叉审查和移动端查看 diff。保留已有会话的工作目录，提交、推送和合并分别授权。

请使用虚构数据编写示例。请勿在仓库、Issue 或截图中包含真实任务正文、会话链接、设备标识、内部域名、凭据或 Relay 数据库。
