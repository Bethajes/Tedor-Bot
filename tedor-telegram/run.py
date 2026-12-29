"""Entry point that runs the Telegram bot and the FastAPI REST server together.

Both processes are independently runnable:

* ``python run.py``            -> bot polling + REST API in one process
* ``python -m app.main``       -> bot polling only
* ``uvicorn app.api.server:app`` -> REST API only
"""

from __future__ import annotations

import asyncio
import logging
import sys

from app.api.server import create_app
from app.bot import run_bot
from app.config import settings
from app.logging_config import configure_logging

logger = logging.getLogger(__name__)


async def _serve_api() -> None:
    import uvicorn

    config = uvicorn.Config(
        create_app(),
        host=settings.api_host,
        port=settings.api_port,
        log_level=settings.log_level.lower(),
        access_log=True,
    )
    server = uvicorn.Server(config)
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
    bot_task = asyncio.create_task(_run_bot(), name="bot")
    api_task = asyncio.create_task(_serve_api_forever(), name="api")
    try:
        # Neither supervisor is expected to return, so this only unblocks on
        # cancellation (Ctrl+C / shutdown). Should one ever give up, the other
        # is cancelled rather than left orphaned in a dying loop.
        await asyncio.gather(bot_task, api_task)
    except asyncio.CancelledError:  # pragma: no cover - shutdown path
        raise
    finally:
        for task in (bot_task, api_task):
            if not task.done():
                task.cancel()
        await asyncio.gather(bot_task, api_task, return_exceptions=True)


def main() -> int:
    try:
        asyncio.run(amain())
    except KeyboardInterrupt:  # pragma: no cover - interactive path
        logger.info("Shutting down")
        return 0
    return 0


if __name__ == "__main__":
    sys.exit(main())