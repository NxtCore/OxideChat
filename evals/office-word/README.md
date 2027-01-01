# Word evaluation files

Twelve made-up Word documents with 26 tasks for the Word add-in (HEN-149). No text comes from a customer.

- `files/`: the documents
- `tasks.json`: the tasks and what a correct result looks like
- `files.ts`: the source of both. Change it, then run `bun install && bun run build`
- `check.ts`: checks the documents saved after a task

The build stops when a task expects to change text that is not in its document, or that appears more than once without naming the section.

## How a task says what is correct

| Field | Meaning |
| --- | --- |
| `answer` | Facts the reply must contain |
| `changes` | Exact replacements. Every other word must stay the same |
| `never` | Text that must not appear in the reply or the document |
| `review` | Checked by a person, because the wording may vary |
| `select` | Text to select in Word before sending the prompt |
| `step` | The step of the plan that needs this task to work |

## Running

Open a fresh copy of the document for every run, and run each task at least three times. Count a refused edit separately from an edit that damaged the document.

Save the document under the ID of its task, with anything you like behind it, and check all of them at once:

```bash
bun run check ~/runs/edit-item-nano-1.docx ~/runs/edit-item-nano-2.docx
```

For each file it reports:

- a word that changed without being tracked, or that the task did not ask for
- formatting, links, styles or list levels that are different after rejecting the changes
- new words that look different from the text around them
- text from `never` that is still in the document

It then lists every tracked change, and what a person still has to look at. It does not check the model's reply. Changes other people already made in the document are not counted as changes.

The baseline for local models is **Qwen3.8-27B** in the `UD-Q4_K_M` build (about 17 GB, Apache 2.0). Keep the build, the context size and the sampling settings the same between runs.
