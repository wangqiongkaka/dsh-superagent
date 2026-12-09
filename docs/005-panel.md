# 005 Panel

Open **Superagent** in the DeepSeek Harness Web sidebar to supervise the agent. The panel prioritizes work that needs a person, then system health and history. This document builds on [000 Philosophy](000-philosophy.md) through [004 Prompts](004-prompts.md).

## Three questions

Opening the panel answers three questions, in this order:

1. Does anything need me now?
2. Is the system healthy and doing the right things?
3. What is the history of one piece of work, from Trigger through Eval to Ticket?

## Tabs

面板顶部提供“重建主会话”。确认后，仅在主会话空闲时创建全新主会话，并恢复当前规则、工单摘要与未决定的评估；运行中会提示当前轮次结束后重试。旧会话及工单记录保留，旧会话不能继续派工，执行器继续运行。旧聊天历史不复制，此前已超时的评估仍需手动“重新评估”。重建失败时继续使用原主会话。

The tabs follow the workflow: **Overview**, **Source**, **Trigger**, **Eval**, **Execution**, and **Settings**. Until repository and account setup succeeds, Overview shows what is missing and links to the relevant setting.

| Tab | Shows |
| --- | --- |
| Overview | Tickets needing action, system problems, activity counts for the last 24 hours, and Executor load. Each block links to its detailed page |
| Source | Source state, setup problems and non-zero counts. Filtered Triggers and dropped messages cover the same 24-hour window as Overview |
| Trigger | Threads filtered by Subscribed, Evaluating, New Triggers in 24 h, or All Threads. Each Thread shows its Triggers newest first, Decisions and Subscriptions |
| Eval | Decisions with their reason and matched rules |
| Execution | Executor state, Pause processing, and Tickets filtered by Open, Pending, Working, Waiting for a Trigger or Ended. Ticket details show actions, authorization, waiting Inputs, Subscriptions and Assignments |
| Settings | Sources, Eval, Execution, Prompts and Deployment. Each group includes its save history |

### Reading individual records

A dropped message links to its Ticket, or to its Thread when it has no Ticket. The Source page explains whether its conversation disappeared or the Source stopped listening to it.

A human follow-up still owned by an Executor is marked **Delivered to Ticket**, without an Eval. The Thread also shows hand-back reasons and context-only Subscriptions. **Evaluate again** can send that follow-up to Eval, or retry a Trigger with no effective judgement: one filtered by its Source, an unavailable Eval, or a delivered message with neither a non-stop Decision nor an Executor acknowledgement.

**Delete** on a Trigger or Eval list row hides a Thread or Decision that needs neither showing nor further work, after confirmation. Deleting a Thread also hides its Decisions, empties its queue and ends its running Eval. Deleting a Decision takes its Triggers out of the queue. Afterwards neither Eval nor the main Session decides the deleted Triggers, and the overview stops listing them. The records stay stored for deduplication and audit, and search still finds them. A Thread or Decision whose Ticket is open cannot be deleted; stop the Ticket on the Execution page first. A Decision whose Triggers are being evaluated cannot be deleted either. A new message lists a deleted Thread again, and **Evaluate again** sends a deleted Trigger to Eval again.

Ticket rows and details show a Harness badge naming which Executor Harness runs the Ticket (and each historical Assignment). Ticket details show the originating Trigger, Decision and reason, scope and Policy version. Assignments and secondary details are folded below the immediate actions. **Retry** is available for failed Input delivery or a Ticket waiting for a person after a blocked or failed Report, and lets the operator keep the current Harness or pick another available Harness (showing live busyness) to dispatch the new Assignment in a fresh Session on the same workspace. Ended Tickets show outcomes such as **Pull request merged** or **Stopped by a person**.

## Settings groups

- **Sources:** one card per Source with its switch, fields and verified account facts. GitHub also offers receive-all switches for new Issues, pull requests, comments and default-branch CI. Polling and read limits are under Advanced.
- **Eval:** the Policy version and rules, followed by **On each Source** and the Eval settings. Each Source tab contains its allowed list, membership sync, admission table and bot list. Sync runs at startup and on **Sync now**. The admission table distinguishes receiving scope, sender membership and whether the message addresses the agent. Eval settings select the accept mode, timeout and assessment model; changing and saving the assessment model updates the current main Session for its next turn without changing the global DSH default, while later manual switches in the main Session are preserved.
  模型字段上方的提示显示当前表单配置的模型与推理强度，名称与下方选项一致；只有未单独配置、选择继承时才展示 DSH 默认模型。目录加载失败时仍保留配置值的展示。
- **Execution:** worker Harness multi-select (DSH and the external Harnesses the Harness Provider offers, with live busy/queued/rate-limited badges when active), concurrency, directory root, prepare command and blocked commands. At least one Harness stays selected; selecting multiple Harnesses dispatches new Tickets randomly with higher weight on less busy Harnesses, while existing Tickets keep their Harness and the main Session stays on DSH. When multiple Harnesses are selected, the Executor model section provides sub-tabs for each selected Harness: DSH retains its native model fields, and external workers offer model, supported reasoning effort and fast mode from the Harness Provider catalog, saved separately for each Harness and applied only to new Sessions. Switching models clears an incompatible reasoning choice. Clicking an available variable inserts it into the prepare command.
- **Prompts:** **Edit** changes team sections, built-in parts and skills. **Full prompt** shows the assembled text and compares it with saved text or defaults. **History** lists versions. Edited built-in parts are marked changed and can be reset; templates list their required placeholders.

  An upgrade that changes an overridden default marks it **Default updated** (默认内容已更新). The panel compares the old and new defaults above the team's text. If the old default was not recorded, it compares the team's text with the new default instead. Choose **Keep my text** or **Use the new default**. Overrides for removed parts are listed below the tab bar and dropped on the next save.
- **Deployment:** startup problems with **Check again**, the state directory and machine limits. Saved limits apply without restart. The DeepSeek Harness Plugin Manager exposes the same page.

## Search

The header search finds Triggers by text, id, Feishu message id or a stored link, such as a GitHub comment URL. A Feishu link missing from the original message becomes searchable only after the host reads it during the current process lifetime.

Search also finds Threads by references such as `#12` or a GitHub URL, and Tickets by title or a matching Thread.

## Principles

1. **Focus on what matters.** Every element answers one of the three questions, or it is removed. A number appears only when it changes what the supervisor does.
2. **Precise definitions.** Categories have checkable definitions, are mutually exclusive and cover every case, as the Ticket stages do. A label says whom a row waits for and what it needs, not an internal status code.
3. **One place per concept.** Source state belongs in Source; Threads and Triggers in Trigger; Decisions in Eval; Tickets in Execution. Settings are grouped by the concept they configure. Overview summarizes these pages and links to them instead of becoming another detailed view.
4. **Domain structure.** The panel uses the domain terms. Internal identifiers appear only in folded details, and names replace identifiers where they can be resolved.
5. **Honest state.** A count equals the length of the list it links to, and no state contradicts another fact.
6. **Quiet by default.** Healthy states take no extra space. Problems must be actionable; a one-off network error is not enough. Rows needing a person offer their action directly. Keep page explanations to one sentence and put further detail in the (?) tooltip. Destructive actions require confirmation.
7. **Consistent controls.** Use DeepSeek Harness design tokens and control behavior. The same information should look the same throughout the panel. Each settings block has one save bar, visible only while changes exist, a save runs or a save fails.
