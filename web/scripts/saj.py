"""Read-only database bridge: never opens an inverter connection."""
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from unsua.saj import main
if __name__ == "__main__":
    main()
