## Summary

<!-- Describe what changed and why. Link the relevant phase/milestone or issue. -->

## Verification Evidence

Check only what was actually executed (never equate mock/fake runs with physical hardware acceptance):

- [ ] Python unit/regression tests (`python -m unittest discover -s tests`)
- [ ] Frontend typecheck, Vitest & production build (`npm run typecheck && npm test && npm run build`)
- [ ] Fake ROS 2 Gateway integration (if applicable)
- [ ] Live Jetson / physical hardware test (specify controller firmware & cell safety conditions below)

## Safety & Enterprise Checklist

- [ ] Default configuration remains `driver: mock` and `read_only: true`
- [ ] No `*.local.yaml`, `.env`, tokens, PATs, or personal repository URLs committed
- [ ] Motion/STOP/approval safety invariants preserved (see `docs/architecture/MOTION_AND_SAFETY.md`)
- [ ] `CHANGELOG.md` and relevant `docs/` updated if architecture or contracts changed
