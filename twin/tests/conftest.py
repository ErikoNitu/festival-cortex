import os

os.environ["TWIN_DB_PATH"] = ":memory:"  # before twin.main import: no data/twin.db from tests
