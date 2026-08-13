"""
Shared JSON logging configuration for all backend services.

Emits one JSON object per line — Promtail's pipeline parses `level` and
`service` out as Loki stream labels, and uses `message` as the log body.

No third-party dependencies (stdlib only).
"""

import json
import logging


class _JSONFormatter(logging.Formatter):
    """Emit a single-line JSON record readable by Loki/Promtail."""

    def __init__(self, service: str) -> None:
        super().__init__()
        self._service = service

    def format(self, record: logging.LogRecord) -> str:
        # Include exception info in the message if present
        msg = record.getMessage()
        if record.exc_info:
            if not record.exc_text:
                record.exc_text = self.formatException(record.exc_info)
        if record.exc_text:
            msg = f"{msg}\n{record.exc_text}"

        return json.dumps(
            {
                "timestamp": self.formatTime(record, "%Y-%m-%dT%H:%M:%S"),
                "level":     record.levelname,
                "service":   self._service,
                "logger":    record.name,
                "message":   msg,
            },
            ensure_ascii=False,
        )


def setup_logging(service: str, level: int = logging.INFO) -> None:
    """
    Replace the root logger's handlers with a single JSON-emitting StreamHandler.

    Call once at module load time, before any other logging calls:

        from log_config import setup_logging
        setup_logging("gateway")
    """
    handler = logging.StreamHandler()
    handler.setFormatter(_JSONFormatter(service))

    root = logging.getLogger()
    root.handlers.clear()
    root.addHandler(handler)
    root.setLevel(level)
