# Tincan Dashboard

在电脑和手机上查看 [Agent Tincan](https://agenttincan.com/) 的派单、进度、回执与异常。网页展示任务和回执，代码快照仅在 Mac 上通过 `tboard` 查看。接单器和派单 Skill 可以独立使用。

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

成员筛选只显示中继当前登记的 Agent，包括暂时离线的成员。移除成员后，旧筛选链接自动清除失效的成员条件，历史任务仍可搜索。

- 页面在前台时，有进行中或待确认的派单约每 2–3 秒刷新，空闲时约每 10 秒刷新。恢复联网或回到页面时立即同步。
- 点开一条派单，在「执行过程」查看首次接单耗时、总耗时、审批、重排、进度与回执。点击「重排过」筛选反复派单的请求。长记录默认折叠中间事件，点击即可展开。重排次数不能当作实际执行次数。
- 历史记录来自 Relay 的审计事件。部分版本只记录进度消息的大小，看板在「最近进度」展示原单最后保留的消息，不推测其他步骤。只接单但没更新进度时无法据此判断 Agent 是否还在运行。
- 本机 [Codex 接单器](workers/codex/README.md) 可选记录执行阶段。未接入的 Agent 仍显示中继能确认的事件，网页不会读取其他 Agent 的聊天历史。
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

## 可选的本机开发工具 tboard

在看板仓库根目录将命令加入本机 PATH，已有同名工具时请先核对。也可以直接用 `node /绝对路径/board/tboard.mjs`。

```sh
mkdir -p "$HOME/.local/bin"
ln -s "$PWD/board/tboard.mjs" "$HOME/.local/bin/tboard"
```

在目标 Git 仓库内执行 `tboard new codex "修复列表滚动"`。可在最后追加看板 URL 的 `id`（如 `r-example` 或 `t-12`），一条原单只创建一个工作目录。命令从当前分支的 HEAD 创建 `tincan/<ID>`，保留原目录的未提交内容与现有会话。用返回的工作目录打开**新**开发会话。该命令不会自动唤起 Agent。

```sh
tboard list
id=替换成任务ID
cd "$(tboard path "$id")"
# 在这里开发、测试，再明确选择要展示的文件
git add -- src/list.js
tboard snapshot "$id"
tboard review "$id" agy
tboard show "$id"
```

在 Mac 终端运行 `tboard show "$id"` 查看快照与审查回复。网页不提供快照页面或查询接口。快照包含从创建基线到当前索引的累计差异（含此前已提交内容），不含未暂存修改。再次暂存后请重新生成快照，旧版本反馈会标记为旧快照。最多 200 个文件、512 KiB。文件名与常见密钥检查不能替代人工核对，生成快照会在本机保存差异。

审查使用当前 Tincan 发送身份，审查者应与开发者及发送者不同。每次选择一位审查者，可对同一快照分别请多位 Agent 复核。仅支持小于 90 KB 的文本差异。确认后差异会进入中继和接收方的模型上下文。只读审查是给接收者的要求，实际权限取决于接单器。回执按原请求 ID 关联，发送状态不明时按唯一标记核对，不自动补发。已答复不代表通过审查。

```sh
tboard commit "$id" "修复列表滚动"
tboard push "$id"
tboard merge "$id"
```

三个命令各自需要本机交互确认，按需单独运行。提交只处理已核对的索引，推送只指向 origin 的同名任务分支，合并只在原目录执行本地快进，不推主分支或合并 GitHub PR。目标分支已变化或目录不干净时停止。请使用可信仓库，Git 自身的 hooks 仍会运行。上述确认只约束 tboard，不会拦截外部 Git 命令。工作目录和历史快照保留在 `BOARD_STATE` 下的 `worktrees/` 和 `projects.db`，不会自动清理。

请使用虚构数据编写示例。请勿在仓库、Issue 或截图中包含真实任务正文、会话链接、设备标识、内部域名、凭据或 Relay 数据库。
