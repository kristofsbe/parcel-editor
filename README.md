<!-- draft: needs Gemini pass -->

# parcel-editor

A React editor for drawing, splitting and naming land parcels on a map. Areas are planar areas in Belgian Lambert 2008 (EPSG:3812) on a 1 mm grid. The editor never produces an invalid or overlapping parcel and works without dragging and without a mouse.

Status: foundation only. Packages and the demo are not built yet.

## 1. Recording

- TODO: 60–90 s recording.

## 2. Architecture and claim

- TODO: diagram of `packages/parcel-geom`, `packages/parcel-editor`, `apps/demo`.
- TODO: the claim and its stated limits.

## 3. Invariants

| Invariant | Enforcement layer | File | Proof command |
| --------- | ----------------- | ---- | ------------- |
| TODO      |                   |      |               |

## 4. Reproduce

```sh
vp install
vp run verify
vp run proof all --seed 1
```

- TODO: requirements (Vite+ global CLI) and expected output.

## 5. Numbers

- TODO: measured numbers with their method, if any.

## 6. Tested matrix and known limits

- TODO: browsers, input methods, known limits.
- TODO: what I'd add in production.

## 7. Mutation result and corrections ledger

- TODO: mutation result for `parcel-geom`.
- Corrections ledger: the ast-grep rules in [`lint/rules/`](lint/rules/), each with rule tests and a canary.

## 8. Decisions and how this was built

- Decisions: [`docs/decisions.md`](docs/decisions.md).
- TODO: how this was built, one rejected change and the check that caught it.

## License

MIT
