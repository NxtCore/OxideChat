# Word evaluation files

Twelve made-up Word documents with 26 tasks for the Word add-in (HEN-149). No text comes from a customer.

- `files/`: the documents
- `tasks.json`: the tasks and what a correct result looks like
- `files.ts`: the source of both. Change it, then run `bun install && bun run build`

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

The baseline for local models is **Qwen3.8-27B** in the `UD-Q4_K_M` build (about 17 GB, Apache 2.0). Keep the build, the context size and the sampling settings the same between runs.
