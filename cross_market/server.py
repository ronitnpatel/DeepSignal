"""Run the Cross-Market Python service and its quarter-hour captures."""

import argparse
import hmac
import json
import logging
import os
import re
import sqlite3
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Event, Thread

from .venues import UTC
from .workflow import Markets, SNAPSHOT_SECONDS, Snapshots, WorkflowError, explain, ranked

BODY_LIMIT = 4096
QUESTION_LIMIT = 400


def start_captures(markets, stop):
    def capture():
        while not stop.is_set():
            try:
                markets.capture()
            except (WorkflowError, sqlite3.Error):
                logging.warning("Cross-Market snapshot capture skipped")
            stop.wait(SNAPSHOT_SECONDS - datetime.now(UTC).timestamp() % SNAPSHOT_SECONDS)

    Thread(target=capture, name="cross-market-capture", daemon=True).start()


def build_handler(markets, token):
    class Handler(BaseHTTPRequestHandler):
        def send_json(self, result, status=200):
            data = json.dumps(result, allow_nan=False).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(data)

        def authorized(self):
            if token and not hmac.compare_digest(
                self.headers.get("Authorization", "").encode(), f"Bearer {token}".encode()
            ):
                self.send_json({"error": "Cross-Market service authorization is unavailable."}, 401)
                return False
            return True

        def do_GET(self):
            if not self.authorized():
                return
            try:
                if self.path == "/markets":
                    board = markets.live()
                    self.send_json({**board, "rows": ranked(board["rows"])})
                elif self.path == "/hunter":
                    self.send_json(markets.hunter())
                elif self.path == "/health":
                    self.send_json({"ok": True})
                else:
                    self.send_json({"error": "Unknown Cross-Market endpoint."}, 404)
            except (WorkflowError, sqlite3.Error) as error:
                self.handle_failure(error)

        def do_POST(self):
            if not self.authorized():
                return
            if self.path not in {"/ask", "/explain"}:
                self.send_json({"error": "Unknown Cross-Market endpoint."}, 404)
                return

            if self.headers.get_content_type() != "application/json":
                self.send_json({"error": "Send a JSON request."}, 415)
                return
            try:
                size = int(self.headers.get("Content-Length", "0"))
                if not 0 < size <= BODY_LIMIT:
                    raise ValueError
                body = json.loads(self.rfile.read(size))
                if not isinstance(body, dict):
                    raise ValueError
            except (ValueError, OSError):
                self.send_json({"error": "Invalid Cross-Market request."}, 400)
                return

            try:
                if self.path == "/ask":
                    question = body.get("question")
                    if not isinstance(question, str) or not 1 <= len(question.strip()) <= QUESTION_LIMIT:
                        raise WorkflowError("Enter a question of up to 400 characters.", 400)
                    self.send_json(explain(markets, question=question))
                else:
                    market_id = body.get("marketId")
                    if not isinstance(market_id, str) or not re.fullmatch(r"(?:NFL|NBA):[A-Z0-9-]{1,55}", market_id):
                        raise WorkflowError("Choose a valid matchup.", 400)
                    self.send_json(explain(markets, market_id=market_id))
            except (WorkflowError, sqlite3.Error) as error:
                self.handle_failure(error)

        def handle_failure(self, error):
            if isinstance(error, WorkflowError):
                self.send_json({"error": str(error)}, error.status)
            else:
                logging.warning("Cross-Market snapshots are unavailable")
                self.send_json({"error": "Cross-Market snapshots are temporarily unavailable."}, 503)

        def setup(self):
            self.request.settimeout(10)
            super().setup()

    return Handler


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=os.environ.get("PORT", "8765"))
    args = parser.parse_args()
    token = os.environ.get("CROSS_MARKET_SERVICE_TOKEN", "")
    if args.host not in {"127.0.0.1", "localhost"} and len(token) < 32:
        parser.error("Set CROSS_MARKET_SERVICE_TOKEN to at least 32 characters before using a network bind.")
    path = os.environ.get("CROSS_MARKET_DB_PATH") or Path(".data") / "gapmind.sqlite3"
    markets = Markets(Snapshots(path))
    stop = Event()
    with ThreadingHTTPServer((args.host, args.port), build_handler(markets, token)) as server:
        start_captures(markets, stop)
        print(f"Cross-Market service listening on {args.host}:{args.port}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            stop.set()


if __name__ == "__main__":
    main()
