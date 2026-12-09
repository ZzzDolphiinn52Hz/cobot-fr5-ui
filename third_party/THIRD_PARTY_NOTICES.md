# Third-Party Notices

This repository (`telekin-robotics`) bundles a minimal subset of third-party software and assets required for offline industrial operation:

1. **FAIRINO Python SDK (`third_party/windows/fairino/Robot.py`)**
   - Source: FAIRINO Robotics (V2.3.2, target controller firmware V4.0.2).
   - Scope: Only the pure-Python `Robot.py` client module and vendor `README.txt` are retained. Compiled `.pyd`/`.obj`/`.lib` build artifacts and sample scripts were excluded during Enterprise repository hardening.
   - License/Usage: Subject to FAIRINO Robotics SDK license terms.

2. **FAIRINO FR5 Robot Description (`assets/fairino_description/`)**
   - Source: FAIRINO ROS/URDF description package (`fairino5_v6.urdf` and 7 STL link meshes).
   - Scope: Only the active `fairino5_v6` model used by the TeleKin 3D Digital Twin is retained.

3. **Self-Hosted Web Fonts (`web_frontend/public/fonts/`)**
   - Fonts: Space Grotesk, Inter, IBM Plex Mono (self-hosted WOFF2 for offline workstation rendering).
   - License details: See [web_frontend/public/fonts/LICENSES.txt](../web_frontend/public/fonts/LICENSES.txt).
