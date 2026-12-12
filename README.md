# Parcel Editor

A farm adviser needs to split a field along a winding ditch. Before saving, they want to see the area on each side and check that the new boundary lines up with the field next door.

Parcel Editor lets them trace the field on an aerial photo, preview the split and name the new parcels. They can also enter coordinates with the keyboard. A single undo restores the original field.

**[Try the live editor](https://parcel-editor.kristofs.be)** · [Watch the 24-second walkthrough](docs/media/demo.mp4) · [See the split preview](docs/media/overview.png)

![A field traced on an aerial photo is split along a bent line. The two areas are 1.81 and 1.86 hectares.](docs/media/demo.gif)

The recording follows one 3.67 ha field in Haspengouw. The live demo starts with a different example so you can try editing adjoining fields.

## Try a cut

1. Choose **Add the sample set**, then open **Sample farm**.
2. Select **North field** and choose **Cut line**. Click just outside the field, add a bend inside and finish beyond the opposite edge.
3. Check the two areas in the preview. Choose **Finish line**, then **Undo** to compare the result with the original.

The public demo saves your work in this browser. The sample boundaries are approximate. Aerial photography comes from [Digitaal Vlaanderen](apps/demo/src/map.ts).

## How the editor keeps the map and the numbers together

![The map and coordinate table use one reducer and geometry library. The host app saves the result in browser storage or through an optional REST API.](docs/media/architecture.svg)

**One edit history.** A click on the MapLibre map and a coordinate typed into the table both send commands to the [React editor’s reducer](packages/parcel-editor/src/state/reduce.ts). A draft can contain an unfinished line. It only changes the parcel set when the cut is valid. If a line crosses itself, the editor explains the problem and keeps the draft open for correction.

**One shared boundary.** Rounding the same intersection separately for two fields can leave a gap between them. The [TypeScript geometry library](packages/parcel-geom/README.md) computes the intersection once, snaps it to a millimetre grid and inserts that point into every affected boundary. The split and the changes to neighbouring fields form one undo step.

**Two ways to save.** The [demo app](apps/demo/README.md) stores a whole set locally. It can also connect to [Parcel Service](https://github.com/kristofsbe/parcel-service), which checks versions and commits each split in a database transaction. A save containing several edits may involve multiple requests. The public demo runs without that service.

The [React component](packages/parcel-editor/README.md) also works outside the demo. [Alert Fanout](https://github.com/kristofsbe/alert-fanout) uses it to draw the area for a public warning.

## Run locally

Use Node.js 26 and [Vite+](https://viteplus.dev/). From the repository root, run the following and open the local address printed in the terminal.

```sh
vp install
vp run demo:dev
```

The map needs WebGL2. Select **None** under **Map background** to work without aerial imagery. The [demo guide](apps/demo/README.md) covers address search, the optional REST connection and deployment.

## How the behaviour is checked

| Question                           | Evidence                                                                                                                                                                                                    |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Does a cut preserve a shared edge? | [Neighbour cases](fixtures/neighbour-cut.json) include a boundary shared along only part of its length. [Property tests](packages/parcel-geom/test/topology.property.test.ts) exercise generated shapes.    |
| Can an edit be undone exactly?     | [Command sequences](packages/parcel-editor/src/state/reduce.model.test.ts) check the reducer against a model. The [split walkthrough](proof/scenarios/split-plan.ts) checks undo and redo in Chromium.      |
| Can someone work without dragging? | A [recorded keyboard workflow](proof/scenarios/no-drag-keyboard.ts) checks focus, announcements and the final parcels. Automated accessibility scans and a simulated screen reader cover the tested states. |
| Does the server agree?             | The service compared 105 of 124 cases. Java matched the editor on all 105. [Test notes](docs/proof.md#cross-repo-differential-check) explain the 19 exclusions and one PostGIS discrepancy.                 |

The [v0.3.1 release](https://github.com/kristofsbe/parcel-editor/releases/tag/v0.3.1) includes the packages, geometry results and [recordings and test reports](https://github.com/kristofsbe/parcel-editor/releases/download/v0.3.1/proof-pack-v0.3.1.zip). All 82 assertions across six scenarios passed. The optional REST adapter was added after that release.

```sh
vp exec playwright install --only-shell chromium
vp run proof split-plan --seed 1    # one workflow with video and trace
vp run test:browser                 # component and demo tests
vp run verify                       # types, static checks and unit tests
```

## Scope and design notes

The editor works with single-ring polygons. It measures planar area in Belgian Lambert 2008 (EPSG:3812). The 1 mm grid sets the precision of the calculation. It cannot improve the accuracy of a boundary traced from a photo. A survey workflow would need authoritative parcel data. Browser testing so far covers Chromium. A wider rollout would also need checks in Firefox and Safari and manual testing with screen readers.

AI coding agents helped implement and test the editor. One review found that a cut just beyond a partly shared edge could pull the two boundaries apart. The fix inserts the junction before cutting. The [geometry fixtures](fixtures/README.md) now cover that case.

[Design decisions](docs/decisions.md) · [Test results and methods](docs/proof.md) · [MIT licence](LICENSE)
