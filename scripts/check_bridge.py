import argparse
import json
from backend.config import ROOT
from backend.local_bridge import BridgeClient

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('action', choices=['status', 'move_home', 'open_gripper', 'close_gripper'])
    args = parser.parse_args()
    client = BridgeClient(ROOT / '.runtime/bridge.json')
    print(json.dumps(client.status() if args.action == 'status' else client.request(args.action), indent=2))

if __name__ == '__main__': main()
