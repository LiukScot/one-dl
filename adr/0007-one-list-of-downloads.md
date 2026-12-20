# 0007: One list of downloads

- Status: accepted
- Date: 2026-12-20

## Context

Finished downloads showed twice: in the queue while the server had their files,
and on a History page always. The only entries the History page added were those
whose files were gone. It protects against losing the link of a file that a
cleanup job deletes from the download folder.

## Decision

The Downloads page has one list without section titles: running and paused,
queued, ready, then the finished downloads without files, in gray. Failed
downloads keep their own section above. The History page is gone.

The table `history` stays. `GET /api/history` returns only entries whose
download left the list. An entry is written when a download finishes, so a
cleanup needs no extra step.

The trash button of a ready download deletes its files, its row and its entry
in `history`. A cleanup deletes the files and leaves the entry.

## Consequences

- The Downloads page makes one more request when it opens, and one when a
  finished download leaves the list.
- A download the user deletes cannot be downloaded again from the list.
- Entries without files come after all those with files, also when a file was
  deleted from the folder by hand soon after it finished. "Show more" can then
  add rows only at the end.

## Alternatives rejected

- **A page of its own**, as before: it repeated the list of ready downloads.
- **A title for each day**: it brings back the titles the list is better
  without.
- **Filters for files on the server and deleted ones**: one more control for a
  short list.
- **Keeping the link after the trash button**: the row would stay in the list
  the user removed it from.
