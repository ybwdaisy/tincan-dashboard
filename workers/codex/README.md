# Codex 接单器

这个可选组件独立运行，使用已部署的 [Agent Tincan](https://github.com/mvanhorn/agent-tincan) 和已登录的 Codex CLI。无需运行看板。以下命令从仓库根目录执行。

## 普通接单

准备 Python 3.9+，将 `tincan` 和 `codex` 加入 PATH。也可用 `TINCAN_BIN` 和 `CODEX_BIN` 指定可信可执行文件的绝对路径。先为专门的接收身份完成 Tincan 入网，确认该身份没有其他监听器抢单。

```sh
export TINCAN_CONFIG="/absolute/path/to/your-agent.json"
"${TINCAN_BIN:-tincan}" agents
"${TINCAN_BIN:-tincan}" listen --per-request --max-workers 1 \
  --exec 'python3 workers/codex/codex-worker.py'
```

监听器会实际接单并使用接收方的模型额度。访客请求被拒绝。普通请求使用临时目录和只读 Codex，关闭 shell、浏览器和插件，单次超时 110 秒。发送方可按 [派单 Skill](../../skills/tincan-dispatch/SKILL.md) 操作。不要把身份文件放进仓库。

## 可选的桌面投递

默认关闭。仅在 macOS 接收端明确授权后，于启动监听器前设置 `TINCAN_DESKTOP_SENDERS` 为逗号分隔的可信发送方名称，例如 `export TINCAN_DESKTOP_SENDERS=reviewer`。被授权者可以向本机符合条件的项目会话投递任务，并收到对应轮次的答复。桌面会话沿用自身权限和审批，可能允许写入。需要更长运行时间时可为上述监听命令添加 `--timeout 24h`，监听器默认上限可能早于桌面回执。

- 需要支持 `codex queue --thread … --message …` 的 CLI，以及可识别 `codex://threads/` 的桌面应用。
- [agy_desktop.py](agy_desktop.py) 读取 `CODEX_HOME`（默认 `~/.codex`）下的 `state_5.sqlite` 与 `sessions/` 来核查会话和回执。它依赖特定的内部数据结构，客户端升级后需复查。未归属项目、已归档或不能确认的会话无法接单。
- 每个请求在身份配置同目录的 `desktop-deliveries.sqlite` 登记一次，目录需可写。重复领取会继续读取原回执。若登记后排队失败，先核实原会话，再决定如何处理。
- 不要把本项目中的示例覆盖到已有接单服务。仅安装 Skill 不会启用桌面授权。

## 离线验证

```sh
python3 -m unittest discover -s tests -v
```

测试使用临时数据库、合成事件和模拟命令，不需要登录，也不会发单。
