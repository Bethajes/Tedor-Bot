"""The Telegram channel as the database of record."""

from __future__ import annotations

import asyncio
import sqlite3
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from telegram.error import NetworkError

from app.services import channel_database as cdb
from app.services.channel_database import ChannelDatabase, ChannelDatabaseError


class FakeChannel:
    """Just enough of a Telegram channel: messages, files and one pin."""

    def __init__(self) -> None:
        self.messages: dict[int, Any] = {}
        self.files: dict[str, bytes] = {}
        self.pinned: int | None = None
        self.alerts: list[str] = []
        self.sent = self.edited = 0
        self.offline = False
        self.ignore_edits = False

    def _check(self) -> None:
        if self.offline:
            raise NetworkError("offline")

    def _store(self, message_id: int, input_file: Any, caption: str, date: datetime) -> Any:
        file_id = f"file-{len(self.files)}"
        self.files[file_id] = input_file.input_file_content
        self.messages[message_id] = SimpleNamespace(
            message_id=message_id,
            caption=caption,
            date=date,
            document=SimpleNamespace(file_id=file_id, file_name=input_file.filename),
        )
        return self.messages[message_id]

    async def get_chat(self, _chat_id: int) -> Any:
        self._check()
        return SimpleNamespace(pinned_message=self.messages.get(self.pinned))

    async def send_document(self, *, document: Any, caption: str, **_: Any) -> Any:
        self._check()
        self.sent += 1
        return self._store(len(self.messages) + 1, document, caption, datetime.now(timezone.utc))

    async def edit_message_media(self, *, message_id: int, media: Any, **_: Any) -> Any:
        self._check()
        self.edited += 1
        if self.ignore_edits:
            return None
        return self._store(message_id, media.media, media.caption, self.messages[message_id].date)

    async def pin_chat_message(self, *, message_id: int, **_: Any) -> None:
        self._check()
        self.pinned = message_id

    async def get_file(self, file_id: str) -> Any:
        self._check()

        async def download() -> bytearray:
            return bytearray(self.files[file_id])

        return SimpleNamespace(download_as_bytearray=download)

    async def send_message(self, *, chat_id: int, text: str) -> None:
        self.alerts.append(text)


def write(path: Path, value: str) -> None:
    con = sqlite3.connect(path)
    con.execute("CREATE TABLE IF NOT EXISTS t (v TEXT)")
    con.execute("INSERT INTO t VALUES (?)", (value,))
    con.commit()
    con.close()


def values(path: Path) -> list[str]:
    con = sqlite3.connect(path)
    try:
        return [row[0] for row in con.execute("SELECT v FROM t ORDER BY rowid")]
    finally:
        con.close()


def store(channel: FakeChannel, path: Path, **kwargs: Any) -> ChannelDatabase:
    return ChannelDatabase(channel, -100, path, attempts=2, backoff=0, **kwargs)


def test_a_new_server_gets_everything_back(tmp_path: Path) -> None:
    async def scenario() -> None:
        channel = FakeChannel()
        first = store(channel, tmp_path / "a.db")
        assert await first.restore() == "new"
        write(first.path, "one")
        assert await first.save()

        second = store(channel, tmp_path / "b.db")
        assert await second.restore() == "restored"
        assert values(second.path) == ["one"]

    asyncio.run(scenario())


def test_one_message_a_day_updated_in_place(tmp_path: Path) -> None:
    async def scenario() -> None:
        channel = FakeChannel()
        db = store(channel, tmp_path / "a.db")
        await db.restore()
        for value in ("one", "two", "three"):
            write(db.path, value)
            await db.save()
        assert (channel.sent, channel.edited) == (1, 2)

        # Next day: a new message, and yesterday's stays as a backup.
        channel.messages[1].date -= timedelta(days=1)
        db.current = cdb.parse_snapshot(channel.messages[1])
        write(db.path, "four")
        await db.save()
        assert channel.sent == 2 and set(channel.messages) == {1, 2}

        fresh = store(channel, tmp_path / "b.db")
        await fresh.restore()
        assert values(fresh.path) == ["one", "two", "three", "four"]

    asyncio.run(scenario())


def test_nothing_is_sent_when_nothing_changed(tmp_path: Path) -> None:
    async def scenario() -> None:
        channel = FakeChannel()
        db = store(channel, tmp_path / "a.db")
        await db.restore()
        write(db.path, "one")
        assert await db.save()
        db.mark_dirty()
        assert not await db.save()
        assert channel.sent == 1 and channel.edited == 0

    asyncio.run(scenario())


def test_boot_fails_when_the_channel_is_unreachable(tmp_path: Path) -> None:
    channel = FakeChannel()
    channel.offline = True
    db = store(channel, tmp_path / "a.db")
    with pytest.raises(ChannelDatabaseError):
        asyncio.run(db.restore())
    assert not db.path.exists()


def test_boot_refuses_to_start_empty_over_a_foreign_pin(tmp_path: Path) -> None:
    channel = FakeChannel()
    channel.messages[9] = SimpleNamespace(message_id=9, text="Welcome", document=None)
    channel.pinned = 9
    with pytest.raises(ChannelDatabaseError, match="Unpin"):
        asyncio.run(store(channel, tmp_path / "a.db").restore())
    assert asyncio.run(store(channel, tmp_path / "a.db", allow_empty=True).restore()) == "new"


def test_a_damaged_file_is_refused_and_the_local_copy_survives(tmp_path: Path) -> None:
    async def scenario() -> None:
        channel = FakeChannel()
        first = store(channel, tmp_path / "a.db")
        await first.restore()
        write(first.path, "one")
        await first.save()
        channel.files[channel.messages[1].document.file_id] = b"junk"

        other = store(channel, tmp_path / "b.db")
        write(other.path, "mine")
        with pytest.raises(ChannelDatabaseError):
            await other.restore()
        assert values(other.path) == ["mine"]

    asyncio.run(scenario())


def test_an_unsent_change_survives_a_crash(tmp_path: Path) -> None:
    async def scenario() -> None:
        channel = FakeChannel()
        db = store(channel, tmp_path / "a.db")
        await db.restore()
        write(db.path, "one")
        await db.save()
        write(db.path, "unsent")  # crash before the next save

        again = store(channel, tmp_path / "a.db")
        assert await again.restore() == "local"
        assert again.pending and await again.save()

        fresh = store(channel, tmp_path / "b.db")
        await fresh.restore()
        assert values(fresh.path) == ["one", "unsent"]

    asyncio.run(scenario())


def test_an_older_local_file_is_replaced_but_kept_aside(tmp_path: Path) -> None:
    async def scenario() -> None:
        channel = FakeChannel()
        db = store(channel, tmp_path / "a.db")
        await db.restore()
        write(db.path, "one")
        await db.save()

        stale = store(channel, tmp_path / "b.db")
        write(stale.path, "stale")
        assert await stale.restore() == "restored"
        assert values(stale.path) == ["one"]
        assert values(tmp_path / "b.db.before-restore") == ["stale"]

    asyncio.run(scenario())


def test_two_servers_never_overwrite_each_other(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(cdb.settings, "admin_user_ids", [111], raising=False)

    async def scenario() -> None:
        channel = FakeChannel()
        a = store(channel, tmp_path / "a.db")
        await a.restore()
        write(a.path, "shared")
        await a.save()
        b = store(channel, tmp_path / "b.db")
        await b.restore()

        write(a.path, "from a")
        await a.save()
        write(b.path, "from b")
        await b.save()

        assert len(channel.messages) == 2, "both copies stay in the channel"
        assert len(channel.alerts) == 1

    asyncio.run(scenario())


def test_an_edit_that_does_not_show_up_falls_back_to_a_new_message(tmp_path: Path) -> None:
    async def scenario() -> None:
        channel = FakeChannel()
        db = store(channel, tmp_path / "a.db")
        await db.restore()
        write(db.path, "one")
        await db.save()
        channel.ignore_edits = True
        write(db.path, "two")
        assert await db.save()
        fresh = store(channel, tmp_path / "b.db")
        await fresh.restore()
        assert values(fresh.path) == ["one", "two"]

    asyncio.run(scenario())


def test_a_failed_save_stays_pending(tmp_path: Path) -> None:
    async def scenario() -> None:
        channel = FakeChannel()
        db = store(channel, tmp_path / "a.db")
        await db.restore()
        write(db.path, "one")
        channel.offline = True
        with pytest.raises(ChannelDatabaseError):
            await db.save()
        assert db.pending and db.status()["error"]
        channel.offline = False
        assert await db.save() and not db.pending

    asyncio.run(scenario())


def test_an_oversized_database_is_refused(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(cdb, "MAX_SNAPSHOT_BYTES", 10)

    async def scenario() -> None:
        channel = FakeChannel()
        db = store(channel, tmp_path / "a.db")
        await db.restore()
        write(db.path, "one")
        with pytest.raises(ChannelDatabaseError, match="PostgreSQL"):
            await db.save()
        assert channel.sent == 0

    asyncio.run(scenario())


def test_app_commits_reach_the_channel(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """The real wiring: a SQLAlchemy commit marks the store dirty."""
    from sqlalchemy import create_engine, text

    path = tmp_path / "app.db"
    monkeypatch.setattr(cdb.settings, "database_channel_id", -100, raising=False)
    monkeypatch.setattr(cdb.settings, "database_url", f"sqlite:///{path}", raising=False)

    async def scenario() -> None:
        channel = FakeChannel()
        db = await cdb.start(channel)
        assert db is not None
        db._dirty = False
        engine = create_engine(f"sqlite:///{path}")
        with engine.begin() as con:
            con.execute(text("CREATE TABLE t (v TEXT)"))
            con.execute(text("INSERT INTO t VALUES ('hello')"))
        assert db.pending
        await cdb.stop()
        engine.dispose()
        assert cdb.active() is None

        fresh = store(channel, tmp_path / "b.db")
        await fresh.restore()
        assert values(fresh.path) == ["hello"]

    asyncio.run(scenario())
