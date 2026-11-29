"""Open the dashboard in its own desktop window (no browser chrome):  python desktop.py

Uses pywebview, which wraps the operating system's built-in web view
(WebKit on macOS, Edge WebView2 on Windows, GTK/Qt on Linux).
Install it once with:  pip install -r requirements-desktop.txt
"""
import socket
import threading
import time

import uvicorn

from app.config import settings


def _free_port(preferred: int) -> int:
    with socket.socket() as s:
        if s.connect_ex(("127.0.0.1", preferred)) != 0:
            return preferred
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def main() -> None:
    try:
        import webview  # pywebview
    except ImportError as exc:
        raise SystemExit("pywebview is not installed. Run: pip install -r requirements-desktop.txt") from exc

    port = _free_port(settings.port)
    server = uvicorn.Server(uvicorn.Config("app.main:app", host="127.0.0.1", port=port, log_level="warning"))
    threading.Thread(target=server.run, daemon=True).start()
    while not server.started:
        time.sleep(0.05)

    webview.create_window("Market Research Dashboard", f"http://127.0.0.1:{port}",
                          width=1360, height=900, min_size=(800, 600))
    webview.start()
    server.should_exit = True


if __name__ == "__main__":
    main()
