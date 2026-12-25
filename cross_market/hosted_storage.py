"""Use DeepSignal's existing Supabase project for hosted quarter-hour history."""

import logging
import os
from datetime import datetime
from threading import Lock

from .venues import request_json
from .workflow import SNAPSHOT_SECONDS

logger = logging.getLogger(__name__)


class HostedSnapshots:
    def __init__(self):
        self._last_bucket = None
        self._lock = Lock()

    def _rpc(self, operation, **parameters):
        origin = os.environ.get("MARKET_DASHBOARD_URL")
        key = os.environ.get("MARKET_DASHBOARD_PUBLISHABLE_KEY")
        secret = os.environ.get("RESEARCH_QUOTA_SECRET")
        if not (origin and key and secret):
            return None
        try:
            return request_json(
                f"{origin.rstrip('/')}/rest/v1/rpc/cross_market_{operation}",
                headers={"apikey": key, "Content-Type": "application/json"},
                body={"credential": secret, **parameters}, timeout=5,
            )
        except (OSError, ValueError):
            logger.warning("Cross-Market snapshot storage: %s RPC unavailable", operation)
            return None

    def capture(self, board):
        # Postgres enforces one row per quarter-hour across all function instances.
        bucket = int(datetime.fromisoformat(board["asOf"]).timestamp()) // SNAPSHOT_SECONDS
        with self._lock:
            if bucket == self._last_bucket and not board["warnings"]:
                return True
            result = self._rpc("capture", board=board)
            if result is True and not board["warnings"]:
                self._last_bucket = bucket
            return result is True

    def latest(self):
        result = self._rpc("latest")
        return result if isinstance(result, dict) else None

    def history(self, market_id, as_of):
        result = self._rpc("history", market_id=market_id, as_of=as_of)
        if not isinstance(result, list):
            return []
        return [(datetime.fromisoformat(row["observedAt"]), row["market"]) for row in result]
