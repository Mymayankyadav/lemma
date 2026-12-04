"""Run the deterministic engine golden check using the repository's Node runtime."""

from pathlib import Path
import subprocess

if __name__ == "__main__":
    subprocess.run(["node", str(Path(__file__).with_name("golden.ts"))], check=True)
