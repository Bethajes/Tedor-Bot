"""The Telegram channel as the database of record.

A bot cannot query a channel: the Bot API has no "read history" or "search"
call, so rows cannot be looked up in Telegram directly. What a bot *can* always
read back is the channel's **pinned message**. So:

* every read and write runs against a local SQLite file, which is only a cache;
* after a change, the whole database is compressed and stored in the channel as
  one pinned document;
* at boot the pinned document is downloaded and becomes the local file.

The server can therefore be wiped, redeployed or replaced and nothing is lost:
the channel holds the data. One message is kept per UTC day and updated in
place, so the channel also doubles as a daily backup history.

Rules that protect the data:

* **Never start empty by accident.** If the channel cannot be read, or its
  pinned message is not one of ours, boot fails instead of creating an empty
  database that would then overwrite the real one.
* **Never trust a write that was not read back.** After each save the pinned
  message is read again; if it is not the file just sent, a new message is
  posted and pinned.
* **Never silently overwrite another server's data.** If the pinned file was
  written by someone else since our last save, ours goes in a *new* message, the
  other one is left in the channel, and the admins are told.
"""

from __future__ import annotations

import asyncio
import gzip
import hashlib
import json
import logging
import re
import shutil
import sqlite3
import tempfile
import uuid
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from sqlalchemy import event
from sqlalchemy.engine import Engine
from telegram import InputFile, InputMediaDocument
from telegram.error import TelegramError

from app.config import settings

logger = logging.getLogger(__name__)

#: Bots may only download files up to 20 MB, so a bigger snapshot could be
#: written but never read back. Refuse it while there is still headroom.
MAX_SNAPSHOT_BYTES = 19 * 1024 * 1024
WARN_SNAPSHOT_BYTES = 12 * 1024 * 1024

_NAME_RE = re.compile(r"^tedor-db-(\d{8,})-([0-9a-f]{8})\.sqlite\.gz$")
_SHA_RE = re.compile(r"sha256:([0-9a-f]{64})")


class ChannelDatabaseError(RuntimeError):
    """The channel copy could not be read or written safely."""


@dataclass(frozen=True)
class Snapshot:
    """A database file pinned in the channel."""

    sequence: int
    file_name: str
    file_id: str
    message_id: int
    sha256: str
    day: str


def _today() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%d")


def sqlite_path(url: str | None = None) -> Path | None:
    """The database file behind ``DATABASE_URL``, or ``None`` if not a file."""
    raw = url if url is not None else settings.database_url
    if not raw.startswith("sqlite:///"):
        return None
    name = raw.split("sqlite:///", 1)[1]
    if not name or name.startswith(":memory:"):
        return None
    path = Path(name)
    return path if path.is_absolute() else Path.cwd() / path


def parse_snapshot(message: Any) -> Snapshot | None:
    """Read a pinned message as one of our snapshots, or ``None``."""
    document = getattr(message, "document", None)
    match = _NAME_RE.match(str(getattr(document, "file_name", "") or ""))
    if match is None:
        return None
    sha = _SHA_RE.search(str(getattr(message, "caption", "") or ""))
    if sha is None:
        return None
    sent = getattr(message, "date", None)
    return Snapshot(
        sequence=int(match.group(1)),
        file_name=document.file_name,
        file_id=document.file_id,
        message_id=int(message.message_id),
        sha256=sha.group(1),
        day=sent.strftime("%Y-%m-%d") if sent else "",
    )


class ChannelDatabase:
    """Keeps one SQLite file and one Telegram channel in step."""

    def __init__(
        self,
        bot: Any,
        chat_id: int,
        path: Path,
        *,
        interval: float = 5.0,
        attempts: int = 4,
        backoff: float = 1.0,
        allow_empty: bool = False,
    ) -> None:
        self.bot = bot
        self.chat_id = chat_id
        self.path = path
        self.interval = interval
        self.attempts = attempts
        self.backoff = backoff
        self.allow_empty = allow_empty
        self.instance = uuid.uuid4().hex[:8]
        self.current: Snapshot | None = None
        self.last_saved_at: datetime | None = None
        self.last_error: str | None = None
        self.size_bytes = 0
        self._saved_hash: str | None = None
        self._dirty = False
        self._lock = asyncio.Lock()

    # -- local state ----------------------------------------------------
    @property
    def _meta_path(self) -> Path:
        return self.path.with_name(self.path.name + ".channel.json")

    def _read_meta(self) -> dict[str, Any]:
        try:
            return json.loads(self._meta_path.read_text())
        except (OSError, ValueError):
            return {}

    def _write_meta(self, sequence: int, file_name: str) -> None:
        self._meta_path.write_text(json.dumps({"sequence": sequence, "file_name": file_name}))

    def _dump(self) -> bytes:
        """A consistent copy of the live database, taken with writers running."""
        with tempfile.TemporaryDirectory() as folder:
            target = Path(folder) / "copy.sqlite"
            source = sqlite3.connect(self.path)
            copy = sqlite3.connect(target)
            try:
                source.backup(copy)
            finally:
                copy.close()
                source.close()
            return target.read_bytes()

    # -- Telegram -------------------------------------------------------
    async def _call(self, operation: Any, what: str) -> Any:
        """Run a Telegram call, waiting out rate limits and brief outages."""
        for attempt in range(1, self.attempts + 1):
            try:
                return await operation()
            except (TelegramError, OSError, asyncio.TimeoutError) as exc:
                if attempt == self.attempts:
                    raise ChannelDatabaseError(f"{what} failed: {exc}") from exc
                wait = getattr(exc, "retry_after", None)
                if hasattr(wait, "total_seconds"):
                    wait = wait.total_seconds()
                await asyncio.sleep(
                    float(wait) + 1 if wait else self.backoff * 2 ** (attempt - 1)
                )
        raise AssertionError("unreachable")  # pragma: no cover

    async def _pinned(self) -> Any:
        chat = await self._call(lambda: self.bot.get_chat(self.chat_id), "Reading the channel")
        return getattr(chat, "pinned_message", None)

    async def _download(self, snapshot: Snapshot) -> bytes:
        async def fetch() -> bytes:
            handle = await self.bot.get_file(snapshot.file_id)
            return bytes(await handle.download_as_bytearray())

        packed = await self._call(fetch, "Downloading the database")
        try:
            raw = gzip.decompress(packed)
        except (OSError, EOFError) as exc:
            raise ChannelDatabaseError("The database in the channel is damaged.") from exc
        if hashlib.sha256(raw).hexdigest() != snapshot.sha256:
            raise ChannelDatabaseError("The database in the channel failed its checksum.")
        return raw

    # -- boot -----------------------------------------------------------
    async def restore(self) -> str:
        """Make the local file match the channel. Call before opening it.

        Returns ``"restored"``, ``"local"`` or ``"new"``. Raises rather than
        guess whenever starting could lose data.
        """
        pinned = await self._pinned()
        remote = parse_snapshot(pinned) if pinned is not None else None
        has_local = self.path.exists() and self.path.stat().st_size > 0

        if remote is None:
            if pinned is not None and not has_local and not self.allow_empty:
                raise ChannelDatabaseError(
                    "The pinned message in the database channel is not a Tedor "
                    "database. Unpin it so the database is the newest pinned "
                    "message, or set DATABASE_CHANNEL_ALLOW_EMPTY=true once if "
                    "this really is a brand-new install."
                )
            self._dirty = True
            return "local" if has_local else "new"

        self.current = remote
        if has_local and int(self._read_meta().get("sequence") or 0) >= remote.sequence:
            # This server wrote the newest copy, and may hold a change it had
            # not sent yet. The first save compares hashes and sends it.
            self._dirty = True
            return "local"

        raw = await self._download(remote)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        fresh = self.path.with_name(self.path.name + ".incoming")
        fresh.write_bytes(raw)
        check = sqlite3.connect(fresh)
        try:
            healthy = check.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
        except sqlite3.DatabaseError:
            healthy = False
        finally:
            check.close()
        if not healthy:
            raise ChannelDatabaseError("The database in the channel is not readable.")
        if has_local:
            shutil.copy2(self.path, self.path.with_name(self.path.name + ".before-restore"))
        for suffix in ("-wal", "-shm"):
            self.path.with_name(self.path.name + suffix).unlink(missing_ok=True)
        fresh.replace(self.path)
        self._write_meta(remote.sequence, remote.file_name)
        self._saved_hash = hashlib.sha256(raw).hexdigest()
        logger.info("Database restored from the channel", extra={"sequence": remote.sequence})
        return "restored"

    # -- saving ---------------------------------------------------------
    def mark_dirty(self, *_: Any) -> None:
        self._dirty = True

    @property
    def pending(self) -> bool:
        return self._dirty

    async def save(self) -> bool:
        """Store the current database in the channel, if anything changed."""
        async with self._lock:
            # Cleared first: a write landing during the upload sets it again.
            self._dirty = False
            try:
                return await self._save()
            except Exception as exc:
                self._dirty = True
                self.last_error = str(exc)
                raise

    async def _save(self) -> bool:
        if not self.path.exists():
            return False
        raw = await asyncio.to_thread(self._dump)
        digest = hashlib.sha256(raw).hexdigest()
        if digest == self._saved_hash:
            return False
        packed = await asyncio.to_thread(gzip.compress, raw, 6)
        self.size_bytes = len(packed)
        if len(packed) > MAX_SNAPSHOT_BYTES:
            raise ChannelDatabaseError(
                f"The database is {len(packed) / 1048576:.1f} MB compressed. Telegram "
                "bots cannot read back files over 20 MB, so it was not saved. "
                "Move to PostgreSQL by changing DATABASE_URL."
            )

        pinned = await self._pinned()
        remote = parse_snapshot(pinned) if pinned is not None else None
        conflict = remote is not None and (
            self.current is None or remote.file_name != self.current.file_name
        )
        known = [self.current.sequence if self.current else 0, remote.sequence if remote else 0]
        sequence = max(known) + 1
        name = f"tedor-db-{sequence:08d}-{self.instance}.sqlite.gz"
        caption = (
            "Tedor database. Keep this message pinned and do not delete it.\n"
            f"Saved {datetime.now(timezone.utc):%Y-%m-%d %H:%M:%S} UTC\n"
            f"sha256:{digest}"
        )

        saved: Snapshot | None = None
        if remote is not None and not conflict and remote.day == _today():
            await self._call(
                lambda: self.bot.edit_message_media(
                    chat_id=self.chat_id,
                    message_id=remote.message_id,
                    media=InputMediaDocument(
                        media=InputFile(packed, filename=name), caption=caption
                    ),
                ),
                "Updating the database message",
            )
            saved = await self._read_back(name)
        if saved is None:
            message = await self._call(
                lambda: self.bot.send_document(
                    chat_id=self.chat_id,
                    document=InputFile(packed, filename=name),
                    caption=caption,
                    disable_notification=True,
                ),
                "Sending the database",
            )
            await self._call(
                lambda: self.bot.pin_chat_message(
                    chat_id=self.chat_id,
                    message_id=message.message_id,
                    disable_notification=True,
                ),
                "Pinning the database",
            )
            saved = await self._read_back(name)
        if saved is None:
            raise ChannelDatabaseError(
                "The database was sent but is not the channel's pinned message. "
                "Check that the bot is an admin allowed to post, edit and pin."
            )

        self.current = saved
        self._saved_hash = digest
        self._write_meta(sequence, name)
        self.last_saved_at = datetime.now(timezone.utc)
        self.last_error = None
        if conflict:
            await self._alert(
                "Two servers are writing to the Tedor database channel. Both copies "
                f"were kept: {remote.file_name} and {name}. Run only one server."
            )
        if len(packed) > WARN_SNAPSHOT_BYTES:
            logger.warning("Channel database is %.1f MB of a 19 MB limit", len(packed) / 1048576)
        return True

    async def _read_back(self, name: str) -> Snapshot | None:
        pinned = await self._pinned()
        found = parse_snapshot(pinned) if pinned is not None else None
        return found if found is not None and found.file_name == name else None

    async def _alert(self, text: str) -> None:
        logger.error(text)
        for admin_id in settings.admin_user_ids:
            try:
                await self.bot.send_message(chat_id=admin_id, text=f"⚠️ {text}")
            except TelegramError:
                logger.warning("Could not alert an admin", extra={"chat_id": admin_id})

    # -- background -----------------------------------------------------
    async def run(self) -> None:
        """Save shortly after each change, forever."""
        failures = 0
        while True:
            await asyncio.sleep(self.interval * min(2**failures, 60))
            if not self._dirty:
                continue
            try:
                await self.save()
                failures = 0
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                failures += 1
                logger.exception("The database could not be saved to the channel")
                if failures == 3:
                    await self._alert(f"The Tedor database is not reaching the channel: {exc}")

    def status(self) -> dict[str, Any]:
        """What the admin page shows."""
        return {
            "enabled": True,
            "sequence": self.current.sequence if self.current else None,
            "last_saved_at": self.last_saved_at.isoformat() if self.last_saved_at else None,
            "pending": self._dirty,
            "size_bytes": self.size_bytes,
            "limit_bytes": MAX_SNAPSHOT_BYTES,
            "error": self.last_error,
        }


_active: ChannelDatabase | None = None


def active() -> ChannelDatabase | None:
    return _active


def status() -> dict[str, Any]:
    return _active.status() if _active is not None else {"enabled": False}


async def start(bot: Any) -> ChannelDatabase | None:
    """Restore from the channel and begin tracking changes.

    Returns ``None`` when ``DATABASE_CHANNEL_ID`` is not set, which leaves the
    app on a plain local database.
    """
    global _active
    if not settings.database_channel_id:
        return None
    path = sqlite_path()
    if path is None:
        raise ChannelDatabaseError(
            "DATABASE_CHANNEL_ID needs DATABASE_URL to be a SQLite file. Unset one of them."
        )
    settings.ensure_data_dir()
    store = ChannelDatabase(
        bot,
        settings.database_channel_id,
        path,
        interval=settings.database_channel_interval_seconds,
        allow_empty=settings.database_channel_allow_empty,
    )
    outcome = await store.restore()
    event.listen(Engine, "commit", store.mark_dirty)
    _active = store
    logger.info("Channel database ready", extra={"outcome": outcome})
    return store


async def stop() -> None:
    """Final save, then stop tracking."""
    global _active
    store, _active = _active, None
    if store is None:
        return
    if event.contains(Engine, "commit", store.mark_dirty):
        event.remove(Engine, "commit", store.mark_dirty)
    await store.save()


__all__ = [
    "ChannelDatabase",
    "ChannelDatabaseError",
    "Snapshot",
    "active",
    "parse_snapshot",
    "sqlite_path",
    "start",
    "status",
    "stop",
]
