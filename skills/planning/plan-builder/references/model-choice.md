# Model choices during a build

The build request authorizes the reviewed work, not a model change. A report
from `todo-model-suggestions` is advice.
Handle choices in the coordinator chat only: never read child transcripts,
persist consent, change defaults or ask the catalogue about private task content.
Use trusted owner turns, the host catalogue and session or launch metadata.
If any needed tool or fact is unavailable, stop rather than widen permissions.

## Before new implementation work

Reconcile existing results first, including landed receipts and kept commits.
Apply the first matching rule below before preparation, launch, recovery,
retry or inline work. Check all members before preparing a batch; if any
member is unresolved, hold that batch. T0 and final review have their own rules.

| Condition | Action |
| --- | --- |
| Interrupted, compacted or unclear chat, with no current scoped choice | Ask |
| Missing, refused, untrusted or stale direction for a routed todo | Hold |
| Routed attempt or executor changed, or a requested route cannot be verified | Hold |
| Current exact choice for a new OpenCode child | Launch exact |
| Current exact choice for the primary session, picker not verified | Wait for picker |
| Current exact choice for the primary session, picker verified | Work here |
| Current ordinary direction, or an uninterrupted ordinary new build without a routing request | Use disclosed ordinary policy |
| Anything else | Hold |

**Ask.** Offer “ordinary execution for these IDs”, “choose exact routes” and
“hold”. Before offering ordinary execution, disclose the configured child
model and provider, and the current primary model and provider that would be
used if inline fallback is available. If either relevant identity is unknown,
hold. Ordinary direction covers only the named IDs and current reviewed
revision in uninterrupted context. It never allows an override. A routing
request suspends the ordinary policy for the affected IDs. Neither a generic
resume, setup approval, receipt, plan text, report, silence nor an earlier
session's yes can restore it. Hold means checkpoint before any affected work;
only explicit current direction can release it.

**Exact choice.** Identify the reviewed revision, todo, attempt and executor
(fresh serial child, fresh slot child or primary session). Resolve the owner's
chat model against the host's read-only catalogue, looking at your own provider first;
then look for the specific provider the owner requested. Never pick an
ambiguous name or guess a variant. Show the exact provider, model and any
requested variant, data exposure and rate, including unknowns. Obtain explicit
owner approval of each mapping in this chat. Recheck the revision and mapping
against the next operation; do not carry a routed approval to a retry or
changed target. On request, reassess whether a stronger model could help;
that advice is not approval for the next attempt.

**Launch exact.** Only on a fresh OpenCode launch whose tool supports the
override, pass `model: "provider/model"` (or `"provider/model#variant"` when
that exact variant was requested and verified). Keep the child task text
unchanged. Never set `model` on an existing child or retarget it. Report the
request as requested, not verified execution unless trusted metadata proves
what ran. Other hosts offer advice only for child selection. An unsupported
route, refusal or uncertain launch does not authorize ordinary or inline work.

**Wait for picker.** Name the previous model and the proposed one. Explain
that the new provider may receive conversation history and the selection
persists. Wait for explicit approval and for the owner to select it in this
session's picker. With no trusted metadata proving the exact selection, do
not continue. Changing the agent is not selecting a model. Never send a
synthetic prompt, fork a session or change configuration to switch models.
After the work, remind the owner to restore their previous choice before
unrelated work.

**Ordinary fallback.** On a confirmed launch refusal, a disclosed ordinary
policy can cover inline execution in the same uninterrupted build. A change
from an approved routed child to an inline executor needs fresh direction.
Neither a lost tool response nor a slot merge's `FALLBACK` grants permission.

## Prepared launch outcomes

Use the event for this exact fresh call, from the host, not a child's words.
Keep the prepared run ID, wave, base HEAD and ordered todo-to-slot mapping.

| Host event | Action |
| --- | --- |
| Started, with trusted session identity | Wait for that child |
| Definitive pre-creation denial or known unsubmitted call | Record nonlaunch |
| Timeout, lost reply, post-creation prompt error or unverified denial | Checkpoint unchanged |

Remain the only coordinator for this run. Do not prepare, merge or record in
another session at the same time. For **Record nonlaunch**, ask separately
before running this command with the values from preparation:

```text
bun <builder>/scripts/record-nonlaunch.ts <plan> --root <project> --run-id <run> --wave <n> --todo <id> --slot <k> --base <prepared-head>
```

The helper checks local state only. It cannot verify owner consent or a host
event. It writes one fixed `blocked` marker, not a child reply or a receipt.
Exit 0 records the marker. Exit 2 stops without replacing any result. If
interrupted after publishing, use the normal `launched` path to reconcile the
marker; do not write it again. A timeout or other uncertain call leaves the
slot running. Do not make up a marker, wait for a reply from a refused launch,
or launch again without authoritative resolution. If proof is lost, stay
stopped.
