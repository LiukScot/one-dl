//! The finished downloads whose files a cleanup deleted. `db::finish` writes an
//! entry, which shows once the download leaves the list.

use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::routing::get;
use axum::{Json, Router};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};

use crate::api::{ApiError, Result};
use crate::queue::Queue;

/// How many entries one request returns: about four screens of a phone.
const PAGE: usize = 50;

pub fn router() -> Router<Queue> {
    Router::new()
        .route("/api/history", get(list).delete(clear))
        .route("/api/history/{id}", axum::routing::delete(remove))
}

#[derive(Debug, Serialize, PartialEq)]
struct Entry {
    id: i64,
    url: String,
    site: String,
    title: Option<String>,
    kind: Option<String>,
    /// Bytes of all its files.
    size: i64,
    finished_at: i64,
}

#[derive(Debug, Serialize, PartialEq)]
struct Page {
    entries: Vec<Entry>,
    /// Older entries follow the last one.
    more: bool,
}

/// Writes a finished download, unless it is incognito. A torrent that
/// finishes a second time keeps its first entry.
pub fn record(conn: &Connection, download_id: &str) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO history (download_id, url, site, title, kind, size, finished_at)
         SELECT id, url, site, title, kind, coalesce(total, 0), finished_at
         FROM downloads WHERE id = ?1 AND NOT incognito
         ON CONFLICT (download_id) DO NOTHING",
        [download_id],
    )?;
    Ok(())
}

/// Deletes the entry of a download the user removes.
pub fn forget(conn: &Connection, download_id: &str) -> rusqlite::Result<()> {
    conn.execute("DELETE FROM history WHERE download_id = ?1", [download_id])?;
    Ok(())
}

/// The newest entries older than the entry `before`, of downloads no longer in
/// the list, whose title, site and link contain every word of `search`.
fn page(conn: &Connection, search: &str, before: Option<i64>) -> rusqlite::Result<Page> {
    let words: Vec<String> = search
        .split_whitespace()
        .map(|word| {
            let literal = word
                .replace('\\', r"\\")
                .replace('%', r"\%")
                .replace('_', r"\_");
            format!("%{literal}%")
        })
        .collect();
    let words = serde_json::to_string(&words).expect("strings"); // reason: a list of strings is always JSON
    let mut entries: Vec<Entry> = conn
        .prepare(
            r"SELECT h.id, h.url, h.site, h.title, h.kind, h.size, h.finished_at
              FROM history h
              WHERE h.id < ?1
                AND NOT EXISTS (SELECT 1 FROM downloads d WHERE d.id = h.download_id)
                AND NOT EXISTS (
                  SELECT 1 FROM json_each(?2) word
                  WHERE coalesce(h.title, '') || ' ' || h.site || ' ' || h.url NOT LIKE word.value ESCAPE '\')
              ORDER BY h.id DESC LIMIT ?3",
        )?
        .query_map(
            params![
                before.unwrap_or(i64::MAX),
                words,
                PAGE as i64 + 1
            ],
            |row| {
                Ok(Entry {
                    id: row.get(0)?,
                    url: row.get(1)?,
                    site: row.get(2)?,
                    title: row.get(3)?,
                    kind: row.get(4)?,
                    size: row.get(5)?,
                    finished_at: row.get(6)?,
                })
            },
        )?
        .collect::<rusqlite::Result<_>>()?;
    let more = entries.len() > PAGE;
    entries.truncate(PAGE);
    Ok(Page { entries, more })
}

#[derive(Deserialize)]
struct Search {
    #[serde(default)]
    search: String,
    before: Option<i64>,
}

async fn list(State(queue): State<Queue>, Query(query): Query<Search>) -> Result<Json<Page>> {
    Ok(Json(page(&queue.db(), &query.search, query.before)?))
}

async fn clear(State(queue): State<Queue>) -> Result<StatusCode> {
    // The entries of downloads in the list stay: the user does not see them.
    queue.db().execute(
        "DELETE FROM history WHERE download_id NOT IN (SELECT id FROM downloads)",
        [],
    )?;
    Ok(StatusCode::NO_CONTENT)
}

async fn remove(State(queue): State<Queue>, Path(id): Path<i64>) -> Result<StatusCode> {
    let removed = queue
        .db()
        .execute("DELETE FROM history WHERE id = ?1", [id])?;
    if removed == 0 {
        return Err(ApiError::new(
            StatusCode::NOT_FOUND,
            "This entry is no longer in the history.",
        ));
    }
    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{self, File};

    fn memory() -> Connection {
        let conn = Connection::open_in_memory().expect("db");
        db::tests::migrate_for_tests(&conn);
        conn
    }

    fn finish(conn: &mut Connection, id: &str, title: &str) {
        db::insert(
            conn,
            id,
            &format!("https://ex.ample/{id}"),
            "ex.ample",
            "yt-dlp",
        )
        .expect("insert");
        let files = [File {
            path: format!("{id}.mp4"),
            size: 7,
        }];
        db::finish(conn, id, &files, Some(title)).expect("finish");
    }

    /// A download whose files a cleanup deleted.
    fn past(conn: &mut Connection, id: &str, title: &str) {
        finish(conn, id, title);
        db::delete(conn, id).expect("delete");
    }

    fn titles(page: &Page) -> Vec<&str> {
        page.entries
            .iter()
            .filter_map(|entry| entry.title.as_deref())
            .collect()
    }

    #[test]
    fn an_entry_takes_the_place_of_its_download() {
        let mut conn = memory();
        finish(&mut conn, "a", "Lake");
        let entries = |conn: &Connection| page(conn, "", None).expect("page").entries;
        assert_eq!(entries(&conn), [], "still in the list");
        db::delete(&conn, "a").expect("delete");
        let left = entries(&conn).remove(0);
        assert_eq!((left.title.as_deref(), left.size), (Some("Lake"), 7));
    }

    #[test]
    fn an_incognito_or_failed_download_leaves_no_entry() {
        let mut conn = memory();
        db::insert(&conn, "a", "https://a", "a", "yt-dlp").expect("insert");
        db::set_incognito(&conn, "a").expect("incognito");
        db::finish(&mut conn, "a", &[], Some("Secret")).expect("finish");
        db::insert(&conn, "b", "https://b", "b", "yt-dlp").expect("insert");
        db::fail(&conn, "b", "other", "no", None).expect("fail");
        for id in ["a", "b"] {
            db::delete(&conn, id).expect("delete");
        }
        assert_eq!(page(&conn, "", None).expect("page").entries, []);
    }

    #[test]
    fn finishing_twice_writes_one_entry() {
        let mut conn = memory();
        finish(&mut conn, "a", "Lake");
        db::finish(&mut conn, "a", &[], None).expect("finish");
        db::delete(&conn, "a").expect("delete");
        assert_eq!(page(&conn, "", None).expect("page").entries.len(), 1);
    }

    #[test]
    fn the_search_takes_its_text_literally() {
        let mut conn = memory();
        past(&mut conn, "a", "100% Lake");
        past(&mut conn, "b", "Mountain");
        let find = |text: &str| page(&conn, text, None).expect("page");
        assert_eq!(titles(&find("lake")), ["100% Lake"]);
        assert_eq!(titles(&find(" ample/b ")), ["Mountain"]);
        assert_eq!(titles(&find("ex.ample  MOUNT")), ["Mountain"]);
        assert_eq!(find("lake mountain").entries, []);
        assert_eq!(titles(&find("%")), ["100% Lake"]);
        assert_eq!(find("_").entries, []);
    }

    #[test]
    fn older_entries_come_a_page_at_a_time() {
        let mut conn = memory();
        for n in 0..=PAGE {
            past(&mut conn, &n.to_string(), &format!("n{n}"));
        }
        let first = page(&conn, "", None).expect("page");
        assert_eq!((first.entries.len(), first.more), (PAGE, true));
        assert_eq!(first.entries[0].title.as_deref(), Some("n50"));
        let rest = page(&conn, "", first.entries.last().map(|e| e.id)).expect("page");
        assert_eq!((titles(&rest), rest.more), (vec!["n0"], false));
    }
}
