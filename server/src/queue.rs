//! Runs the queue: starts queued downloads up to the parallel limit, runs
//! yt-dlp or gallery-dl for each, and moves finished files to the download
//! folder.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use rusqlite::Connection;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, BufReader};
use tokio::sync::Notify;
use tokio::task::JoinSet;
use tokio_util::sync::CancellationToken;

use crate::choices::{Choices, Media, Tags};
use crate::db::{self, Download, File};
use crate::engine::{self, Failure};
use crate::history;
use crate::routing::Engine;
use crate::tools::Tools;
use crate::torrents::{store, Torrents};

/// The most stderr kept from one run, to find the error line and to show it.
const STDERR_LIMIT: usize = 64 * 1024;
/// How often a running download writes its progress to the database.
const PROGRESS_INTERVAL: Duration = Duration::from_secs(1);
/// How often finished downloads are checked for files deleted by someone else.
/// Such a cleanup runs daily at most, so an hour later is soon enough.
const MISSING_INTERVAL: Duration = Duration::from_secs(60 * 60);
/// With less free space than this the disk counts as full. A program that runs
/// out of space leaves almost none; no video fits in this.
#[cfg(unix)]
const FULL_DISK: u64 = 16 * 1024 * 1024;
/// yt-dlp writes the thumbnail under this name; it is not a downloaded file.
const THUMBNAIL_STEM: &str = "one-dl-thumbnail";

#[derive(Debug, Clone)]
pub struct Config {
    /// Database, cookie files, thumbnails and unfinished downloads.
    pub data_dir: PathBuf,
    /// Where finished files go.
    pub downloads_dir: PathBuf,
    pub yt_dlp: PathBuf,
    pub gallery_dl: PathBuf,
    /// The Python that has pip, which installs updates of the two programs.
    pub python: PathBuf,
    /// Downloads that run at the same time, until Settings says otherwise.
    pub parallel: u32,
    /// The network interface of the VPN, which torrents then never leave.
    pub vpn_interface: Option<String>,
    /// Where other people's torrent programs connect.
    pub torrent_port: u16,
}

impl Config {
    pub fn work_dir(&self, id: &str) -> PathBuf {
        self.data_dir.join("work").join(id)
    }

    pub fn thumbnail(&self, id: &str) -> PathBuf {
        self.data_dir.join("thumbnails").join(format!("{id}.jpg"))
    }

    fn cookie_path(&self, id: &str) -> PathBuf {
        self.data_dir.join("work").join(format!("{id}.cookies"))
    }

    /// Deletes the cookie files of runs a killed server could not finish.
    /// Returns how many it deleted.
    pub fn remove_leftover_cookies(&self) -> std::io::Result<usize> {
        let mut removed = 0;
        for entry in std::fs::read_dir(self.data_dir.join("work"))? {
            let path = entry?.path();
            if path.is_file() && path.extension().is_some_and(|ext| ext == "cookies") {
                std::fs::remove_file(&path)?;
                removed += 1;
            }
        }
        Ok(removed)
    }

    pub fn program(&self, engine: Engine) -> &Path {
        match engine {
            Engine::YtDlp => &self.yt_dlp,
            Engine::GalleryDl => &self.gallery_dl,
        }
    }
}

/// The cookies one program reads, deleted when this value goes away.
pub struct CookieFile {
    path: PathBuf,
    /// The stored lines it was made from, to hide their values in a log: the
    /// user can change the stored ones while the program runs.
    lines: String,
}

impl CookieFile {
    pub fn path(&self) -> &Path {
        &self.path
    }
}

impl Drop for CookieFile {
    fn drop(&mut self) {
        match std::fs::remove_file(&self.path) {
            Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
                tracing::error!(%error, "[developer] Could not delete a cookie file");
            }
            _ => {}
        }
    }
}

/// Why a download failed, for the user.
struct Failed {
    kind: Failure,
    message: String,
    /// What the program wrote, without links and cookies.
    log: Option<String>,
}

impl Failed {
    fn new(kind: Failure, message: impl Into<String>) -> Self {
        Failed {
            kind,
            message: message.into(),
            log: None,
        }
    }

    fn other(message: impl Into<String>) -> Self {
        Failed::new(Failure::Other, message)
    }
}

/// Shared by the HTTP handlers and the queue.
#[derive(Clone)]
pub struct Queue {
    pub config: Arc<Config>,
    pub tools: Arc<Tools>,
    pub torrents: Arc<Torrents>,
    db: Arc<Mutex<Connection>>,
    running: Arc<Mutex<HashMap<String, CancellationToken>>>,
    wake: Arc<Notify>,
    /// Held while files move to the download folder, so two runs never pick
    /// the same free name.
    pub(crate) saving: Arc<tokio::sync::Mutex<()>>,
}

impl Queue {
    pub fn new(config: Config, conn: Connection) -> Self {
        let config = Arc::new(config);
        Queue {
            tools: Arc::new(Tools::new(config.clone())),
            torrents: Arc::new(Torrents::new(
                config.vpn_interface.clone(),
                config.torrent_port,
            )),
            config,
            db: Arc::new(Mutex::new(conn)),
            running: Arc::default(),
            wake: Arc::default(),
            saving: Arc::default(),
        }
    }

    /// The database. A panic while holding the lock cannot leave a half-done
    /// write behind (SQLite rolls it back), so a poisoned lock is still usable.
    pub fn db(&self) -> MutexGuard<'_, Connection> {
        self.db
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn running(&self) -> MutexGuard<'_, HashMap<String, CancellationToken>> {
        self.running
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// Asks the queue and the torrents to look for work.
    pub fn wake(&self) {
        self.wake.notify_one();
        self.torrents.wake();
    }

    /// Stops the run of a download, if one is running. The run cleans up
    /// after itself, leaves the status the caller set, and leaves the running
    /// list only once its programs have ended.
    pub fn stop(&self, id: &str) {
        if let Some(token) = self.running().get(id) {
            token.cancel();
        }
    }

    /// How many links download at once.
    pub fn parallel(&self, conn: &Connection) -> rusqlite::Result<u32> {
        Ok(db::parallel(conn)?.unwrap_or(self.config.parallel))
    }

    /// Marks the oldest queued download running, if there is room, and
    /// registers its run under one database lock, so a remove or a pause
    /// cannot slip in between. A download whose previous run is still stopping
    /// waits for it.
    fn start_next(
        &self,
        shutdown: &CancellationToken,
    ) -> rusqlite::Result<Option<(Download, CancellationToken)>> {
        let conn = self.db();
        let parallel = self.parallel(&conn)?;
        let mut running = self.running();
        if running.len() >= parallel as usize {
            return Ok(None);
        }
        let Some(item) = db::next_queued(&conn)? else {
            return Ok(None);
        };
        if running.contains_key(&item.id) {
            return Ok(None);
        }
        db::set_status(&conn, &item.id, "running")?;
        let token = shutdown.child_token();
        running.insert(item.id.clone(), token.clone());
        Ok(Some((item, token)))
    }

    /// Starts queued downloads until `shutdown` is cancelled, then stops the
    /// running ones and waits for them to clean up.
    pub async fn run(self, shutdown: CancellationToken) {
        let mut runs = JoinSet::new();
        // The first tick comes at once, for what was deleted while it was off.
        let mut missing = tokio::time::interval(MISSING_INTERVAL);
        loop {
            loop {
                match self.start_next(&shutdown) {
                    Ok(Some((item, token))) => {
                        let queue = self.clone();
                        runs.spawn(async move { queue.download(item, token).await });
                    }
                    Ok(None) => break,
                    Err(error) => {
                        tracing::error!(%error, "[developer] Could not read the queue");
                        break;
                    }
                }
            }
            tokio::select! {
                _ = shutdown.cancelled() => break,
                _ = self.wake.notified() => {}
                _ = missing.tick() => {
                    if let Err(error) = self.remove_missing().await {
                        tracing::warn!(%error, "[developer] Could not look for downloads whose files are gone");
                    }
                }
                Some(result) = runs.join_next() => {
                    if let Err(error) = result {
                        tracing::error!(%error, "[developer] A download task ended abnormally");
                    }
                }
            }
        }
        while let Some(result) = runs.join_next().await {
            if let Err(error) = result {
                tracing::error!(%error, "[developer] A download task ended abnormally while stopping");
            }
        }
    }

    async fn download(&self, item: Download, token: CancellationToken) {
        let id = item.id.clone();
        let outcome = self.attempt(&item, &token).await;
        self.running().remove(&id);
        let cancelled = token.is_cancelled();
        if cancelled && matches!(db::get(&self.db(), &id), Ok(None)) {
            // Removed while running: the program has stopped, so nothing
            // writes to the work folder any more.
            self.remove_files(&item, false).await;
        }
        let saved = match outcome {
            // Pause keeps the partial files so yt-dlp can resume them.
            _ if cancelled => Ok(()),
            Ok(()) => Ok(()),
            Err(failed) => {
                let kind = failed.kind.as_str();
                tracing::info!(engine = %item.engine, site = %item.site, kind, "[developer] A download failed");
                db::fail(
                    &self.db(),
                    &id,
                    kind,
                    &failed.message,
                    failed.log.as_deref(),
                )
            }
        };
        if let Err(error) = saved {
            tracing::error!(%error, "[developer] Could not save the result of a download");
        }
        self.wake();
    }

    /// Runs the engines for one download. Returns why it failed, if it did.
    async fn attempt(&self, item: &Download, token: &CancellationToken) -> Result<(), Failed> {
        let internal = |error: std::io::Error| {
            let kind = match error.kind() {
                std::io::ErrorKind::StorageFull => Failure::Disk,
                _ => Failure::Other,
            };
            Failed::new(
                kind,
                format!("one-dl could not prepare the download: {error}"),
            )
        };
        let work = self.config.work_dir(&item.id);
        tokio::fs::create_dir_all(&work).await.map_err(internal)?;
        let mut engine = Engine::parse(&item.engine).unwrap_or(Engine::YtDlp);
        let mut choices = item.choices;
        let mut tags = Tags::All;
        loop {
            match self
                .run_engine(item, engine, &choices, tags, &work, token)
                .await
            {
                Err(failed)
                    if failed.kind == Failure::Unsupported
                        && engine == Engine::YtDlp
                        && !token.is_cancelled() =>
                {
                    engine = Engine::GalleryDl;
                    db::set_engine(&self.db(), &item.id, engine.as_str())
                        .map_err(|e| Failed::other(e.to_string()))?;
                }
                // yt-dlp says the same for a full disk and for a file that
                // does not fit the chosen format.
                #[cfg(unix)]
                Err(failed) if failed.kind == Failure::Format && disk_is_full(&work) => {
                    return Err(Failed {
                        kind: Failure::Disk,
                        ..failed
                    });
                }
                // The next run goes on from the file this one left.
                Err(failed)
                    if failed.kind == Failure::Format
                        && engine == Engine::YtDlp
                        && tags != Tags::None
                        && !token.is_cancelled() =>
                {
                    tags = match tags {
                        Tags::All => Tags::NoCover,
                        Tags::NoCover | Tags::None => Tags::None,
                    };
                    tracing::info!(site = %item.site, ?tags, "[developer] A download could not hold its tags, trying with fewer");
                }
                // A broken subtitle must not cost the video, whose file is
                // still there for a run without subtitles.
                Err(failed)
                    if !matches!(
                        failed.kind,
                        Failure::Login | Failure::Unsupported | Failure::Disk
                    ) && engine == Engine::YtDlp
                        && choices.wants_subtitles()
                        && !token.is_cancelled() =>
                {
                    tracing::info!(site = %item.site, "[developer] A download with subtitles failed, trying without them");
                    choices.subtitles = false;
                }
                Err(failure) => return Err(failure),
                Ok(()) if token.is_cancelled() => return Ok(()),
                Ok(()) => break,
            }
        }
        let files = self.collect(&item.id, &work).await.map_err(internal)?;
        if files.is_empty() {
            return Err(Failed::other("The download ended without saving a file."));
        }
        let title = files.first().map(|file| file.path.clone());
        let finished = db::finish(&mut self.db(), &item.id, &files, title.as_deref());
        if let Err(error) = finished {
            let removed = matches!(db::get(&self.db(), &item.id), Ok(None));
            if removed {
                // Removed while its files were moving: nothing points to them.
                let finished = Download {
                    files,
                    ..item.clone()
                };
                self.remove_files(&finished, true).await;
            }
            return Err(Failed::other(error.to_string()));
        }
        if let Err(error) = tokio::fs::remove_dir_all(&work).await {
            tracing::warn!(%error, "[developer] Could not remove the work folder of a finished download");
        }
        Ok(())
    }

    async fn run_engine(
        &self,
        item: &Download,
        engine: Engine,
        choices: &Choices,
        tags: Tags,
        work: &Path,
        token: &CancellationToken,
    ) -> Result<(), Failed> {
        let cookie = self
            .write_cookie(&item.id)
            .await
            .map_err(|e| Failed::other(format!("one-dl could not use the cookie: {e}")))?;
        if engine == Engine::GalleryDl {
            if let Err(error) = db::set_info(&self.db(), &item.id, None, "image") {
                tracing::warn!(%error, "[developer] Could not save the kind of a download");
            }
        }
        let file = cookie.as_ref().map(CookieFile::path);
        let args = engine::args(engine, &item.url, choices, tags, work, file);
        let secrets = cookie.as_ref().map_or("", |cookie| &cookie.lines);
        self.spawn(item, engine, &args, secrets, token).await
    }

    /// Writes the stored cookies to a file only the server user can read.
    /// The caller keeps it until the program ends.
    pub async fn write_cookie(&self, id: &str) -> std::io::Result<Option<CookieFile>> {
        let stored = db::all_cookies(&self.db()).map_err(std::io::Error::other)?;
        let Some(lines) = stored else {
            return Ok(None);
        };
        let text = engine::cookie_file(&lines);
        let cookie = CookieFile {
            path: self.config.cookie_path(id),
            lines,
        };
        let mut options = tokio::fs::OpenOptions::new();
        options.write(true).create(true).truncate(true);
        #[cfg(unix)]
        options.mode(0o600);
        let mut file = options.open(cookie.path()).await?;
        tokio::io::AsyncWriteExt::write_all(&mut file, text.as_bytes()).await?;
        // Without it the program could start before the last bytes are there.
        tokio::io::AsyncWriteExt::flush(&mut file).await?;
        Ok(Some(cookie))
    }

    /// `secrets` are the cookie lines the program reads.
    async fn spawn(
        &self,
        item: &Download,
        engine: Engine,
        args: &[String],
        secrets: &str,
        token: &CancellationToken,
    ) -> Result<(), Failed> {
        let mut command = self.tools.command(engine);
        command
            .args(args)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        // Its own process group, so a stop also ends the ffmpeg and deno
        // processes yt-dlp starts.
        #[cfg(unix)]
        command.process_group(0);
        let mut child = command.spawn().map_err(|e| {
            Failed::other(format!("one-dl could not start {}: {e}", engine.as_str()))
        })?;
        let (Some(stdout), Some(stderr)) = (child.stdout.take(), child.stderr.take()) else {
            return Err(Failed::other("one-dl could not read the program's output."));
        };
        let errors = tokio::spawn(read_tail(stderr, STDERR_LIMIT));
        let mut lines = BufReader::new(stdout).lines();
        let mut files_done = 0;
        let mut last_write = Instant::now() - PROGRESS_INTERVAL;
        let status = loop {
            tokio::select! {
                _ = token.cancelled() => {
                    stop_group(&mut child).await;
                    errors.abort();
                    return Ok(());
                }
                line = lines.next_line() => match line {
                    Ok(Some(line)) => self.read_line(item, engine, &line, &mut files_done, &mut last_write),
                    Ok(None) => break child.wait().await,
                    Err(error) => {
                        tracing::warn!(%error, "[developer] Could not read the program's output");
                        break child.wait().await;
                    }
                }
            }
        };
        let stderr = errors.await.unwrap_or_default();
        match status {
            Ok(status) if status.success() => Ok(()),
            Ok(_) => {
                let log = engine::redact(stderr.trim(), secrets);
                Err(Failed {
                    kind: engine::classify(&stderr),
                    message: engine::error_message(&log),
                    log: (!log.is_empty()).then_some(log),
                })
            }
            Err(error) => Err(Failed::other(format!(
                "{} stopped unexpectedly: {error}",
                engine.as_str()
            ))),
        }
    }

    fn read_line(
        &self,
        item: &Download,
        engine: Engine,
        line: &str,
        files_done: &mut i64,
        last_write: &mut Instant,
    ) {
        let id = item.id.as_str();
        let saved = match engine {
            Engine::YtDlp => {
                if let Some(info) = engine::parse_info(line) {
                    // A site without a separate audio track sends the video,
                    // of which only the audio stays.
                    let kind = match item.choices.media {
                        Media::Audio => "audio",
                        Media::Video => info.kind(),
                    };
                    db::set_info(&self.db(), id, info.title.as_deref(), kind)
                } else if let Some(progress) = engine::parse_progress(line) {
                    if last_write.elapsed() < PROGRESS_INTERVAL {
                        return;
                    }
                    *last_write = Instant::now();
                    db::set_progress(
                        &self.db(),
                        id,
                        progress.received,
                        progress.total,
                        progress.speed.unwrap_or(0),
                        progress.eta,
                    )
                } else {
                    return;
                }
            }
            Engine::GalleryDl if engine::is_saved_file(line) => {
                *files_done += 1;
                db::set_files_done(&self.db(), id, *files_done)
            }
            Engine::GalleryDl => return,
        };
        if let Err(error) = saved {
            tracing::warn!(%error, "[developer] Could not save the progress of a download");
        }
    }

    /// Moves the files of a finished run to the download folder, without
    /// overwriting a file already there, and keeps the thumbnail.
    async fn collect(&self, id: &str, work: &Path) -> std::io::Result<Vec<File>> {
        let _saving = self.saving.lock().await;
        let mut found = Vec::new();
        list_files(work, &mut found)?;
        found.sort();
        tokio::fs::create_dir_all(&self.config.downloads_dir).await?;
        let held = db::held_names(&self.db()).map_err(std::io::Error::other)?;
        let mut files = Vec::new();
        for path in found {
            let stem = path
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or_default();
            if stem == THUMBNAIL_STEM {
                let target = self.config.thumbnail(id);
                if let Some(parent) = target.parent() {
                    tokio::fs::create_dir_all(parent).await?;
                }
                tokio::fs::rename(&path, &target).await?;
                continue;
            }
            let target = free_name(&self.config.downloads_dir, &path, &held)?;
            move_file(&path, &target).await?;
            let size = tokio::fs::metadata(&target).await?.len() as i64;
            let name = target
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or_default()
                .to_string();
            files.push(File { path: name, size });
        }
        Ok(files)
    }

    /// Removes a download from the list, stops it and deletes its files.
    /// Returns whether it was in the list.
    pub async fn remove(&self, id: &str) -> rusqlite::Result<bool> {
        self.take_away(id, true).await
    }

    /// `forget` also deletes what the history remembers of the download.
    async fn take_away(&self, id: &str, forget: bool) -> rusqlite::Result<bool> {
        let (item, torrent) = {
            let conn = self.db();
            let Some(item) = db::get(&conn, id)? else {
                return Ok(false);
            };
            let torrent = store::metainfo(&conn, id)?;
            if forget {
                history::forget(&conn, id)?;
            }
            db::delete(&conn, id)?;
            // Under the same lock, so the queue cannot start it in between.
            self.stop(id);
            (item, torrent)
        };
        match torrent {
            Some((metainfo, folder)) => {
                self.remove_torrent(&metainfo, &folder).await;
                self.torrents.wake();
            }
            None => self.remove_files(&item, true).await,
        }
        Ok(true)
    }

    /// Removes the finished downloads of which no file is left. When the
    /// download folder cannot be read nobody knows what is left, so all stay.
    pub(crate) async fn remove_missing(&self) -> std::io::Result<()> {
        let folder = &self.config.downloads_dir;
        std::fs::read_dir(folder)?;
        let gone = |file: &File| {
            std::fs::symlink_metadata(folder.join(&file.path))
                .is_err_and(|error| error.kind() == std::io::ErrorKind::NotFound)
        };
        let items = db::list(&self.db()).map_err(std::io::Error::other)?;
        let mut removed = 0;
        for item in items {
            if item.status == "done" && !item.files.is_empty() && item.files.iter().all(gone) {
                self.take_away(&item.id, false)
                    .await
                    .map_err(std::io::Error::other)?;
                removed += 1;
            }
        }
        if removed > 0 {
            tracing::info!(removed, "Removed downloads whose files are gone");
        }
        Ok(())
    }

    /// Removes what a download left on disk: its unfinished run, its
    /// thumbnail and, when `files` is set, its finished files.
    pub async fn remove_files(&self, item: &Download, files: bool) {
        let mut paths = vec![self.config.thumbnail(&item.id)];
        if files {
            paths.extend(
                item.files
                    .iter()
                    .map(|file| self.config.downloads_dir.join(&file.path)),
            );
        }
        for path in paths {
            match tokio::fs::remove_file(&path).await {
                Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
                    tracing::warn!(%error, "[developer] Could not delete a file of a removed download");
                }
                _ => {}
            }
        }
        match tokio::fs::remove_dir_all(self.config.work_dir(&item.id)).await {
            Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
                tracing::warn!(%error, "[developer] Could not delete the work folder of a removed download");
            }
            _ => {}
        }
    }
}

#[cfg(unix)]
fn disk_is_full(path: &Path) -> bool {
    match rustix::fs::statvfs(path) {
        Ok(disk) => disk.f_bavail * disk.f_frsize < FULL_DISK,
        Err(error) => {
            tracing::warn!(%error, "[developer] Could not read the free space of the disk");
            false
        }
    }
}

/// Kills a program and every process it started: each run is its own group.
async fn stop_group(child: &mut tokio::process::Child) {
    #[cfg(unix)]
    {
        use rustix::process::{kill_process_group, Pid, Signal};
        let group = child
            .id()
            .and_then(|id| i32::try_from(id).ok())
            .and_then(Pid::from_raw);
        if let Some(group) = group {
            if let Err(error) = kill_process_group(group, Signal::KILL) {
                tracing::warn!(%error, "[developer] Could not stop the programs of a download");
            }
        }
    }
    if let Err(error) = child.kill().await {
        tracing::warn!(%error, "[developer] Could not stop a download program");
    }
}

/// Reads to the end and keeps the last `limit` bytes, from the start of a
/// line: the rest of a cut link would not look like one. Reading everything
/// keeps the program from blocking, or dying, on a full or closed pipe.
async fn read_tail(mut reader: impl tokio::io::AsyncRead + Unpin, limit: usize) -> String {
    let mut kept = Vec::new();
    let mut cut = false;
    let mut chunk = [0u8; 8192];
    loop {
        match reader.read(&mut chunk).await {
            Ok(0) => break,
            Ok(n) => {
                kept.extend_from_slice(&chunk[..n]);
                if kept.len() > 2 * limit {
                    kept.drain(..kept.len() - limit);
                    cut = true;
                }
            }
            Err(error) => {
                tracing::warn!(%error, "[developer] Could not read the program's error output");
                break;
            }
        }
    }
    let start = kept.len().saturating_sub(limit);
    let text = String::from_utf8_lossy(&kept[start..]);
    match text.split_once('\n') {
        Some((_, whole)) if cut || start > 0 => whole.to_string(),
        _ => text.into_owned(),
    }
}

fn list_files(dir: &Path, out: &mut Vec<PathBuf>) -> std::io::Result<()> {
    for entry in std::fs::read_dir(dir)? {
        let entry = entry?;
        let kind = entry.file_type()?;
        if kind.is_dir() {
            list_files(&entry.path(), out)?;
        } else if kind.is_file() && !is_partial(&entry.path()) {
            out.push(entry.path());
        }
    }
    Ok(())
}

/// yt-dlp's unfinished pieces, left when a merge, a conversion or a resume
/// fails. Every name it saves ends with the id in brackets.
fn is_partial(path: &Path) -> bool {
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or_default();
    name.ends_with(".part")
        || name.ends_with(".ytdl")
        || name.contains(".part-Frag")
        || name.contains("].temp.")
        // The chapters, on their way into the file.
        || name.ends_with("].meta")
}

/// `dir/name`, or `dir/name (2).ext` and up when that name is taken: a file
/// has it, or another download holds it.
fn free_name(dir: &Path, source: &Path, held: &HashSet<String>) -> std::io::Result<PathBuf> {
    let name = source
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("download");
    let is_free = |name: &str| !held.contains(name) && !dir.join(name).exists();
    if is_free(name) {
        return Ok(dir.join(name));
    }
    let stem = source
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("download");
    let ext = source
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| format!(".{e}"))
        .unwrap_or_default();
    (2..10_000)
        .map(|n| format!("{stem} ({n}){ext}"))
        .find(|name| is_free(name))
        .map(|name| dir.join(name))
        .ok_or_else(|| std::io::Error::other(format!("no free name for {name}")))
}

/// Renames, or copies and deletes when the folders are on different disks.
async fn move_file(from: &Path, to: &Path) -> std::io::Result<()> {
    if tokio::fs::rename(from, to).await.is_ok() {
        return Ok(());
    }
    tokio::fs::copy(from, to).await?;
    tokio::fs::remove_file(from).await
}

#[cfg(test)]
pub mod tests {
    use super::*;

    #[test]
    fn free_name_adds_a_number_when_taken() {
        let dir = tempfile::tempdir().expect("dir");
        let source = Path::new("/work/Clip [x].mp4");
        assert_eq!(
            free_name(dir.path(), source, &HashSet::new()).expect("name"),
            dir.path().join("Clip [x].mp4")
        );
        std::fs::write(dir.path().join("Clip [x].mp4"), b"1").expect("write");
        std::fs::write(dir.path().join("Clip [x] (2).mp4"), b"2").expect("write");
        assert_eq!(
            free_name(dir.path(), source, &["Clip [x] (3).mp4".into()].into()).expect("name"),
            dir.path().join("Clip [x] (4).mp4")
        );
    }

    const FAKE_YT_DLP: &str = r#"#!/bin/sh
dir=""; cookies=""; all="$*"
while [ $# -gt 0 ]; do
  case "$1" in
    --paths) dir="$2"; shift ;;
    --cookies) cookies="$2"; shift ;;
    --) url="$2"; break ;;
  esac
  shift
done
case "$url" in
  *login*) echo "ERROR: [Reddit] 1: Account authentication is required." >&2; exit 1 ;;
  *leak*) echo "ERROR: $url refused $(sed -n 2p "$cookies" | cut -f7): HTTP Error 404: Not Found" >&2; exit 1 ;;
  *image*) echo "ERROR: Unsupported URL: $url" >&2; exit 1 ;;
  *slow*) touch "$dir/Slow.mp4.part"; sleep 30 & echo $! > "$dir/child"; echo $$ > "$dir/pid"; wait; exit 0 ;;
  *playlist*)
    echo '{"title":"'"$(sed -n 2p "$cookies")"'","entries":[{"url":"https://ex.ample/1"}]}'; exit 0 ;;
  *channel*)
    echo '{"entries":[{"entries":[{"url":"https://ex.ample/1"}]}]}'; echo "ERROR: no tab" >&2; exit 1 ;;
  *cover*)
    echo "$all" | grep -o -e --embed-metadata -e --embed-thumbnail -e --embed-subs >> "$dir/Tags.txt"; echo . >> "$dir/Tags.txt"
    case "$all" in
      *--embed-thumbnail*) echo "ERROR: Supported filetypes for thumbnail embedding are: mp3" >&2; exit 1 ;;
      *--embed-metadata*) case "$url" in *nothing*) touch "$dir/x [1].temp.mp4" "$dir/x [1].meta"; echo "ERROR: Postprocessing: Conversion failed!" >&2; exit 1 ;; esac ;;
    esac ;;
  *choices*) echo "$all" > "$dir/Arguments.txt" ;;
  *unfit*) echo "ERROR: Postprocessing: Conversion failed!" >&2; exit 1 ;;
  *subtitles*)
    echo run >> "$dir/Film.mp4"
    case "$all" in *--embed-subs*) echo "ERROR: Did not get any data blocks" >&2; exit 1 ;; esac ;;
  *flood*)
    i=0; while [ $i -lt 5000 ]; do echo "WARNING: line $i, padding to fill the pipe quickly" >&2; i=$((i+1)); done
    echo "ERROR: the real reason" >&2; exit 1 ;;
esac
echo '[one-dl-info]{"title":"Lake","ext":"mp4","vcodec":"avc1","acodec":"mp4a"}'
echo "[one-dl-progress]5 10 NA 5.0 1"
if [ -n "$cookies" ]; then cat "$cookies" > "$dir/Lake [1].mp4"; else echo video > "$dir/Lake [1].mp4"; fi
echo jpg > "$dir/one-dl-thumbnail.jpg"
"#;

    const FAKE_GALLERY_DL: &str = r#"#!/bin/sh
echo one > "$2/1.jpg"; echo "$2/1.jpg"
echo two > "$2/2.jpg"; echo "$2/2.jpg"
"#;

    /// Writes a program the tests run. `install` writes it, not this process:
    /// a test that starts a program at the same moment would inherit the open
    /// file, and Linux refuses to run a file open for writing.
    pub fn script(dir: &Path, name: &str, text: &str) -> PathBuf {
        let source = dir.join(format!("{name}.source"));
        std::fs::write(&source, text).expect("write script");
        let path = dir.join(name);
        let written = std::process::Command::new("install")
            .args(["-m", "755"])
            .args([&source, &path])
            .status()
            .expect("install");
        assert!(written.success());
        path
    }

    pub fn fake_queue(root: &Path) -> Queue {
        let config = Config {
            data_dir: root.join("data"),
            downloads_dir: root.join("downloads"),
            yt_dlp: script(root, "yt-dlp", FAKE_YT_DLP),
            gallery_dl: script(root, "gallery-dl", FAKE_GALLERY_DL),
            python: "python3".into(),
            parallel: 4,
            vpn_interface: None,
            torrent_port: 0,
        };
        std::fs::create_dir_all(config.data_dir.join("work")).expect("data dir");
        let conn = Connection::open_in_memory().expect("db");
        conn.execute_batch("PRAGMA foreign_keys = ON;")
            .expect("pragma");
        crate::db::tests::migrate_for_tests(&conn);
        Queue::new(config, conn)
    }

    fn add(queue: &Queue, id: &str, url: &str) {
        let link = crate::routing::parse_link(url).expect("link");
        let engine = crate::routing::first_engine(&link);
        db::insert(
            &queue.db(),
            id,
            url,
            &crate::routing::site(&link),
            engine.as_str(),
        )
        .expect("insert");
    }

    /// Waits until the download reaches `status`; fails after 10 seconds.
    async fn wait_for(queue: &Queue, id: &str, status: &str) -> Download {
        for _ in 0..200 {
            if let Some(item) = db::get(&queue.db(), id)
                .expect("get")
                .filter(|item| item.status == status)
            {
                return item;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        panic!("{id} never became {status}: {:?}", db::get(&queue.db(), id));
    }

    #[tokio::test]
    async fn runs_downloads_to_the_end() {
        let root = tempfile::tempdir().expect("dir");
        let queue = fake_queue(root.path());
        db::set_cookies(
            &mut queue.db(),
            &[(
                "example.com".to_string(),
                ".example.com\tTRUE\t/\tTRUE\t0\tsession\ts3cret\n".to_string(),
            )]
            .into(),
        )
        .expect("cookie");
        // A short link (youtu.be for youtube.com) has another host than the
        // site whose cookies it needs: every stored cookie goes to the program.
        add(&queue, "ok", "https://ex.ample/ok");
        add(&queue, "image", "https://example.org/image");
        add(&queue, "login", "https://example.org/login");
        let shutdown = CancellationToken::new();
        let runner = tokio::spawn(queue.clone().run(shutdown.clone()));

        let ok = wait_for(&queue, "ok", "done").await;
        assert_eq!(
            (ok.title.as_deref(), ok.kind.as_deref()),
            (Some("Lake"), Some("video"))
        );
        let saved =
            std::fs::read_to_string(root.path().join("downloads/Lake [1].mp4")).expect("file");
        assert_eq!(
            ok.files,
            vec![File {
                path: "Lake [1].mp4".into(),
                size: saved.len() as i64
            }]
        );
        assert!(
            saved.contains("\tsession\ts3cret"),
            "the program got the cookie: {saved}"
        );
        assert!(queue.config.thumbnail("ok").exists());
        assert!(!queue.config.work_dir("ok").exists());
        assert!(!queue.config.cookie_path("ok").exists());

        let image = wait_for(&queue, "image", "done").await;
        assert_eq!(
            (
                image.engine.as_str(),
                image.kind.as_deref(),
                image.files.len()
            ),
            ("gallery-dl", Some("image"), 2)
        );

        let login = wait_for(&queue, "login", "failed").await;
        assert_eq!(login.error_kind.as_deref(), Some("login"));
        assert_eq!(
            login.error.as_deref(),
            Some("[Reddit] 1: Account authentication is required.")
        );

        add(&queue, "leak", "https://ex.ample/leak");
        queue.wake();
        let leak = wait_for(&queue, "leak", "failed").await;
        assert_eq!(
            (leak.error_kind.as_deref(), leak.has_log),
            (Some("unavailable"), true)
        );
        assert_eq!(
            db::log(&queue.db(), "leak").expect("log").as_deref(),
            Some("ERROR: [link] refused [cookie]: HTTP Error 404: Not Found")
        );
        assert_eq!(
            leak.error.as_deref(),
            Some("[link] refused [cookie]: HTTP Error 404: Not Found")
        );
        db::set_status(&queue.db(), "leak", "paused").expect("pause");
        assert_eq!(db::log(&queue.db(), "leak").expect("log"), None);

        shutdown.cancel();
        runner.await.expect("runner");
    }

    #[tokio::test]
    async fn a_download_runs_with_its_own_choices() {
        let root = tempfile::tempdir().expect("dir");
        let queue = fake_queue(root.path());
        let audio = Choices {
            media: Media::Audio,
            ..Default::default()
        };
        add(&queue, "song", "https://ex.ample/choices");
        crate::choices::set(&queue.db(), "song", &audio).expect("choices");
        let shutdown = CancellationToken::new();
        let runner = tokio::spawn(queue.clone().run(shutdown.clone()));
        let song = wait_for(&queue, "song", "done").await;
        // The program says it downloads a video: only its sound is kept.
        assert_eq!(song.kind.as_deref(), Some("audio"));
        let arguments =
            std::fs::read_to_string(root.path().join("downloads/Arguments.txt")).expect("file");
        assert!(arguments.contains("--extract-audio"), "{arguments}");
        shutdown.cancel();
        runner.await.expect("runner");
    }

    #[tokio::test]
    async fn a_file_that_cannot_hold_its_tags_is_saved_with_fewer() {
        let root = tempfile::tempdir().expect("dir");
        let queue = fake_queue(root.path());
        let subtitles = Choices {
            subtitles: true,
            ..Default::default()
        };
        for id in ["cover", "cover-nothing"] {
            add(&queue, id, &format!("https://ex.ample/{id}"));
            crate::choices::set(&queue.db(), id, &subtitles).expect("choices");
        }
        // One at a time, so the two files have known names.
        db::set_parallel(&queue.db(), 1).expect("parallel");
        let shutdown = CancellationToken::new();
        let runner = tokio::spawn(queue.clone().run(shutdown.clone()));
        wait_for(&queue, "cover", "done").await;
        let nothing = wait_for(&queue, "cover-nothing", "done").await;
        let names: Vec<_> = nothing.files.iter().map(|file| &file.path).collect();
        assert_eq!(names, ["Lake [1] (2).mp4", "Tags (2).txt"]);
        let runs = |name: &str| {
            let text = std::fs::read_to_string(root.path().join("downloads").join(name));
            text.expect("tags").replace('\n', " ")
        };
        let first =
            "--embed-subs --embed-metadata --embed-thumbnail . --embed-subs --embed-metadata . ";
        assert_eq!(runs("Tags.txt"), first);
        assert_eq!(runs("Tags (2).txt"), format!("{first}--embed-subs . "));
        shutdown.cancel();
        runner.await.expect("runner");
    }

    #[tokio::test]
    async fn settings_change_how_many_run_at_once() {
        let root = tempfile::tempdir().expect("dir");
        let queue = fake_queue(root.path());
        for id in ["a", "b", "c"] {
            add(&queue, id, "https://example.com/slow");
        }
        db::set_parallel(&queue.db(), 1).expect("parallel");
        let shutdown = CancellationToken::new();
        let runner = tokio::spawn(queue.clone().run(shutdown.clone()));
        wait_for(&queue, "a", "running").await;
        assert_eq!(queue.running().len(), 1);
        db::set_parallel(&queue.db(), 2).expect("parallel");
        queue.wake();
        wait_for(&queue, "b", "running").await;
        let waiting = db::get(&queue.db(), "c").expect("get").expect("row");
        assert_eq!(waiting.status, "queued");
        shutdown.cancel();
        runner.await.expect("runner");
    }

    #[tokio::test]
    async fn a_broken_subtitle_does_not_cost_the_video() {
        let root = tempfile::tempdir().expect("dir");
        let queue = fake_queue(root.path());
        let subtitles = Choices {
            subtitles: true,
            ..Default::default()
        };
        for (id, url) in [
            ("film", "https://ex.ample/subtitles"),
            ("old", "https://ex.ample/unfit"),
        ] {
            add(&queue, id, url);
            crate::choices::set(&queue.db(), id, &subtitles).expect("choices");
        }
        let shutdown = CancellationToken::new();
        let runner = tokio::spawn(queue.clone().run(shutdown.clone()));
        wait_for(&queue, "film", "done").await;
        let film = std::fs::read_to_string(root.path().join("downloads/Film.mp4")).expect("file");
        assert_eq!(film, "run\nrun\n", "the second run goes on from the first");
        let old = wait_for(&queue, "old", "failed").await;
        assert_eq!(old.error_kind.as_deref(), Some("format"));
        shutdown.cancel();
        runner.await.expect("runner");
    }

    #[tokio::test]
    async fn pause_stops_the_program_and_remove_cleans_up() {
        let root = tempfile::tempdir().expect("dir");
        let queue = fake_queue(root.path());
        add(&queue, "slow", "https://example.com/slow");
        let shutdown = CancellationToken::new();
        let runner = tokio::spawn(queue.clone().run(shutdown.clone()));
        wait_for(&queue, "slow", "running").await;
        let part = queue.config.work_dir("slow").join("Slow.mp4.part");
        for _ in 0..200 {
            if part.exists() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }

        db::set_status(&queue.db(), "slow", "paused").expect("pause");
        queue.stop("slow");
        for _ in 0..200 {
            if queue.running().is_empty() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        assert!(queue.running().is_empty(), "the run ended");
        assert_eq!(
            db::get(&queue.db(), "slow").expect("get").map(|d| d.status),
            Some("paused".into())
        );
        assert!(part.exists(), "a pause keeps the partial file to resume it");

        let item = db::get(&queue.db(), "slow").expect("get").expect("row");
        db::delete(&queue.db(), "slow").expect("delete");
        queue.remove_files(&item, true).await;
        assert!(!queue.config.work_dir("slow").exists());

        shutdown.cancel();
        runner.await.expect("runner");
    }

    async fn wait_until(what: &str, check: impl Fn() -> bool) {
        for _ in 0..200 {
            if check() {
                return;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        panic!("timed out waiting until {what}");
    }

    /// Ended, or ended and not yet reaped by its parent.
    fn is_dead(pid: &str) -> bool {
        std::fs::read_to_string(format!("/proc/{}/stat", pid.trim()))
            .map(|stat| {
                stat.rsplit_once(") ")
                    .is_some_and(|(_, rest)| rest.starts_with('Z'))
            })
            .unwrap_or(true)
    }

    fn read(path: &Path) -> String {
        std::fs::read_to_string(path).expect("read")
    }

    #[tokio::test]
    async fn a_quick_resume_waits_for_the_paused_run_and_stays_pausable() {
        let root = tempfile::tempdir().expect("dir");
        let queue = fake_queue(root.path());
        add(&queue, "slow", "https://example.com/slow");
        let shutdown = CancellationToken::new();
        let runner = tokio::spawn(queue.clone().run(shutdown.clone()));
        let work = queue.config.work_dir("slow");
        wait_until("the first run starts", || work.join("pid").exists()).await;
        let first = (read(&work.join("pid")), read(&work.join("child")));

        db::set_status(&queue.db(), "slow", "paused").expect("pause");
        queue.stop("slow");
        std::fs::remove_file(work.join("pid")).expect("forget the first run");
        db::set_status(&queue.db(), "slow", "queued").expect("resume");
        queue.wake();
        wait_until("the second run starts", || work.join("pid").exists()).await;
        let second = (read(&work.join("pid")), read(&work.join("child")));
        assert!(
            is_dead(&first.0) && is_dead(&first.1),
            "the paused run and its child stopped"
        );

        db::set_status(&queue.db(), "slow", "paused").expect("pause again");
        queue.stop("slow");
        wait_until("the second run stops", || {
            is_dead(&second.0) && is_dead(&second.1)
        })
        .await;
        wait_until("no run is left", || queue.running().is_empty()).await;

        shutdown.cancel();
        runner.await.expect("runner");
    }

    #[tokio::test]
    async fn a_program_that_writes_much_error_output_still_ends() {
        let root = tempfile::tempdir().expect("dir");
        let queue = fake_queue(root.path());
        add(&queue, "flood", "https://example.com/flood");
        let shutdown = CancellationToken::new();
        let runner = tokio::spawn(queue.clone().run(shutdown.clone()));
        let item = wait_for(&queue, "flood", "failed").await;
        assert_eq!(item.error.as_deref(), Some("the real reason"));
        shutdown.cancel();
        runner.await.expect("runner");
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn two_runs_saving_the_same_name_keep_both_files() {
        let root = tempfile::tempdir().expect("dir");
        let queue = fake_queue(root.path());
        for id in ["a", "b"] {
            let work = queue.config.work_dir(id);
            std::fs::create_dir_all(&work).expect("dir");
            std::fs::write(work.join("Same.mp4"), id).expect("file");
        }
        let (wa, wb) = (queue.config.work_dir("a"), queue.config.work_dir("b"));
        let (a, b) = tokio::join!(queue.collect("a", &wa), queue.collect("b", &wb));
        let (a, b) = (a.expect("a"), b.expect("b"));
        assert_ne!(a[0].path, b[0].path);
        let dir = &queue.config.downloads_dir;
        assert_eq!(
            (read(&dir.join(&a[0].path)), read(&dir.join(&b[0].path))),
            ("a".into(), "b".into())
        );
    }

    #[tokio::test]
    async fn files_of_a_download_removed_while_saving_are_deleted() {
        let root = tempfile::tempdir().expect("dir");
        let queue = fake_queue(root.path());
        add(&queue, "gone", "https://example.com/ok");
        let item = db::get(&queue.db(), "gone").expect("get").expect("row");
        db::delete(&queue.db(), "gone").expect("removed by the user");
        assert!(queue
            .attempt(&item, &CancellationToken::new())
            .await
            .is_err());
        assert!(!queue.config.downloads_dir.join("Lake [1].mp4").exists());
    }

    #[test]
    fn leftover_cookie_files_are_deleted_and_work_folders_kept() {
        let root = tempfile::tempdir().expect("dir");
        let queue = fake_queue(root.path());
        std::fs::write(queue.config.cookie_path("a"), "secret").expect("cookie");
        std::fs::create_dir_all(queue.config.work_dir("a")).expect("work");
        assert_eq!(queue.config.remove_leftover_cookies().expect("clean"), 1);
        assert!(!queue.config.cookie_path("a").exists());
        assert!(queue.config.work_dir("a").exists());
    }

    #[tokio::test]
    async fn the_tail_of_a_long_output_is_kept() {
        let text = format!("{}\nERROR: last", "x".repeat(300_000));
        let tail = read_tail(text.as_bytes(), 100).await;
        assert_eq!(tail, "ERROR: last", "a cut line is left out");
    }

    #[tokio::test]
    async fn a_download_leaves_the_list_when_all_its_files_are_gone() {
        let root = tempfile::tempdir().expect("dir");
        let queue = fake_queue(root.path());
        let downloads = &queue.config.downloads_dir;
        std::fs::create_dir_all(downloads).expect("downloads");
        for id in ["whole", "part", "gone", "waiting"] {
            add(&queue, id, "https://example.com/1");
            if id == "waiting" {
                continue;
            }
            let files = ["a", "b"].map(|name| File {
                path: format!("{id}-{name}.jpg"),
                size: 1,
            });
            for file in &files {
                std::fs::write(downloads.join(&file.path), b"1").expect("file");
            }
            db::finish(&mut queue.db(), id, &files, None).expect("finish");
        }
        let ids = || -> Vec<String> {
            let items = db::list(&queue.db()).expect("list");
            items.into_iter().map(|item| item.id).collect()
        };
        for name in ["part-a.jpg", "gone-a.jpg", "gone-b.jpg"] {
            std::fs::remove_file(downloads.join(name)).expect("remove");
        }

        let away = root.path().join("unplugged");
        std::fs::rename(downloads, &away).expect("away");
        assert!(queue.remove_missing().await.is_err());
        assert_eq!(ids().len(), 4, "the folder is missing, not the files");
        std::fs::rename(&away, downloads).expect("back");

        queue.remove_missing().await.expect("check");
        assert_eq!(ids(), ["whole", "part", "waiting"]);
        assert!(downloads.join("part-b.jpg").exists());

        assert!(queue.remove("whole").await.expect("remove"));
        let remembered: Vec<String> = queue
            .db()
            .prepare("SELECT download_id FROM history ORDER BY id")
            .expect("query")
            .query_map([], |row| row.get(0))
            .expect("rows")
            .collect::<Result<_, _>>()
            .expect("ids");
        assert_eq!(remembered, ["part", "gone"], "the user removed whole");
    }

    #[tokio::test]
    async fn the_running_queue_looks_for_missing_files_at_once() {
        let root = tempfile::tempdir().expect("dir");
        let queue = fake_queue(root.path());
        std::fs::create_dir_all(&queue.config.downloads_dir).expect("downloads");
        add(&queue, "gone", "https://example.com/1");
        let files = [File {
            path: "gone.mp4".into(),
            size: 1,
        }];
        db::finish(&mut queue.db(), "gone", &files, None).expect("finish");
        let shutdown = CancellationToken::new();
        let runner = tokio::spawn(queue.clone().run(shutdown.clone()));
        let left = async {
            while db::get(&queue.db(), "gone").expect("get").is_some() {
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        };
        tokio::time::timeout(Duration::from_secs(10), left)
            .await
            .expect("removed");
        shutdown.cancel();
        runner.await.expect("runner");
    }

    #[test]
    fn partial_pieces_are_not_files() {
        for name in ["a.mp4.part", "a.f137.mp4.ytdl", "a.mp4.part-Frag3"] {
            assert!(is_partial(Path::new(name)), "{name}");
        }
        assert!(!is_partial(Path::new("a.mp4")));
    }
}
