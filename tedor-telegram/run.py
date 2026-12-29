"""Entry point that runs the Telegram bot and the FastAPI REST server together.

Both processes are independently runnable:

* ``python run.py``            -> bot polling + REST API in one process
* ``python -m app.main``       -> bot polling only
* ``uvicorn app.api.server:app`` -> REST API only
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
import signal
import sys
from typing import Any

from app.api.server import create_app
from app.bot import run_bot
from app.config import settings
from app.logging_config import configure_logging
from app.services import channel_database, telegram_client

logger = logging.getLogger(__name__)


#: The running server, so shutdown can ask it to finish open requests.
_server: Any = None


async def _serve_api() -> None:
    global _server
    import uvicorn

    config = uvicorn.Config(
        create_app(),
        host=settings.api_host,
        port=settings.api_port,
        log_level=settings.log_level.lower(),
        access_log=True,
    )

    class Server(uvicorn.Server):
        """Leaves Ctrl+C and SIGTERM to :func:`amain`.

        uvicorn re-raises the signal once it has stopped, which would end the
        process before the last database save.
        """

        @contextlib.contextmanager
        def capture_signals(self):
            yield

    server = _server = Server(config)
    logger.info("Starting REST API on %s:%s", settings.api_host, settings.api_port)
    await server.serve()


#: Seconds to wait before restarting polling after a failure. Long enough not
#: to hammer a struggling network, short enough that a blip is invisible.
RETRY_DELAY_SECONDS = 10.0
#: Give up after this many consecutive failures so a genuinely dead token
#: (revoked, or the wrong environment) does not spin forever.
MAX_CONSECUTIVE_FAILURES = 0  # 0 = retry indefinitely


async def _run_bot() -> None:
    """Poll Telegram forever, surviving transient network failures.

    ``Updater.start_polling`` retries a few times internally and then gives up,
    raising out of here. DNS blips, a dropped WiFi link or a proxy hiccup are
    routine, and each one used to end the entire process — the bot stopped
    answering ``/start`` and the REST API went down with it, with nothing left
    to bring either back. Polling is restarted here instead.
    """
    failures = 0
    while True:
        try:
            await run_bot()
        except asyncio.CancelledError:
            raise
        except Exception:
            failures += 1
            if 0 < MAX_CONSECUTIVE_FAILURES <= failures:
                logger.exception(
                    "Bot stopped after %s consecutive failures; giving up",
                    failures,
                )
                raise
            logger.exception(
                "Bot polling failed (attempt %s); restarting in %s seconds",
                failures,
                f"{RETRY_DELAY_SECONDS:.0f}",
            )
            await asyncio.sleep(RETRY_DELAY_SECONDS)
        else:
            # run_bot() returning means it was shut down cleanly.
            logger.info(
                "Bot polling stopped; restarting in %s seconds",
                f"{RETRY_DELAY_SECONDS:.0f}",
            )
            await asyncio.sleep(RETRY_DELAY_SECONDS)


async def _serve_api_forever() -> None:
    """Serve the API, restarting it if it ever exits unexpectedly.

    The API shares this process with the bot, so a bind failure or an unhandled
    server error must not silently take the bot down with it.
    """
    while True:
        try:
            await _serve_api()
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception(
                "REST API failed; restarting in %s seconds",
                f"{RETRY_DELAY_SECONDS:.0f}",
            )
            await asyncio.sleep(RETRY_DELAY_SECONDS)
        else:
            logger.info(
                "REST API stopped; restarting in %s seconds",
                f"{RETRY_DELAY_SECONDS:.0f}",
            )
            await asyncio.sleep(RETRY_DELAY_SECONDS)


async def amain() -> None:
    configure_logging()
    logger.info("Booting Tedor Tutors system")

    # Everything below reads the database, so it has to be back first. This
    # raises when the channel is unreachable: not starting is recoverable,
    # starting empty and saving over the real data is not.
    store = await channel_database.start(telegram_client.get_bot())
    save_task = asyncio.create_task(store.run(), name="save") if store else None

    stopping = asyncio.Event()
    loop = asyncio.get_running_loop()
    for signum in (signal.SIGINT, signal.SIGTERM):
        with contextlib.suppress(NotImplementedError):  # Windows
            loop.add_signal_handler(signum, stopping.set)

    bot_task = asyncio.create_task(_run_bot(), name="bot")
    api_task = asyncio.create_task(_serve_api_forever(), name="api")
    try:
        # Neither supervisor is expected to return, so this only unblocks when
        # asked to stop. Should one ever give up, the other is cancelled rather
        # than left orphaned in a dying loop.
        await asyncio.wait(
            {bot_task, api_task, asyncio.create_task(stopping.wait())},
            return_when=asyncio.FIRST_COMPLETED,
        )
    except asyncio.CancelledError:  # pragma: no cover - shutdown path
        raise
    finally:
        if _server is not None and not api_task.done():
            _server.should_exit = True
            # Requests already being answered may still write; let them.
            for _ in range(50):
                if not _server.started or _server.lifespan.shutdown_event.is_set():
                    break
                await asyncio.sleep(0.1)
        tasks = [task for task in (bot_task, api_task, save_task) if task is not None]
        for task in tasks:
            if not task.done():
                task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        # Last, once nothing can write any more.
        await channel_database.stop()


def main() -> int:
    try:
        asyncio.run(amain())
    except KeyboardInterrupt:  # pragma: no cover - interactive path
        logger.info("Shutting down")
        return 0
    return 0


if __name__ == "__main__":
    sys.exit(main())