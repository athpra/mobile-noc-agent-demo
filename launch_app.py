"""
Entry point for the Cloudera AI Workbench Application.

Cloudera AI Workbench's "New Application" form runs a Python script (not an
arbitrary shell command), so this script's only job is to start the web
server (uvicorn serving app.py: the JSON API plus the built front end in
frontend/dist) as a subprocess bound to the host/port Cloudera AI Workbench
expects, inheriting $CDSW_APP_PORT and all the other environment variables
(like the /tmp/jwt workload token) the platform sets up for the Application.

In the "New Application" form, set:
  Script:     launch_app.py
  Subdomain:  anything you like, e.g. mobile-noc-agent

Locally, run it from the project root and open http://127.0.0.1:8090.
"""

import os
import subprocess
import sys

port = os.environ.get("CDSW_APP_PORT", "8090")

cmd = [
    sys.executable, "-m", "uvicorn", "app:app",
    "--host", "127.0.0.1",
    "--port", port,
    # One process: sessions and paused approvals live in its memory.
    "--workers", "1",
]

subprocess.run(cmd, check=True)
