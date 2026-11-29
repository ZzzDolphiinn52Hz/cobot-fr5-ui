"""Read-only hardware diagnostic. Requires explicit fairino config selection."""
from backend.config import load_config, make_driver
from dataclasses import asdict
import json

def main():
    cfg = load_config()
    if cfg['driver'] != 'fairino': raise SystemExit('Set driver: fairino in local config first')
    robot = make_driver(cfg)
    try:
        robot.connect()
        print(json.dumps(asdict(robot.get_status()), indent=2))
    finally: robot.disconnect()

if __name__ == '__main__': main()
