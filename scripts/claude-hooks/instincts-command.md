---
description: List the HiveMem instincts (standing working rules) and retire, restore or reword one
argument-hint: "[on|off|retired|all]"
---
Show the user's HiveMem instincts and let them adjust one.

1. Call the HiveMem MCP tool `instincts`. Pass `status: "on"`, unless the arguments
   below name one of `on`, `off`, `retired` or `all`; then pass that one.
   Arguments: $ARGUMENTS
2. If the `instincts` or `instinct_update` tool is not available, say in one line that the
   HiveMem instinct tools are not available in this session, and stop.
3. Show the result as a short numbered list, grouped by `project_label`, with the global
   rules (`scope_kind: global`) first. One line per rule: its action, then its trigger, then
   its strength, how many times it was stated (`support_rows`) and doubted (`doubt_rows`).
   Mark rules that are off or retired. If the list is empty, say so and stop.
4. Ask the user whether to retire, restore or reword one of the listed rules, or to leave
   everything as it is. Use the question dialog (AskUserQuestion) if it is available;
   otherwise ask in one short line and wait for the answer.
5. Carry out only what the user chose, with `instinct_update`:
   - retire: `id`, `decision: "retire"`
   - restore: `id`, `decision: "restore"`
   - reword: `id`, `decision: "edit"` and the new `trigger`, `action`, `why` or `scope_kind`
     (`project` or `global`) the user gave; ask for the new wording if they did not give it.
   Then show the updated rule in one line.
6. Change nothing without the user's explicit choice. Never retire, restore or edit a rule
   on your own judgement.
