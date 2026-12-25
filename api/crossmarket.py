"""Cross-Market HTTP entrypoint for DeepSignal's Vercel deployment."""

import json
import os
import re
from functools import partial
from http import HTTPStatus
from urllib.parse import parse_qs, urlsplit

from cross_market.hosted_storage import HostedSnapshots
from cross_market.workflow import Markets, WorkflowError, choose_evidence, explain, ranked

markets = Markets(HostedSnapshots())
select_hosted_evidence = partial(choose_evidence, hosted=True)
MARKET_ID = re.compile(r"(?:NFL|NBA):[A-Z0-9-]{1,55}")
READ_LIMIT = 4096


def read_body(environ):
    try:
        size = int(environ.get("CONTENT_LENGTH") or "0")
        if not 0 < size <= READ_LIMIT:
            raise ValueError
        body = json.loads(environ["wsgi.input"].read(size))
        if not isinstance(body, dict):
            raise ValueError
        return body
    except (ValueError, OSError):
        raise WorkflowError("Invalid Cross-Market request.", 400) from None


def verify_origin(environ):
    origin = environ.get("HTTP_ORIGIN", "")
    expected = os.environ.get("PUBLIC_RESEARCH_ORIGIN") if os.environ.get("VERCEL_ENV") == "production" else None
    try:
        parsed = urlsplit(origin)
        if (parsed.scheme == "https" and parsed.netloc == environ.get("HTTP_HOST")
                and origin == f"https://{parsed.netloc}" and parsed.hostname and parsed.username is None
                and (not expected or origin == expected) and environ.get("HTTP_SEC_FETCH_SITE") != "cross-site"):
            return
    except ValueError:
        pass
    raise WorkflowError("Open DeepSignal directly to use the Cross-Market agent.", 403)


def dispatch(environ):
    if environ.get("PATH_INFO") not in {"/api/crossmarket", "/api/crossmarket/"}:
        raise WorkflowError("Unknown Cross-Market endpoint.", 404)
    values = parse_qs(environ.get("QUERY_STRING", ""), max_num_fields=8).get("operation", [])
    operation = values[0] if len(values) == 1 else None
    method = environ.get("REQUEST_METHOD")
    if method == "GET":
        if operation == "markets":
            board = markets.capture()
            return {**board, "rows": ranked(board["rows"])}
        if operation == "hunter":
            return markets.hunter()
    if method == "POST" and operation in {"ask", "explain"}:
        verify_origin(environ)
        if environ.get("CONTENT_TYPE", "").split(";", 1)[0].strip().lower() != "application/json":
            raise WorkflowError("Send a JSON request.", 415)
        body = read_body(environ)
        if operation == "ask":
            question = body.get("question")
            if not isinstance(question, str) or not 1 <= len(question.strip()) <= 400:
                raise WorkflowError("Enter a question of up to 400 characters.", 400)
            return explain(markets, question=question, model=select_hosted_evidence)
        market_id = body.get("marketId")
        if not isinstance(market_id, str) or not MARKET_ID.fullmatch(market_id):
            raise WorkflowError("Choose a valid matchup.", 400)
        return explain(markets, market_id=market_id, model=select_hosted_evidence)
    raise WorkflowError("Unknown Cross-Market endpoint.", 404)


def app(environ, start_response):
    status = HTTPStatus.OK
    try:
        payload = dispatch(environ)
    except WorkflowError as error:
        payload, status = {"error": str(error)}, HTTPStatus(error.status)
    except ValueError:
        payload, status = {"error": "Invalid Cross-Market request."}, HTTPStatus.BAD_REQUEST
    cache = [("Cache-Control", "no-store")]
    if status == HTTPStatus.OK and environ.get("REQUEST_METHOD") == "GET" and not payload.get("warnings") and not payload.get("note"):
        cache.append(("Vercel-CDN-Cache-Control", "public, s-maxage=40"))
    data = json.dumps(payload, allow_nan=False).encode()
    start_response(f"{status.value} {status.phrase}", [
        ("Content-Type", "application/json; charset=utf-8"), ("Content-Length", str(len(data))), *cache,
    ])
    return [data]
