# User guide — VizShift for migration teams

This guide is for the team running the actual Qlik → Power BI
migration: BI analysts, conversion engineers, and project leads. If you're
trying to install VizShift, see [`/INSTALL.md`](../INSTALL.md) instead.

## Sign in

Browse to `https://vizshift.<your-domain>`.

On an **enterprise (`DB_PROVIDER=mssql`)** install, sign in with the account
your admin provisioned. On a **local/sqlite** install (the default) there is
no sign-in — the app opens straight in and the role tiers below are not
enforced.

Three role tiers exist:

| Role     | What you can do                                                          |
| -------- | ------------------------------------------------------------------------ |
| Viewer   | Browse jobs, dashboards, and reports                                     |
| Analyst  | All viewer + upload files, run conversions, manage data sources          |
| Admin    | All analyst + manage users, force-action stuck jobs, view audit log      |

If a button you expect to see is missing, your account doesn't have that
role — ask an admin.

## Convert your first dashboard

1. Go to **Convert** in the sidebar.
2. Drag a `.qvd`, `.qvw`, or `.qvf` onto the upload zone (or click to browse).
   Multiple files can be queued in one drop — useful for a project's worth of
   QVDs in one shot.
3. Pick a **priority** (Low / Normal / High / Critical). Critical jobs jump
   to the front of the queue; use it sparingly.
4. Hit **Start conversion**. The job appears in the **Conversion Queue**
   immediately with a progress bar.

Behind the scenes the file is parsed, fields are mapped to Power BI types,
DAX is generated for any expressions, and a `.pbix` is assembled. Most QVDs
finish in seconds; large QVF apps can take minutes.

## Read the conversion queue

Each card shows the file, the priority, the status, and (for in-flight or
recent) any badges:

- **Attempt N/M** — how many times this job has been claimed. Resets to 0
  when an admin force-requeues. Hits the M ceiling → terminal-failed.
- **Stalled** — the worker hasn't checked in for longer than the cluster's
  `STALE_MS`. The reaper will requeue or fail it shortly.
- **terminal_reason** badge — only on terminal-failed jobs. Tells you *why*:
  `error` (input problem), `crashed` (worker died), `exhausted` (out of
  retries), `cancelled` (an admin stopped it).

Click any card to open the full job detail: source/target field mappings,
DAX translation report, validation findings, and download the output.

## Re-running a failed job

If a job failed because of a transient issue (e.g. a worker OOMed and was
reaped), an admin can **Force Requeue** it from the card's dropdown — this
resets the retry counter and pushes it back into the queue immediately.

If it failed because of a real problem with the source file (e.g.
unparseable header), fix the file and upload it as a new job.

## Validate before you deploy

VizShift generates a **conversion report** for every successful job:

- Field-level mapping (Qlik type → Power BI type, including any data type
  caveats)
- DAX translations for every Qlik expression, with a confidence score
- Warnings for constructs that don't translate cleanly (Qlik Set Analysis
  edge cases, NPrinting macros, etc.)

Open the report from the job detail page. **Don't deploy a PBIX without
reading the report.** A confidence < 0.7 on any expression means a human
should review the DAX before publishing.

## Bulk migration (the "10,000 dashboards" workflow)

For large migrations, drive everything from **Projects**:

1. **Create a project** — give it a name, owner, target deadline, business
   unit.
2. **Bulk upload** — drag a folder onto the project; VizShift creates one
   job per file and tags them all with the project ID.
3. **Track progress** in the **Migration Command Center** — the 7-stage
   workflow (Discovery → Adoption) shows where the project sits.
4. **Use the Adoption Dashboard** post-migration to confirm users actually
   opened the new Power BI reports — the migration isn't done until people
   are using the output.

## Tips that save hours

- **Tag everything.** Projects, data sources, and dashboards all support
  tags. Use them — filtering 4,000 jobs by `tag:cardiology` is the only way
  to keep your sanity.
- **Favorite the queue page.** It auto-refreshes; leave it open in a tab.
- **Demo mode toggle (top right) shows synthetic data** — useful for
  training new team members without exposing real PHI.
- **Use the AI Migration Advisor before starting a project.** It looks at
  the source dashboards and predicts complexity, surfacing the 10% of
  expressions that will need manual rewrite — those are the ones worth
  scoping into the project plan.
- **Don't paste large DAX into the chat.** The AI Assistant has a context
  budget; for long expressions use the dedicated DAX translator under
  **Conversions → Translate Expression**.

## Getting help

- **Page-level help** — every major page has a `?` icon in the header that
  opens contextual docs.
- **Stuck job** — admin can force-requeue or force-fail; if neither works,
  ask the platform team to check [troubleshooting.md](./troubleshooting.md).
- **Wrong output** — open the conversion report first, then the source QVD.
  90% of "wrong output" reports are actually expected behavior the user
  hasn't seen documented in the report yet.
- **Bugs** — file against the VizShift product team with: the job ID, the
  source file (if shareable), and the conversion report.
