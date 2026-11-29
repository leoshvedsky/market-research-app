"""Start the dashboard in your web browser:  python run.py"""
import threading
import webbrowser

import uvicorn

from app.config import settings

if __name__ == "__main__":
    url = f"http://{settings.host}:{settings.port}"
    print(f"Market Research Dashboard running at {url}  (Ctrl+C to stop)")
    threading.Timer(1.2, lambda: webbrowser.open(url)).start()
    uvicorn.run("app.main:app", host=settings.host, port=settings.port, log_level="warning")
