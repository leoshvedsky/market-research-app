import os
import tempfile

# Isolate tests from any real .env keys and from the user's cache.
os.environ["CACHE_DIR"] = tempfile.mkdtemp(prefix="mra-test-")
os.environ["CENSUS_API_KEY"] = "test-key"
for k in ("FRED_API_KEY", "BEA_API_KEY", "BLS_API_KEY"):
    os.environ[k] = ""
