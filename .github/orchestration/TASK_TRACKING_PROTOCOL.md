# Task tracking protocol

Repository Task Standard v1.0.0. An index for human-coordinated work; not an execution engine. Project-specific instructions, scope locks, baselines, safety holds and independent review requirements remain in force. When sources disagree, record the conflict rather than changing authority. Staging branches and open PRs do not publish instructions.

## Record format

```json
{
  "project": "owner/repository",
  "task_id": "stable-task-id",
  "owner": null,
  "controller": null,
  "worker": null,
  "status": "UNVERIFIED",
  "dependencies": [],
  "candidate_commit": null,
  "last_validated_commit": null,
  "accepted_commit": null,
  "validation_evidence": [],
  "blockers": [],
  "next_action": "Reconcile against the project controller.",
  "last_verified_update": null,
  "record_url": null
}
```

Use a stable task ID, exact full Git commit IDs or null, exact task IDs in dependency lists, and UTC ISO 8601 for verified updates. Use links and concise facts; never add secrets, personal details or raw sensitive artifacts. Statuses: UNVERIFIED, READY, ACTIVE, BLOCKED, VALIDATING, FAILED, ACCEPTED. A source delivery is not validation; validation is not acceptance. Only the authorized controller records acceptance after required evidence and approvals. Record the last validated revision separately from the accepted revision; do not imply that a validation applies to a different candidate.

## Update rules

Before work, read the governing controller/assignment and the latest merged ledger. Verify task scope, ownership, exact inputs, dependencies and gate state. Schedule out of order only when dependencies, ownership and authority permit. At meaningful transitions and handoffs, record status, exact revisions, method/results, blockers and next authorized action. Workers post task-scoped receipts to the existing issue or handoff channel; the controller updates the shared index or assigns a single writer. Re-read the latest revision immediately before updating, reconcile conflicts, and use the repository's normal review route. No blind full-file overwrite or force push. Do not replace existing task, issue, evidence, release or deployment authorities. Do not activate orchestration, runners, credentials, publication, automation, or integrations.
