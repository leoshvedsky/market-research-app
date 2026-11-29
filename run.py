"""Start the dashboard in your web browser:  python run.py"""
import threading
import webbrowser

import uvicorn

from app.config import ROOT, settings


def report_keys() -> None:
    """Say which keys were found, without printing them, and catch common .env mistakes."""
    env = ROOT / ".env"
    if not env.exists():
        print(f"No .env file found at {env}. Copy .env.example to .env and add your keys.")
    for stray in (".env.txt", ".env.rtf", "env", ".env.example.txt"):
        if (ROOT / stray).exists():
            print(f"Found {stray}: your editor may have saved the keys under the wrong name. Rename it to .env")
    if env.exists() and env.read_bytes().lstrip().startswith(b"{\\rtf"):
        print(".env was saved as rich text. In TextEdit choose Format > Make Plain Text, then save again.")
    found = ", ".join(f"{k}: {'set' if v else 'missing'}" for k, v in settings.key_status().items())
    print(f"API keys from {env}: {found}")


if __name__ == "__main__":
    report_keys()
    url = f"http://{settings.host}:{settings.port}"
    print(f"Market Research Dashboard running at {url}  (Ctrl+C to stop)")
    threading.Timer(1.2, lambda: webbrowser.open(url)).start()
    uvicorn.run("app.main:app", host=settings.host, port=settings.port, log_level="warning")
