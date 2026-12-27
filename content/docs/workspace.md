# Work in one project
Limit an agent to a project, and review every change it makes.

An agent limited to a project gets only workspace tools. It cannot see other files, open windows or change the desktop.

## Set it up

- **With sign-in:** open the project first. When the agent asks to connect, keep **Limit access to** that project selected.
- **With a code:** open the **⋯** menu of the project in Projects and choose **Pair workspace agent**.

## Reading

`workspace.list_files`, `workspace.search`, `workspace.read_file` and `workspace.read_pdf` work inside the project's folders. Long texts come in parts, with the place to continue from. The same files are available as MCP resources:

```text
phygineer://workspace/<id>
phygineer://workspace/<id>/file/<path>
```

## Changing files

Nothing is written before you approve it.

- `workspace.propose_changes` sends up to 100 changes and returns at once. The agent checks the result with `workspace.get_proposal`.
- `workspace.write_file` changes one file and waits for your answer.

Give the `rev` from `workspace.read_file` with a change. If the file was edited in the meantime, the change is reported as a conflict instead of overwriting it.
